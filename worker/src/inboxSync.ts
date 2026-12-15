import crypto from 'node:crypto';
import type { BrowserContext, Page } from 'playwright';
import { config, supabaseAdmin } from './config.js';
import {
  getOrLaunchAccountContext,
  inspectFacebookSession,
  isAccountContextBusy,
  withAccountLock,
} from './browserManager.js';

interface ScrapedThread {
  externalThreadId: string;
  customerName: string;
  previewText: string;
  href: string;
}

interface ScrapedMessage {
  direction: 'incoming' | 'outgoing';
  text: string;
}

function hashDedup(parts: string[]): string {
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex');
}

async function getInboxPage(context: BrowserContext): Promise<Page> {
  const existing = context
    .pages()
    .find((p) => p.url().includes('/marketplace/inbox') || p.url().includes('/messages'));
  if (existing) return existing;
  return await context.newPage();
}

export async function syncFacebookInboxForAccount(
  accountId: string,
  ownerId: string
): Promise<{ syncedThreads: number; newMessages: number; error?: string }> {
  if (!supabaseAdmin) return { syncedThreads: 0, newMessages: 0, error: 'Supabase admin missing' };
  if (isAccountContextBusy(accountId)) {
    return { syncedThreads: 0, newMessages: 0 };
  }

  let syncedThreads = 0;
  let newMessages = 0;

  try {
    await withAccountLock(accountId, async (context) => {
      const page = await getInboxPage(context);
      await page.goto('https://www.facebook.com/marketplace/inbox', {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      });
      await page.waitForTimeout(2500);

      const session = await inspectFacebookSession(context, page);
      if (!session.loggedIn) {
        await supabaseAdmin!
          .from('social_accounts')
          .update({
            session_status: session.checkpoint ? 'checkpoint' : 'logged_out',
            last_checked_at: new Date().toISOString(),
          })
          .eq('id', accountId);
        return;
      }

      const threads: ScrapedThread[] = await page
        .evaluate(() => {
          const items: Array<{
            externalThreadId: string;
            customerName: string;
            previewText: string;
            href: string;
          }> = [];
          const links = Array.from(
            document.querySelectorAll('a[href*="/messages/t/"], a[href*="/marketplace/inbox/"]')
          );
          const seen = new Set<string>();
          for (const el of links) {
            const href = el.getAttribute('href') || '';
            const idMatch = href.match(/\/(?:messages\/t|marketplace\/inbox)\/([^/?#]+)/);
            const threadId = idMatch?.[1] || href;
            if (!threadId || seen.has(threadId)) continue;
            seen.add(threadId);

            const textLines = ((el as HTMLElement).innerText || '')
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean);
            if (textLines.length === 0) continue;

            items.push({
              externalThreadId: threadId,
              customerName: textLines[0].slice(0, 100),
              previewText: (textLines[1] || textLines[0]).slice(0, 140),
              href: href.startsWith('http') ? href : `https://www.facebook.com${href}`,
            });
            if (items.length >= 12) break;
          }
          return items;
        })
        .catch(() => []);

      for (const th of threads) {
        syncedThreads += 1;
        const { data: existingConv } = await supabaseAdmin!
          .from('conversations')
          .select('id, customer_id, last_message_preview')
          .eq('owner_id', ownerId)
          .eq('account_id', accountId)
          .eq('external_thread_id', th.externalThreadId)
          .maybeSingle();

        let conversationId = existingConv?.id as string | undefined;
        let customerId = existingConv?.customer_id as string | undefined;

        if (!customerId) {
          const { data: createdCust } = await supabaseAdmin!
            .from('customers')
            .insert({ owner_id: ownerId, full_name: th.customerName })
            .select('id')
            .single();
          customerId = createdCust?.id;
        }

        if (!customerId) continue;

        const nowIso = new Date().toISOString();
        if (!conversationId) {
          const { data: createdConv } = await supabaseAdmin!
            .from('conversations')
            .insert({
              owner_id: ownerId,
              account_id: accountId,
              channel_code: 'facebook_marketplace',
              customer_id: customerId,
              external_thread_id: th.externalThreadId,
              status: 'open',
              unread_count: 1,
              last_message_preview: th.previewText,
              last_message_at: nowIso,
              original_url: th.href,
              data_source: 'official_api',
            })
            .select('id')
            .single();
          conversationId = createdConv?.id;
        }

        if (!conversationId) continue;

        // Open thread if new or preview changed
        if (!existingConv || existingConv.last_message_preview !== th.previewText) {
          await page.goto(th.href, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
          await page.waitForTimeout(1500);

          const scrapedMsgs: ScrapedMessage[] = await page
            .evaluate(() => {
              const rows = Array.from(
                document.querySelectorAll('[role="row"] [dir="auto"], [data-testid="message-container"] [dir="auto"]')
              );
              const collected: Array<{ direction: 'incoming' | 'outgoing'; text: string }> = [];
              for (const node of rows.slice(-12)) {
                const text = ((node as HTMLElement).innerText || '').trim();
                if (!text || text.length > 2000) continue;
                const rect = (node as HTMLElement).getBoundingClientRect();
                const isRightSide = rect.left > window.innerWidth * 0.55;
                collected.push({
                  direction: isRightSide ? 'outgoing' : 'incoming',
                  text,
                });
              }
              return collected;
            })
            .catch(() => []);

          const messagesToProcess =
            scrapedMsgs.length > 0
              ? scrapedMsgs
              : [{ direction: 'incoming' as const, text: th.previewText }];

          for (const msg of messagesToProcess) {
            const dedup = hashDedup([ownerId, accountId, th.externalThreadId, msg.direction, msg.text]);
            const { data: existingMsg } = await supabaseAdmin!
              .from('messages')
              .select('id')
              .eq('dedup_hash', dedup)
              .maybeSingle();

            if (!existingMsg) {
              await supabaseAdmin!.from('messages').insert({
                owner_id: ownerId,
                conversation_id: conversationId,
                account_id: accountId,
                channel_code: 'facebook_marketplace',
                customer_id: customerId,
                dedup_hash: dedup,
                direction: msg.direction,
                message_text: msg.text,
                data_source: 'official_api',
                status: msg.direction === 'incoming' ? 'received' : 'sent',
                event_received_at: nowIso,
                db_inserted_at: nowIso,
                sent_at: nowIso,
              });
              newMessages += 1;

              if (msg.direction === 'incoming') {
                await supabaseAdmin!
                  .from('conversations')
                  .update({
                    last_message_preview: msg.text.slice(0, 140),
                    last_message_at: nowIso,
                    unread_count: 1,
                  })
                  .eq('id', conversationId);
              }
            }
          }
        }
      }
    });

    return { syncedThreads, newMessages };
  } catch (err) {
    return {
      syncedThreads,
      newMessages,
      error: err instanceof Error ? err.message : 'Inbox sync error',
    };
  }
}

export async function processOutboundMessageQueue(): Promise<number> {
  if (!supabaseAdmin) return 0;

  const { data: queuedRows } = await supabaseAdmin
    .from('outbound_messages')
    .select('*')
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(10);

  if (!queuedRows || queuedRows.length === 0) return 0;

  let sentCount = 0;

  for (const row of queuedRows) {
    if (isAccountContextBusy(row.account_id)) continue;

    await supabaseAdmin
      .from('outbound_messages')
      .update({ status: 'sending' })
      .eq('id', row.id);

    try {
      await withAccountLock(row.account_id, async (context) => {
        const page = await getInboxPage(context);
        const targetUrl = row.external_thread_id
          ? row.external_thread_id.startsWith('http')
            ? row.external_thread_id
            : `https://www.facebook.com/messages/t/${row.external_thread_id}`
          : 'https://www.facebook.com/marketplace/inbox';

        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(2000);

        const session = await inspectFacebookSession(context, page);
        if (!session.loggedIn) {
          throw new Error('Akun Facebook belum login di browser container.');
        }

        // If no external_thread_id, try clicking conversation matching recipient_name
        if (!row.external_thread_id && row.recipient_name) {
          const threadLink = page
            .locator(`a:has-text("${row.recipient_name.replace(/"/g, '')}")`)
            .first();
          if ((await threadLink.count()) > 0) {
            await threadLink.click();
            await page.waitForTimeout(1500);
          }
        }

        const composer = page
          .locator('[role="textbox"][contenteditable="true"], [aria-label*="Message" i][contenteditable="true"], [aria-label*="Pesan" i][contenteditable="true"]')
          .last();

        if ((await composer.count()) === 0) {
          throw new Error('Kolom ketik pesan Facebook tidak ditemukan.');
        }

        await composer.click({ timeout: 5000 });
        await composer.pressSequentially(row.message_text, { delay: 12 });
        await page.keyboard.press('Enter');
        await page.waitForTimeout(1500);

        const sentAt = new Date().toISOString();
        await supabaseAdmin!
          .from('outbound_messages')
          .update({ status: 'sent', sent_at: sentAt, error_message: null })
          .eq('id', row.id);

        if (row.message_id) {
          await supabaseAdmin!
            .from('messages')
            .update({ status: 'sent', sent_at: sentAt })
            .eq('id', row.message_id);
        }

        sentCount += 1;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim pesan ke Facebook.';
      await supabaseAdmin
        .from('outbound_messages')
        .update({ status: 'failed', error_message: msg })
        .eq('id', row.id);
      if (row.message_id) {
        await supabaseAdmin
          .from('messages')
          .update({ status: 'failed' })
          .eq('id', row.message_id);
      }
    }
  }

  return sentCount;
}

export function startWorkerBackgroundLoops(onRunPublishJob: (jobId: string) => Promise<void>): () => void {
  let pollingInbox = false;
  let pollingJobs = false;

  const jobTimer = setInterval(async () => {
    if (pollingJobs || !supabaseAdmin) return;
    pollingJobs = true;
    try {
      await processOutboundMessageQueue();

      const { data: pendingJobs } = await supabaseAdmin
        .from('publishing_jobs')
        .select('id')
        .eq('status', 'pending')
        .lte('scheduled_for', new Date().toISOString())
        .order('created_at', { ascending: true })
        .limit(3);

      for (const job of pendingJobs || []) {
        await onRunPublishJob(job.id);
      }
    } catch (err) {
      console.error('[Worker Job Loop]', err);
    } finally {
      pollingJobs = false;
    }
  }, 5000);

  const inboxTimer = setInterval(async () => {
    if (pollingInbox || !supabaseAdmin) return;
    pollingInbox = true;
    try {
      const { data: activeAccounts } = await supabaseAdmin
        .from('social_accounts')
        .select('id, owner_id, cooldown_until, safe_mode, proxy_mode, proxy_url')
        .eq('session_status', 'active')
        .limit(10);

      for (const acc of activeAccounts || []) {
        if (acc.cooldown_until && Date.parse(acc.cooldown_until) > Date.now()) continue;
        await getOrLaunchAccountContext(acc.id).catch(() => null);
        await syncFacebookInboxForAccount(acc.id, acc.owner_id);
      }
    } catch (err) {
      console.error('[Worker Inbox Loop]', err);
    } finally {
      pollingInbox = false;
    }
  }, config.inboxPollIntervalMs);

  return () => {
    clearInterval(jobTimer);
    clearInterval(inboxTimer);
  };
}
