import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import type express from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { BrowserContext, CDPSession, Page } from 'playwright';
import { WebSocketServer, WebSocket } from 'ws';
import { renderLiveViewerHtml } from './liveViewerHtml.js';
import {
  deleteEncryptedAccountCookies,
  loadEncryptedAccountCookies,
  parseFacebookCookies,
  saveEncryptedAccountCookies,
} from './cookieVault.js';
import {
  humanBetween,
  humanClickLocator,
  humanPause,
  humanScroll,
  humanSleep,
  humanTypeLocator,
} from './humanize.js';
import {
  extractViewportFromCookies,
  getAntiDetectEngineStatus,
  launchStealthPersistentContext,
  setRuntimeCloakBrowserKey,
  type PreferredEngine,
} from './browserEngine.js';
import {
  countryToLocaleTimezone,
  discoverFreeProxies,
  ensureWorkingProxyForAccount,
  isNetworkOrProxyTimeoutError,
  maskProxyUrl,
  testProxyConnection,
  validateProxyUrl,
} from './proxyManager.js';
import {
  COMMON_MARKETPLACE_FIELDS,
  getCategorySchema,
  sanitizeAttributes,
} from '../src/lib/marketplaceCategories.js';

const DEFAULT_PUBLIC_SUPABASE_URL = 'https://nrovjpkiuwpvimfbaooh.supabase.co';
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5yb3ZqcGtpdXdwdmltZmJhb29oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcxMzY3NTIsImV4cCI6MjExMjcxMjc1Mn0.8M9mTDBfCyi2rrfuWFaSyAjCBf1xdRyY4fX8vVBU_ZY';

function cleanEnvUrl(raw: string | undefined): string {
  const v = (raw || '').trim().replace(/\/$/, '');
  if (!v || v.includes('YOUR_PROJECT_REF') || !v.startsWith('http')) {
    return DEFAULT_PUBLIC_SUPABASE_URL;
  }
  return v;
}

function cleanEnvKey(raw: string | undefined, fallback: string): string {
  const v = (raw || '').trim();
  if (!v || v.includes('YOUR_SUPABASE') || !v.startsWith('eyJ')) {
    return fallback;
  }
  return v;
}

const SUPABASE_URL = cleanEnvUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);
const SUPABASE_ANON_KEY = cleanEnvKey(
  process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY,
  DEFAULT_PUBLIC_SUPABASE_ANON_KEY
);
const SUPABASE_SERVICE_ROLE_KEY = cleanEnvKey(process.env.SUPABASE_SERVICE_ROLE_KEY, '');
const PROFILE_BASE_DIR = path.resolve(process.env.FB_PROFILE_DIR || './data/fb-profiles');

function getOrCreateTicketSecret(): string {
  const envSecret = (process.env.WORKER_TICKET_SECRET || '').trim();
  if (envSecret) return envSecret;
  const dataDir = path.dirname(PROFILE_BASE_DIR);
  const keyFile = path.join(dataDir, '.omni-local-ticket-secret');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const TICKET_SECRET = getOrCreateTicketSecret();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CONDITION_LABELS: Record<string, string[]> = {
  new: ['Baru', 'New'],
  like_new: ['Bekas - Seperti Baru', 'Used - Like New', 'Like New'],
  used_good: ['Bekas - Baik', 'Used - Good', 'Good'],
  used_fair: ['Bekas - Cukup', 'Used - Fair', 'Fair'],
};

const supabaseAdmin: SupabaseClient | null = SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  : null;

function createUserClient(jwt: string): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function assertValidUuid(id: string): string {
  if (!UUID_REGEX.test(id)) {
    throw new Error('ID tidak valid.');
  }
  return id;
}

function resolveAccountProfileDir(accountId: string): string {
  assertValidUuid(accountId);
  fs.mkdirSync(PROFILE_BASE_DIR, { recursive: true });
  const target = path.resolve(PROFILE_BASE_DIR, accountId);
  if (!target.startsWith(PROFILE_BASE_DIR + path.sep)) {
    throw new Error('Path profil tidak valid.');
  }
  fs.mkdirSync(target, { recursive: true });
  return target;
}

function createViewerTicket(userId: string, accountId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      userId,
      accountId,
      exp: Date.now() + 30 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', TICKET_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyViewerTicket(ticket: string | null | undefined): { userId: string; accountId: string } | null {
  if (!ticket || !ticket.includes('.')) return null;
  const [payload, sig] = ticket.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', TICKET_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      userId: string;
      accountId: string;
      exp: number;
    };
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!UUID_REGEX.test(parsed.accountId)) return null;
    return { userId: parsed.userId, accountId: parsed.accountId };
  } catch {
    return null;
  }
}

interface AuthResult {
  userId: string;
  jwt: string;
  db: SupabaseClient;
}

async function authenticateRequest(req: express.Request): Promise<AuthResult> {
  const authHeader = req.headers.authorization || '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!jwt) {
    throw new Error('Sesi login tidak ditemukan. Silakan masuk ulang.');
  }
  const db = createUserClient(jwt);
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data?.user) {
    throw new Error('Sesi login tidak valid atau kedaluwarsa.');
  }
  return { userId: data.user.id, jwt, db: supabaseAdmin || db };
}

const activeContexts = new Map<string, BrowserContext>();
const activeContextMeta = new Map<
  string,
  { engineUsed: string; proxyUrl: string | null; proxyMode: string }
>();
const contextLocks = new Map<string, Promise<unknown>>();
const activeJobs = new Set<string>();
const activeViewerCounts = new Map<string, number>();
const lastPublishByAccount = new Map<string, number>();

async function withAccountLock<T>(
  accountId: string,
  fn: (ctx: BrowserContext) => Promise<T>,
  dbOverride?: SupabaseClient,
  opts?: { forceDirect?: boolean }
): Promise<T> {
  const prev = contextLocks.get(accountId) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  contextLocks.set(
    accountId,
    prev.then(() => next).catch(() => next)
  );
  await prev;
  try {
    const ctx = await getOrLaunchAccountContext(accountId, dbOverride, opts);
    return await fn(ctx);
  } finally {
    release();
  }
}

async function getOrLaunchAccountContext(
  accountId: string,
  dbOverride?: SupabaseClient,
  opts?: { forceDirect?: boolean }
): Promise<BrowserContext> {
  const existing = activeContexts.get(accountId);
  if (existing && !opts?.forceDirect) {
    try {
      existing.pages();
      return existing;
    } catch {
      activeContexts.delete(accountId);
      activeContextMeta.delete(accountId);
    }
  }
  if (existing && opts?.forceDirect) {
    await closeAccountContext(accountId);
  }

  const dbClient = dbOverride || supabaseAdmin;
  let accountRow: {
    id: string;
    proxy_url?: string | null;
    proxy_mode?: string | null;
    proxy_country?: string | null;
    proxy_exit_ip?: string | null;
    proxy_isp?: string | null;
    proxy_is_residential?: boolean | null;
    proxy_timezone?: string | null;
    proxy_locale?: string | null;
    proxy_last_checked_at?: string | null;
    browser_engine?: string | null;
    fingerprint_seed?: number | null;
    viewport_width?: number | null;
    viewport_height?: number | null;
  } | null = null;

  if (dbClient) {
    const { data } = await dbClient
      .from('social_accounts')
      .select(
        'id, proxy_url, proxy_mode, proxy_country, proxy_exit_ip, proxy_isp, proxy_is_residential, proxy_timezone, proxy_locale, proxy_last_checked_at, browser_engine, fingerprint_seed, viewport_width, viewport_height'
      )
      .eq('id', accountId)
      .maybeSingle();
    accountRow = data;
  }

  let seed = accountRow?.fingerprint_seed || 0;
  if (!seed || seed <= 0) {
    seed = Math.floor(100000 + Math.random() * 899999);
    if (dbClient) {
      await dbClient.from('social_accounts').update({ fingerprint_seed: seed }).eq('id', accountId);
    }
  }

  const effectiveProxyMode = opts?.forceDirect ? 'direct' : (accountRow?.proxy_mode || 'auto').toLowerCase();
  const proxyInfo = opts?.forceDirect
    ? {
        proxyUrl: null,
        timezone: accountRow?.proxy_timezone || 'Asia/Jakarta',
        locale: accountRow?.proxy_locale || 'id-ID',
      }
    : dbClient && accountRow
      ? await ensureWorkingProxyForAccount(dbClient, accountRow)
      : {
          proxyUrl: accountRow?.proxy_url || null,
          timezone: accountRow?.proxy_timezone || 'Asia/Jakarta',
          locale: accountRow?.proxy_locale || 'id-ID',
        };

  const userDataDir = resolveAccountProfileDir(accountId);
  const launched = await launchStealthPersistentContext({
    accountId,
    userDataDir,
    preferredEngine: (accountRow?.browser_engine as PreferredEngine) || 'auto',
    proxyUrl: proxyInfo.proxyUrl,
    locale: proxyInfo.locale,
    timezone: proxyInfo.timezone,
    fingerprintSeed: seed,
    viewportWidth: accountRow?.viewport_width || 1280,
    viewportHeight: accountRow?.viewport_height || 820,
  });

  const context = launched.context;
  activeContexts.set(accountId, context);
  activeContextMeta.set(accountId, {
    engineUsed: launched.engineUsed,
    proxyUrl: proxyInfo.proxyUrl,
    proxyMode: effectiveProxyMode,
  });

  context.on('close', () => {
    if (activeContexts.get(accountId) === context) {
      activeContexts.delete(accountId);
      activeContextMeta.delete(accountId);
    }
  });

  const existingCookies = await context.cookies('https://www.facebook.com').catch(() => []);
  const hasCUserOnDisk = existingCookies.some((c) => c.name === 'c_user' && Boolean(c.value));
  if (!hasCUserOnDisk) {
    const savedCookies = await loadEncryptedAccountCookies(supabaseAdmin, accountId);
    if (savedCookies && savedCookies.length > 0) {
      await context.addCookies(savedCookies).catch(() => {});
    }
  }

  return context;
}

async function closeAccountContext(accountId: string): Promise<void> {
  const ctx = activeContexts.get(accountId);
  if (ctx) {
    activeContexts.delete(accountId);
    activeContextMeta.delete(accountId);
    await ctx.close().catch(() => {});
  }
}

async function navigateFacebookPage(
  page: Page,
  targetUrl: string,
  timeoutMs = 60000
): Promise<void> {
  try {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    const isWaitTimeout = /Timeout\s+\d+ms\s+exceeded/i.test(msg);
    if (isWaitTimeout) {
      const currentUrl = page.url();
      const hasBody = await page
        .evaluate(() => Boolean(document.body && document.body.innerHTML.length > 100))
        .catch(() => false);
      if (currentUrl.includes('facebook.com') && hasBody) {
        return;
      }
      await page.goto(targetUrl, {
        waitUntil: 'commit',
        timeout: Math.min(45000, timeoutMs),
      });
      await page
        .waitForFunction(
          () => Boolean(document.body && document.body.children.length > 0),
          undefined,
          { timeout: 15000 }
        )
        .catch(() => {});
      return;
    }
    throw err;
  }
}

function formatFacebookNavigationError(
  err: unknown,
  targetUrl: string,
  meta?: { proxyUrl: string | null; proxyMode: string }
): Error {
  const rawMsg = err instanceof Error ? err.message : String(err || 'Gagal membuka Facebook.');
  if (!isNetworkOrProxyTimeoutError(err)) {
    return err instanceof Error ? err : new Error(rawMsg);
  }
  if (meta?.proxyUrl) {
    return new Error(
      `Koneksi ke ${targetUrl} timeout (${maskProxyUrl(meta.proxyUrl)}). Proxy lambat/diblokir Facebook — ubah ke "Direct (Tanpa Proxy)" atau ganti proxy di menu Anti-Blok & Proxy.`
    );
  }
  return new Error(
    `Koneksi ke ${targetUrl} timeout (net::ERR_TIMED_OUT). Pastikan jaringan internet/DNS komputer atau VPS ini dapat mengakses www.facebook.com tanpa terblokir firewall/ISP, lalu coba lagi.`
  );
}

async function runWithAutoProxyRecovery<T>(
  accountId: string,
  db: SupabaseClient | undefined,
  targetUrlHint: string,
  fn: (context: BrowserContext) => Promise<T>
): Promise<T> {
  try {
    return await withAccountLock(accountId, fn, db);
  } catch (err) {
    const meta = activeContextMeta.get(accountId);
    const usedAutoProxy = Boolean(meta?.proxyUrl) && meta?.proxyMode !== 'manual';
    if (usedAutoProxy && isNetworkOrProxyTimeoutError(err)) {
      console.warn(
        `[Worker] Timeout via auto-proxy (${maskProxyUrl(meta?.proxyUrl)}) untuk ${accountId}, fallback ke Direct...`
      );
      await closeAccountContext(accountId);
      if (db) {
        try {
          await db
            .from('social_accounts')
            .update({
              proxy_mode: 'direct',
              proxy_url: null,
              proxy_exit_ip: null,
              proxy_isp: 'Direct Connection',
              proxy_is_residential: false,
              proxy_last_checked_at: new Date().toISOString(),
            })
            .eq('id', accountId);
        } catch {
          // Ignore DB update failure during direct fallback recovery
        }
      }
      try {
        return await withAccountLock(accountId, fn, db, { forceDirect: true });
      } catch (retryErr) {
        throw formatFacebookNavigationError(
          retryErr,
          targetUrlHint,
          activeContextMeta.get(accountId)
        );
      }
    }
    throw formatFacebookNavigationError(err, targetUrlHint, meta);
  }
}

interface SessionCheck {
  loggedIn: boolean;
  checkpoint: boolean;
  captchaDetected: boolean;
  sessionStatus: 'active' | 'logged_out' | 'checkpoint';
  url: string;
}

async function inspectFacebookSession(context: BrowserContext, page: Page): Promise<SessionCheck> {
  const url = page.url();
  const cookies = await context.cookies('https://www.facebook.com').catch(() => []);
  const hasUserCookie = cookies.some((c) => c.name === 'c_user' && Boolean(c.value));

  const bodyText = await page
    .evaluate(() => (document.body?.innerText || '').slice(0, 4000).toLowerCase())
    .catch(() => '');

  const hasLoginForm = await page
    .locator('input[name="email"], input[name="pass"], form[action*="login"]')
    .count()
    .then((n) => n > 0)
    .catch(() => false);

  const isCheckpointUrl =
    url.includes('/checkpoint') ||
    url.includes('/two_step_verification') ||
    url.includes('/login');

  const captchaDetected =
    bodyText.includes('captcha') ||
    bodyText.includes('security check') ||
    bodyText.includes('konfirmasi identitas') ||
    bodyText.includes('verify your identity');

  const checkpoint =
    url.includes('/checkpoint') || url.includes('/two_step_verification') || captchaDetected;

  const loggedIn =
    hasUserCookie &&
    !hasLoginForm &&
    !isCheckpointUrl &&
    !captchaDetected &&
    !url.includes('facebook.com/login');

  const sessionStatus: 'active' | 'logged_out' | 'checkpoint' = checkpoint
    ? 'checkpoint'
    : loggedIn
    ? 'active'
    : 'logged_out';

  return { loggedIn, checkpoint, captchaDetected, sessionStatus, url };
}

async function uploadScreenshotProof(
  db: SupabaseClient,
  ownerId: string,
  prefix: string,
  page: Page
): Promise<string | null> {
  try {
    const buffer = await page.screenshot({ type: 'jpeg', quality: 75 });
    const filePath = `${ownerId}/${prefix}-${Date.now()}.jpg`;
    const { error } = await db.storage
      .from('listing-proofs')
      .upload(filePath, buffer, { contentType: 'image/jpeg', upsert: true });
    if (error) return null;
    const { data } = db.storage.from('listing-proofs').getPublicUrl(filePath);
    return data.publicUrl;
  } catch {
    return null;
  }
}

function isAllowedRemoteImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function extractGoogleDriveFileId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (!u.hostname.includes('drive.google.com') && !u.hostname.includes('docs.google.com')) {
      return null;
    }
    const fileMatch = u.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (fileMatch?.[1]) return fileMatch[1];
    const idParam = u.searchParams.get('id');
    if (idParam) return idParam;
    return null;
  } catch {
    return null;
  }
}

async function downloadImagesToTemp(urls: string[], tempDir: string): Promise<string[]> {
  fs.mkdirSync(tempDir, { recursive: true });
  const files: string[] = [];
  for (let i = 0; i < Math.min(urls.length, 10); i++) {
    const raw = (urls[i] || '').trim();
    if (!raw) continue;

    // 1. Support inline Data URI / Base64 images directly
    if (raw.startsWith('data:image/')) {
      const m = raw.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,([\s\S]+)$/);
      if (m) {
        const rawExt = m[1].toLowerCase();
        const ext = rawExt.includes('png') ? 'png' : rawExt.includes('webp') ? 'webp' : 'jpg';
        const filePath = path.join(tempDir, `photo-${i + 1}.${ext}`);
        fs.writeFileSync(filePath, Buffer.from(m[2], 'base64'));
        files.push(filePath);
      }
      continue;
    }

    // 2. Normalize Google Drive share links to direct download candidates
    const driveId = extractGoogleDriveFileId(raw);
    const candidates = driveId
      ? [
          `https://drive.google.com/uc?export=download&id=${driveId}`,
          `https://lh3.googleusercontent.com/d/${driveId}`,
        ]
      : [raw];

    for (const url of candidates) {
      if (!isAllowedRemoteImageUrl(url)) continue;
      try {
        const resp = await fetch(url, { redirect: 'follow' });
        if (!resp.ok) continue;
        const contentType = (resp.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('text/html')) continue;
        const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
        const arrBuf = await resp.arrayBuffer();
        if (arrBuf.byteLength === 0) continue;
        const filePath = path.join(tempDir, `photo-${i + 1}.${ext}`);
        fs.writeFileSync(filePath, Buffer.from(arrBuf));
        files.push(filePath);
        break;
      } catch {
        // Try next candidate
      }
    }
  }
  return files;
}

async function fillFirstVisible(page: Page, selectors: string[], value: string): Promise<boolean> {
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if ((await loc.count()) > 0 && (await loc.isVisible())) {
        const ok = await humanTypeLocator(page, loc, value);
        if (ok) {
          await humanPause(page, 220, 520);
          return true;
        }
      }
    } catch {
      // Next selector
    }
  }
  return false;
}

async function selectDropdownOption(
  page: Page,
  triggerSelectors: string[],
  candidateTexts: string[]
): Promise<boolean> {
  for (const sel of triggerSelectors) {
    try {
      const trigger = page.locator(sel).first();
      if ((await trigger.count()) > 0 && (await trigger.isVisible())) {
        await humanClickLocator(page, trigger);
        await humanPause(page, 550, 1100);
        for (const text of candidateTexts) {
          const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const opt = page
            .locator('[role="option"], [role="menuitem"], [role="menuitemradio"], span')
            .filter({ hasText: new RegExp(escaped, 'i') })
            .first();
          if ((await opt.count()) > 0 && (await opt.isVisible())) {
            await humanClickLocator(page, opt);
            await humanPause(page, 320, 680);
            return true;
          }
        }
        const fallbackOpt = page.locator('[role="option"], [role="menuitem"]').first();
        if ((await fallbackOpt.count()) > 0 && (await fallbackOpt.isVisible())) {
          await humanClickLocator(page, fallbackOpt);
          await humanPause(page, 280, 600);
          return true;
        }
      }
    } catch {
      // Continue
    }
  }
  return false;
}

async function runPublishJob(db: SupabaseClient, jobId: string): Promise<void> {
  const { data: job, error: jobErr } = await db
    .from('publishing_jobs')
    .select('*')
    .eq('id', jobId)
    .single();

  if (jobErr || !job) throw new Error('Antrean upload tidak ditemukan.');

  const updateJob = async (
    jobPatch: Record<string, unknown>,
    listingPatch?: Record<string, unknown>
  ) => {
    await db.from('publishing_jobs').update(jobPatch).eq('id', jobId);
    if (job.listing_id && listingPatch) {
      await db.from('listings').update(listingPatch).eq('id', job.listing_id);
    }
  };

  if (!job.account_id || !job.product_id) {
    await updateJob(
      { status: 'failed', progress_step: 'Gagal', error_message: 'Akun atau produk tidak lengkap.' },
      { status: 'failed', worker_status_detail: 'Akun atau produk tidak lengkap.' }
    );
    return;
  }

  const [{ data: product }, { data: images }, { data: listing }] = await Promise.all([
    db.from('products').select('*').eq('id', job.product_id).single(),
    db
      .from('product_images')
      .select('*')
      .eq('product_id', job.product_id)
      .order('sort_order', { ascending: true }),
    job.listing_id
      ? db.from('listings').select('*').eq('id', job.listing_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  if (!product) {
    await updateJob({ status: 'failed', progress_step: 'Gagal', error_message: 'Produk tidak ditemukan.' });
    return;
  }

  const tempDir = path.join(os.tmpdir(), `omni-upload-${jobId}`);
  try {
    const { data: accGuard } = await db
      .from('social_accounts')
      .select('id, cooldown_until, daily_publish_limit, last_warmup_at, safe_mode')
      .eq('id', job.account_id)
      .maybeSingle();

    if (accGuard?.cooldown_until && Date.parse(accGuard.cooldown_until) > Date.now()) {
      const resumeAt = new Date(accGuard.cooldown_until).toLocaleTimeString('id-ID');
      await updateJob(
        {
          status: 'needs_captcha',
          progress_step: 'Akun Dalam Jeda Keamanan',
          error_message: `Akun sedang dalam masa jeda anti-blok otomatis sampai ${resumeAt}.`,
        },
        {
          status: 'needs_user_action',
          worker_status_detail: `Menunggu jeda keamanan selesai (${resumeAt}).`,
        }
      );
      return;
    }

    const dailyLimit = Number(accGuard?.daily_publish_limit ?? 5);
    if (dailyLimit > 0) {
      const dayStart = new Date();
      dayStart.setUTCHours(0, 0, 0, 0);
      const { count } = await db
        .from('publishing_jobs')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', job.account_id)
        .eq('status', 'completed')
        .gte('updated_at', dayStart.toISOString());

      if ((count || 0) >= dailyLimit) {
        const tomorrow = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
        await updateJob(
          {
            status: 'pending',
            scheduled_for: tomorrow,
            progress_step: 'Menunggu Kuota Harian',
            error_message: `Batas aman harian (${dailyLimit} iklan/hari) tercapai. Dijadwalkan ulang otomatis.`,
          },
          {
            status: 'queued',
            worker_status_detail: `Kuota aman harian (${dailyLimit}/hari) tercapai, dijadwalkan ulang.`,
          }
        );
        return;
      }
    }

    // Human cooldown between consecutive uploads on the same FB account
    const prevPublishAt = lastPublishByAccount.get(job.account_id) || 0;
    const minCooldownMs = humanBetween(55000, 95000);
    const elapsedSincePrev = Date.now() - prevPublishAt;
    if (prevPublishAt > 0 && elapsedSincePrev < minCooldownMs) {
      const waitMs = minCooldownMs - elapsedSincePrev;
      await updateJob(
        { status: 'running', progress_step: 'Jeda Natural Anti-Spam', error_message: null },
        { status: 'uploading', worker_status_detail: `Menunggu jeda natural ${Math.ceil(waitMs / 1000)} detik...` }
      );
      await humanSleep(waitMs, waitMs + 2500);
    }

    await updateJob(
      { status: 'running', progress_step: 'Membuka Halaman FB Marketplace', error_message: null },
      { status: 'uploading', worker_status_detail: 'Membuka halaman pembuatan iklan FB...' }
    );

    const imageUrls = (images || []).map((img: { storage_url: string }) => img.storage_url);
    const localPhotoPaths = await downloadImagesToTemp(imageUrls, tempDir);

    const categorySchema = getCategorySchema(product.category_name);
    const mergedAttributes = {
      ...sanitizeAttributes((product.attributes as Record<string, unknown>) || {}),
      ...sanitizeAttributes((listing?.attributes as Record<string, unknown>) || {}),
    };

    const targetCreateUrl = `https://www.facebook.com${categorySchema.fbCreatePath}`;
    await runWithAutoProxyRecovery(job.account_id, db, targetCreateUrl, async (context) => {
      const page = context.pages()[0] || (await context.newPage());
      await page.bringToFront();

      // Natural warm-up visit to FB Home Feed before hitting Marketplace creation URL
      const needsWarmup =
        !accGuard?.last_warmup_at || Date.now() - Date.parse(accGuard.last_warmup_at) > 25 * 60 * 1000;
      if (needsWarmup) {
        await navigateFacebookPage(page, 'https://www.facebook.com/', 45000);
        await humanSleep(2200, 3800);
        await humanScroll(page, humanBetween(180, 420));
        await humanSleep(1400, 2600);
        await db
          .from('social_accounts')
          .update({ last_warmup_at: new Date().toISOString() })
          .eq('id', job.account_id);
      }

      await navigateFacebookPage(page, targetCreateUrl, 60000);
      await humanSleep(2400, 4200);
      await humanScroll(page, humanBetween(80, 180));

      const sessionCheck = await inspectFacebookSession(context, page);
      if (!sessionCheck.loggedIn) {
        const shotUrl = await uploadScreenshotProof(db, job.owner_id, `auth-required-${jobId}`, page);
        const cooldownIso = sessionCheck.checkpoint
          ? new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
          : null;
        await db
          .from('social_accounts')
          .update({
            session_status: sessionCheck.checkpoint ? 'checkpoint' : 'logged_out',
            novnc_active: true,
            last_checked_at: new Date().toISOString(),
            ...(cooldownIso ? { cooldown_until: cooldownIso } : {}),
          })
          .eq('id', job.account_id);

        await updateJob(
          {
            status: 'needs_captcha',
            progress_step: sessionCheck.checkpoint ? 'Butuh Verifikasi CAPTCHA' : 'Butuh Login Ulang',
            screenshot_url: shotUrl,
            error_message: sessionCheck.checkpoint
              ? 'Facebook meminta verifikasi keamanan / CAPTCHA. Buka Live Browser untuk menyelesaikan.'
              : 'Akun Facebook belum login. Buka Live Browser dan login terlebih dahulu.',
          },
          {
            status: 'needs_user_action',
            proof_screenshot_url: shotUrl,
            worker_status_detail: 'Menunggu login / verifikasi di Live Browser.',
          }
        );
        return;
      }

      await updateJob(
        { status: 'filling_form', progress_step: 'Sedang Mengisi Form' },
        { status: 'uploading', worker_status_detail: `Mengunggah foto & mengisi form ${categorySchema.category}...` }
      );

      if (localPhotoPaths.length > 0) {
        const fileInput = page.locator('input[type="file"][accept*="image"], input[type="file"]').first();
        if ((await fileInput.count()) > 0) {
          await fileInput.setInputFiles(localPhotoPaths);
          await humanPause(page, 2200, 3800);
        }
      }

      const titleText = String(listing?.title || product.name).slice(0, 100);
      const priceText = String(Math.round(Number(listing?.price ?? product.price ?? 0)));
      const descriptionText = String(listing?.description || product.description || '');
      const locationText = String(listing?.location || product.location || '').trim();

      if (categorySchema.fbCreatePath === '/marketplace/create/item') {
        await fillFirstVisible(
          page,
          ['input[aria-label*="Title" i]', 'input[aria-label*="Judul" i]', 'label:has-text("Title") input', 'label:has-text("Judul") input'],
          titleText
        );
        await humanPause(page, 380, 820);
      }

      await fillFirstVisible(
        page,
        ['input[aria-label*="Price" i]', 'input[aria-label*="Harga" i]', 'label:has-text("Price") input', 'label:has-text("Harga") input'],
        priceText
      );
      await humanPause(page, 400, 850);

      await humanScroll(page, humanBetween(140, 260));

      if (categorySchema.fbCreatePath === '/marketplace/create/item') {
        await selectDropdownOption(
          page,
          ['[aria-label*="Category" i]', '[aria-label*="Kategori" i]', 'label:has-text("Category")', 'label:has-text("Kategori")'],
          [product.category_name || 'Lainnya', 'Elektronik', 'Barang Rumah Tangga', 'Lainnya', 'Miscellaneous']
        );
        await humanPause(page, 450, 950);
      }

      if (categorySchema.supportsCondition) {
        await selectDropdownOption(
          page,
          ['[aria-label*="Condition" i]', '[aria-label*="Kondisi" i]', 'label:has-text("Condition")', 'label:has-text("Kondisi")'],
          CONDITION_LABELS[product.condition] || CONDITION_LABELS.new
        );
        await humanPause(page, 450, 950);
      }

      // Dynamic category-specific & optional common FB fields
      for (const fieldDef of [...categorySchema.fields, ...COMMON_MARKETPLACE_FIELDS]) {
        const attrValue = mergedAttributes[fieldDef.key];
        if (!attrValue) continue;

        if (fieldDef.type === 'select') {
          const triggerSels = fieldDef.fbLabels.flatMap((lbl) => [
            `[aria-label*="${lbl}" i]`,
            `label:has-text("${lbl}")`,
          ]);
          await selectDropdownOption(page, triggerSels, [attrValue]);
        } else {
          const inputSels = fieldDef.fbLabels.flatMap((lbl) => [
            `input[aria-label*="${lbl}" i]`,
            `label:has-text("${lbl}") input`,
            `textarea[aria-label*="${lbl}" i]`,
          ]);
          await fillFirstVisible(page, inputSels, attrValue);
        }
        await humanPause(page, 320, 720);
      }

      if (product.sku) {
        await fillFirstVisible(
          page,
          ['input[aria-label*="SKU" i]', 'label:has-text("SKU") input'],
          String(product.sku)
        );
      }

      await humanScroll(page, humanBetween(180, 320));

      await fillFirstVisible(
        page,
        ['textarea[aria-label*="Description" i]', 'textarea[aria-label*="Keterangan" i]', 'textarea[aria-label*="Deskripsi" i]', 'label:has-text("Description") textarea'],
        descriptionText
      );
      await humanPause(page, 500, 1050);

      if (locationText) {
        const locFilled = await fillFirstVisible(
          page,
          ['input[aria-label*="Location" i]', 'input[aria-label*="Lokasi" i]'],
          locationText
        );
        if (locFilled) {
          await humanPause(page, 1100, 1900);
          const suggestion = page.locator('[role="option"], [role="listbox"] [role="presentation"]').first();
          if ((await suggestion.count()) > 0 && (await suggestion.isVisible())) {
            await humanClickLocator(page, suggestion);
            await humanPause(page, 450, 850);
          }
        }
      }

      await humanPause(page, 900, 1800);

      const nextBtn = page
        .locator('[role="button"]:has-text("Next"), [role="button"]:has-text("Berikutnya"), button:has-text("Next"), button:has-text("Berikutnya")')
        .first();
      if ((await nextBtn.count()) > 0 && (await nextBtn.isVisible())) {
        await humanClickLocator(page, nextBtn);
        await humanPause(page, 1400, 2400);
      }

      const publishBtn = page
        .locator('[role="button"]:has-text("Publish"), [role="button"]:has-text("Terbitkan"), button:has-text("Publish"), button:has-text("Terbitkan")')
        .first();

      if ((await publishBtn.count()) === 0 || !(await publishBtn.isVisible())) {
        const formShot = await uploadScreenshotProof(db, job.owner_id, `form-review-${jobId}`, page);
        await updateJob(
          {
            status: 'needs_captcha',
            progress_step: 'Butuh Verifikasi CAPTCHA',
            screenshot_url: formShot,
            error_message:
              'Tombol Terbitkan belum aktif. Buka Live Browser untuk memeriksa atau menyelesaikan verifikasi.',
          },
          {
            status: 'needs_user_action',
            proof_screenshot_url: formShot,
            worker_status_detail: 'Form terisi, menunggu pemeriksaan user.',
          }
        );
        return;
      }

      await humanPause(page, 800, 1600);
      await humanClickLocator(page, publishBtn);
      lastPublishByAccount.set(job.account_id, Date.now());
      await humanPause(page, 4500, 6500);

      const postCheck = await inspectFacebookSession(context, page);
      if (postCheck.checkpoint || postCheck.captchaDetected) {
        const shotUrl = await uploadScreenshotProof(db, job.owner_id, `captcha-${jobId}`, page);
        await updateJob(
          {
            status: 'needs_captcha',
            progress_step: 'Butuh Verifikasi CAPTCHA',
            screenshot_url: shotUrl,
            error_message: 'Facebook meminta verifikasi CAPTCHA saat menerbitkan listing.',
          },
          {
            status: 'needs_user_action',
            proof_screenshot_url: shotUrl,
            worker_status_detail: 'Butuh verifikasi CAPTCHA di Live Browser.',
          }
        );
        return;
      }

      let finalListingUrl = page.url();
      if (!finalListingUrl.includes('/marketplace/item/')) {
        await page
          .goto('https://www.facebook.com/marketplace/you/selling', {
            waitUntil: 'domcontentloaded',
            timeout: 30000,
          })
          .catch(() => {});
        await humanSleep(1800, 2600);
        const firstLink = await page
          .locator('a[href*="/marketplace/item/"]')
          .first()
          .getAttribute('href')
          .catch(() => null);
        if (firstLink) {
          finalListingUrl = firstLink.startsWith('http')
            ? firstLink
            : `https://www.facebook.com${firstLink}`;
        }
      }

      const proofShot = await uploadScreenshotProof(db, job.owner_id, `published-${jobId}`, page);
      const nowIso = new Date().toISOString();

      await updateJob(
        {
          status: 'completed',
          progress_step: 'Tayang di FB',
          listing_url: finalListingUrl,
          screenshot_url: proofShot,
          error_message: null,
        },
        {
          status: 'published',
          listing_url: finalListingUrl,
          proof_screenshot_url: proofShot,
          published_at: nowIso,
          worker_status_detail: 'Berhasil tayang di Facebook Marketplace.',
        }
      );
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan upload otomatis.';
    await updateJob(
      { status: 'failed', progress_step: 'Gagal', error_message: message },
      { status: 'failed', worker_status_detail: message }
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function syncInboxForAccount(
  db: SupabaseClient,
  accountId: string,
  ownerId: string
): Promise<{ syncedThreads: number; newMessages: number; error?: string }> {
  let syncedThreads = 0;
  let newMessages = 0;
  try {
    await runWithAutoProxyRecovery(
      accountId,
      db,
      'https://www.facebook.com/marketplace/inbox',
      async (context) => {
        const existing = context
          .pages()
          .find((p) => p.url().includes('/marketplace/inbox') || p.url().includes('/messages'));
        const page = existing || (await context.newPage());

        await navigateFacebookPage(page, 'https://www.facebook.com/marketplace/inbox', 45000);
        await humanSleep(2200, 3200);

      const session = await inspectFacebookSession(context, page);
      if (!session.loggedIn) {
        await db
          .from('social_accounts')
          .update({
            session_status: session.checkpoint ? 'checkpoint' : 'logged_out',
            last_checked_at: new Date().toISOString(),
          })
          .eq('id', accountId);
        return;
      }

      const threads = await page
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
            const lines = ((el as HTMLElement).innerText || '')
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean);
            if (lines.length === 0) continue;
            items.push({
              externalThreadId: threadId,
              customerName: lines[0].slice(0, 100),
              previewText: (lines[1] || lines[0]).slice(0, 140),
              href: href.startsWith('http') ? href : `https://www.facebook.com${href}`,
            });
            if (items.length >= 12) break;
          }
          return items;
        })
        .catch(() => []);

      for (const th of threads) {
        syncedThreads += 1;
        const { data: existingConv } = await db
          .from('conversations')
          .select('id, customer_id, last_message_preview')
          .eq('owner_id', ownerId)
          .eq('account_id', accountId)
          .eq('external_thread_id', th.externalThreadId)
          .maybeSingle();

        let conversationId = existingConv?.id as string | undefined;
        let customerId = existingConv?.customer_id as string | undefined;

        if (!customerId) {
          const { data: createdCust } = await db
            .from('customers')
            .insert({ owner_id: ownerId, full_name: th.customerName })
            .select('id')
            .single();
          customerId = createdCust?.id;
        }
        if (!customerId) continue;

        const nowIso = new Date().toISOString();
        if (!conversationId) {
          const { data: createdConv } = await db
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

        if (!existingConv || existingConv.last_message_preview !== th.previewText) {
          await page.goto(th.href, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
          await humanSleep(1400, 2200);

          const scrapedMsgs = await page
            .evaluate(() => {
              const rows = Array.from(
                document.querySelectorAll('[role="row"] [dir="auto"], [data-testid="message-container"] [dir="auto"]')
              );
              const collected: Array<{ direction: 'incoming' | 'outgoing'; text: string }> = [];
              for (const node of rows.slice(-12)) {
                const text = ((node as HTMLElement).innerText || '').trim();
                if (!text || text.length > 2000) continue;
                const rect = (node as HTMLElement).getBoundingClientRect();
                collected.push({
                  direction: rect.left > window.innerWidth * 0.55 ? 'outgoing' : 'incoming',
                  text,
                });
              }
              return collected;
            })
            .catch(() => []);

          const listToProcess =
            scrapedMsgs.length > 0
              ? scrapedMsgs
              : [{ direction: 'incoming' as const, text: th.previewText }];

          for (const msg of listToProcess) {
            const dedup = crypto
              .createHash('sha256')
              .update([ownerId, accountId, th.externalThreadId, msg.direction, msg.text].join('|'))
              .digest('hex');

            const { data: existingMsg } = await db
              .from('messages')
              .select('id')
              .eq('dedup_hash', dedup)
              .maybeSingle();

            if (!existingMsg) {
              await db.from('messages').insert({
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
                await db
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
      error: err instanceof Error ? err.message : 'Gagal sinkronisasi chat.',
    };
  }
}

async function processOutboundQueue(db: SupabaseClient): Promise<number> {
  const { data: queuedRows } = await db
    .from('outbound_messages')
    .select('*')
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(10);

  if (!queuedRows || queuedRows.length === 0) return 0;

  let sentCount = 0;
  for (const row of queuedRows) {
    await db.from('outbound_messages').update({ status: 'sending' }).eq('id', row.id);
    try {
      await withAccountLock(row.account_id, async (context) => {
        const existing = context
          .pages()
          .find((p) => p.url().includes('/marketplace/inbox') || p.url().includes('/messages'));
        const page = existing || (await context.newPage());
        const targetUrl = row.external_thread_id
          ? row.external_thread_id.startsWith('http')
            ? row.external_thread_id
            : `https://www.facebook.com/messages/t/${row.external_thread_id}`
          : 'https://www.facebook.com/marketplace/inbox';

        await navigateFacebookPage(page, targetUrl, 45000);
        await humanPause(page, 1800, 3200);

        const session = await inspectFacebookSession(context, page);
        if (!session.loggedIn) {
          throw new Error('Akun Facebook belum login di browser.');
        }

        if (!row.external_thread_id && row.recipient_name) {
          const threadLink = page
            .locator(`a:has-text("${String(row.recipient_name).replace(/"/g, '')}")`)
            .first();
          if ((await threadLink.count()) > 0) {
            await humanClickLocator(page, threadLink);
            await humanPause(page, 1200, 2200);
          }
        }

        const composer = page
          .locator(
            '[role="textbox"][contenteditable="true"], [aria-label*="Message" i][contenteditable="true"], [aria-label*="Pesan" i][contenteditable="true"]'
          )
          .last();

        if ((await composer.count()) === 0) {
          throw new Error('Kolom ketik pesan Facebook tidak ditemukan.');
        }

        await humanTypeLocator(page, composer, row.message_text, { clearFirst: false });
        await humanPause(page, 350, 850);
        await page.keyboard.press('Enter');
        await humanPause(page, 1400, 2400);

        const sentAt = new Date().toISOString();
        await db
          .from('outbound_messages')
          .update({ status: 'sent', sent_at: sentAt, error_message: null })
          .eq('id', row.id);

        if (row.message_id) {
          await db.from('messages').update({ status: 'sent', sent_at: sentAt }).eq('id', row.message_id);
        }
        sentCount += 1;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim balasan ke Facebook.';
      await db.from('outbound_messages').update({ status: 'failed', error_message: msg }).eq('id', row.id);
      if (row.message_id) {
        await db.from('messages').update({ status: 'failed' }).eq('id', row.message_id);
      }
    }
  }
  return sentCount;
}

export function mountIntegratedWorker(app: express.Express, httpServer: http.Server): void {
  fs.mkdirSync(PROFILE_BASE_DIR, { recursive: true });

  app.get('/api/worker/health', (_req, res) => {
    const engine = getAntiDetectEngineStatus();
    res.json({
      status: 'ok',
      mode: 'integrated',
      supabaseReady: true,
      adminLoopsReady: Boolean(supabaseAdmin),
      novncDirReady: true,
      activeBrowsers: activeContexts.size,
      antiDetect: engine,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/worker/anti-detect/status', async (req, res) => {
    try {
      await authenticateRequest(req);
      res.json(getAntiDetectEngineStatus());
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Autentikasi gagal.' });
    }
  });

  app.post('/api/worker/anti-detect/cloakbrowser-key', async (req, res) => {
    try {
      await authenticateRequest(req);
      const licenseKey = typeof req.body?.licenseKey === 'string' ? req.body.licenseKey.trim() : '';
      setRuntimeCloakBrowserKey(licenseKey);
      res.json({ saved: true, ...getAntiDetectEngineStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan kunci CloakBrowser.' });
    }
  });

  app.post('/api/worker/proxies/discover', async (req, res) => {
    try {
      await authenticateRequest(req);
      const rawCountries = Array.isArray(req.body?.countries) ? req.body.countries : ['ID', 'SG', 'MY'];
      const countries = rawCountries.map((c: unknown) => String(c || '').trim().toUpperCase()).filter(Boolean);
      const proxies = await discoverFreeProxies(countries.length > 0 ? countries : ['ID', 'SG', 'MY']);
      res.json({ proxies });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mencari proxy gratis.' });
    }
  });

  app.post('/api/worker/proxies/test', async (req, res) => {
    try {
      await authenticateRequest(req);
      const proxyUrl = typeof req.body?.proxyUrl === 'string' ? req.body.proxyUrl : '';
      const result = await testProxyConnection(proxyUrl);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menguji proxy.' });
    }
  });

  app.post('/api/worker/accounts/:accountId/anti-detect', async (req, res) => {
    try {
      const { userId, db } = await authenticateRequest(req);
      const accountId = assertValidUuid(String(req.params.accountId));
      const { data: acc, error } = await db
        .from('social_accounts')
        .select('id, owner_id, proxy_url, proxy_country, proxy_timezone, proxy_locale, fingerprint_seed')
        .eq('id', accountId)
        .single();

      if (error || !acc || acc.owner_id !== userId) {
        res.status(404).json({ error: 'Akun Facebook tidak ditemukan.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};

      if (typeof body.proxyMode === 'string' && ['auto', 'manual', 'direct'].includes(body.proxyMode)) {
        patch.proxy_mode = body.proxyMode;
      }

      if (typeof body.proxyUrl === 'string') {
        const trimmed = body.proxyUrl.trim();
        if (!trimmed) {
          patch.proxy_url = null;
          patch.proxy_exit_ip = null;
          patch.proxy_isp = null;
          patch.proxy_is_residential = false;
          patch.proxy_latency_ms = null;
          patch.proxy_last_checked_at = null;
        } else {
          const validated = validateProxyUrl(trimmed);
          const probe = await testProxyConnection(validated);
          patch.proxy_url = validated;
          patch.proxy_exit_ip = probe.exitIp;
          patch.proxy_country = probe.country || (typeof body.proxyCountry === 'string' ? body.proxyCountry : 'ID');
          patch.proxy_isp = probe.isp;
          patch.proxy_is_residential = probe.isResidential;
          patch.proxy_timezone = probe.timezone;
          patch.proxy_locale = probe.locale;
          patch.proxy_latency_ms = probe.latencyMs;
          patch.proxy_last_checked_at = new Date().toISOString();
        }
      } else if (typeof body.proxyCountry === 'string' && body.proxyCountry.trim()) {
        const geo = countryToLocaleTimezone(body.proxyCountry);
        patch.proxy_country = geo.country;
        patch.proxy_timezone = geo.timezone;
        patch.proxy_locale = geo.locale;
      }

      if (typeof body.browserEngine === 'string' && ['auto', 'cloakbrowser', 'patchright'].includes(body.browserEngine)) {
        patch.browser_engine = body.browserEngine;
      }

      if (typeof body.safeMode === 'boolean') {
        patch.safe_mode = body.safeMode;
      }

      if (typeof body.dailyPublishLimit === 'number' && Number.isFinite(body.dailyPublishLimit)) {
        patch.daily_publish_limit = Math.max(1, Math.min(50, Math.round(body.dailyPublishLimit)));
      }

      if (body.resetCooldown === true) {
        patch.cooldown_until = null;
      }

      if (body.regenerateSeed === true) {
        patch.fingerprint_seed = Math.floor(100000 + Math.random() * 899999);
      }

      if (Object.keys(patch).length > 0) {
        const { error: updErr } = await db.from('social_accounts').update(patch).eq('id', accountId);
        if (updErr) throw updErr;
      }

      await closeAccountContext(accountId);

      const { data: updated } = await db
        .from('social_accounts')
        .select(
          'id, proxy_mode, proxy_url, proxy_country, proxy_exit_ip, proxy_isp, proxy_is_residential, proxy_timezone, proxy_locale, proxy_latency_ms, browser_engine, fingerprint_seed, safe_mode, daily_publish_limit, cooldown_until'
        )
        .eq('id', accountId)
        .single();

      res.json({
        saved: true,
        account: updated
          ? {
              ...updated,
              proxy_url_masked: maskProxyUrl(updated.proxy_url),
            }
          : null,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan anti-blok.' });
    }
  });

  app.post('/api/worker/accounts/:accountId/open-login', async (req, res) => {
    try {
      const { userId, db } = await authenticateRequest(req);
      const accountId = assertValidUuid(String(req.params.accountId));
      const { data: acc, error } = await db
        .from('social_accounts')
        .select('id, owner_id')
        .eq('id', accountId)
        .single();
      if (error || !acc || acc.owner_id !== userId) {
        res.status(404).json({ error: 'Akun Facebook tidak ditemukan.' });
        return;
      }

      const status = await runWithAutoProxyRecovery(
        accountId,
        db,
        'https://www.facebook.com/',
        async (context) => {
          const page = context.pages()[0] || (await context.newPage());
          await page.bringToFront();
          if (!page.url().includes('facebook.com')) {
            await navigateFacebookPage(page, 'https://www.facebook.com/', 45000);
          }
          await humanSleep(1200, 1800);
          const resCheck = await inspectFacebookSession(context, page);
          if (resCheck.loggedIn) {
            const liveCookies = await context.cookies('https://www.facebook.com').catch(() => []);
            if (liveCookies.length > 0) {
              await saveEncryptedAccountCookies(
                supabaseAdmin || db,
                accountId,
                acc.owner_id,
                liveCookies,
                'browser',
                Boolean(supabaseAdmin)
              ).catch(() => {});
            }
          }
          return resCheck;
        }
      );

      await db
        .from('social_accounts')
        .update({
          session_status: status.sessionStatus,
          novnc_active: true,
          last_checked_at: new Date().toISOString(),
          ...(status.loggedIn ? { last_manually_verified_at: new Date().toISOString(), cooldown_until: null } : {}),
        })
        .eq('id', accountId);

      const ticket = createViewerTicket(userId, accountId);
      const meta = activeContextMeta.get(accountId);
      res.json({
        viewerUrl: `/api/worker/viewer?ticket=${encodeURIComponent(ticket)}`,
        ticket,
        engineUsed: meta?.engineUsed || null,
        ...status,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuka browser.' });
    }
  });

  app.post('/api/worker/accounts/:accountId/check-login', async (req, res) => {
    try {
      const { userId, db } = await authenticateRequest(req);
      const accountId = assertValidUuid(String(req.params.accountId));
      const { data: acc, error } = await db
        .from('social_accounts')
        .select('id, owner_id')
        .eq('id', accountId)
        .single();
      if (error || !acc || acc.owner_id !== userId) {
        res.status(404).json({ error: 'Akun Facebook tidak ditemukan.' });
        return;
      }

      const status = await runWithAutoProxyRecovery(
        accountId,
        db,
        'https://www.facebook.com/',
        async (context) => {
          const page = context.pages()[0] || (await context.newPage());
          if (!page.url().includes('facebook.com')) {
            await navigateFacebookPage(page, 'https://www.facebook.com/', 45000);
          }
          await humanSleep(1200, 2000);
          const resCheck = await inspectFacebookSession(context, page);
          if (resCheck.loggedIn) {
            const liveCookies = await context.cookies('https://www.facebook.com').catch(() => []);
            if (liveCookies.length > 0) {
              await saveEncryptedAccountCookies(
                supabaseAdmin || db,
                accountId,
                acc.owner_id,
                liveCookies,
                'browser',
                Boolean(supabaseAdmin)
              ).catch(() => {});
            }
          }
          return resCheck;
        }
      );

      await db
        .from('social_accounts')
        .update({
          session_status: status.sessionStatus,
          last_checked_at: new Date().toISOString(),
          ...(status.loggedIn ? { last_manually_verified_at: new Date().toISOString() } : {}),
        })
        .eq('id', accountId);

      res.json(status);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mengecek status login.' });
    }
  });

  app.post('/api/worker/accounts/:accountId/import-cookies', async (req, res) => {
    try {
      const { userId, db } = await authenticateRequest(req);
      const accountId = assertValidUuid(String(req.params.accountId));
      const { data: acc, error } = await db
        .from('social_accounts')
        .select('id, owner_id, proxy_mode, proxy_url, proxy_country')
        .eq('id', accountId)
        .single();
      if (error || !acc || acc.owner_id !== userId) {
        res.status(404).json({ error: 'Akun Facebook tidak ditemukan.' });
        return;
      }

      const rawCookies = typeof req.body?.cookies === 'string' ? req.body.cookies : '';
      const parsedCookies = parseFacebookCookies(rawCookies);

      // Sync window dimensions to imported Facebook 'wd' cookie to avoid mismatch detection
      const wdViewport = extractViewportFromCookies(parsedCookies);
      if (wdViewport) {
        await db
          .from('social_accounts')
          .update({
            viewport_width: wdViewport.width,
            viewport_height: wdViewport.height,
            cooldown_until: null,
          })
          .eq('id', accountId);
      }

      // Close existing context so it relaunches cleanly with updated wd viewport + verified proxy
      await closeAccountContext(accountId);

      const result = await runWithAutoProxyRecovery(
        accountId,
        db,
        'https://www.facebook.com/',
        async (context) => {
          await context.clearCookies();
          await context.addCookies(parsedCookies);

          const page = context.pages()[0] || (await context.newPage());
          // Enter through Facebook home feed naturally (like real browser restore) instead of jumping cold to Marketplace
          await navigateFacebookPage(page, 'https://www.facebook.com/', 45000);
          await humanSleep(2600, 4200);
          await humanScroll(page, humanBetween(140, 320));
          await humanSleep(1200, 2000);

          const session = await inspectFacebookSession(context, page);
          const liveCookies = await context.cookies('https://www.facebook.com').catch(() => []);
          return { session, liveCookies };
        }
      );

      const nowIso = new Date().toISOString();
      await db
        .from('social_accounts')
        .update({
          session_status: result.session.sessionStatus,
          last_checked_at: nowIso,
          ...(result.session.loggedIn
            ? {
                last_manually_verified_at: nowIso,
                last_warmup_at: nowIso,
                cooldown_until: null,
              }
            : result.session.checkpoint
            ? { cooldown_until: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() }
            : {}),
        })
        .eq('id', accountId);

      if (!result.session.loggedIn) {
        const errMsg = result.session.checkpoint
          ? 'Cookies diterima, tetapi Facebook meminta verifikasi keamanan / checkpoint. Pastikan akun memakai Proxy Indonesia / CloakBrowser atau buka Live Browser untuk menyelesaikannya.'
          : 'Cookies ditolak atau sudah kedaluwarsa oleh Facebook. Pastikan Anda menyalin cookies terbaru dari browser yang sedang login Facebook.';
        res.status(400).json({ error: errMsg, ...result.session });
        return;
      }

      const cookiesToPersist =
        result.liveCookies.some((c) => c.name === 'c_user') ? result.liveCookies : parsedCookies;
      await saveEncryptedAccountCookies(
        supabaseAdmin || db,
        accountId,
        userId,
        cookiesToPersist,
        'cookies',
        Boolean(supabaseAdmin)
      );

      const meta = activeContextMeta.get(accountId);
      res.json({
        ...result.session,
        cookieCount: cookiesToPersist.length,
        persistentSaved: true,
        engineUsed: meta?.engineUsed || null,
        proxyActive: Boolean(meta?.proxyUrl),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mengimpor cookies Facebook.' });
    }
  });

  app.post('/api/worker/accounts/:accountId/clear-cookies', async (req, res) => {
    try {
      const { userId, db } = await authenticateRequest(req);
      const accountId = assertValidUuid(String(req.params.accountId));
      const { data: acc, error } = await db
        .from('social_accounts')
        .select('id, owner_id')
        .eq('id', accountId)
        .single();
      if (error || !acc || acc.owner_id !== userId) {
        res.status(404).json({ error: 'Akun Facebook tidak ditemukan.' });
        return;
      }

      await closeAccountContext(accountId);
      const profileDir = resolveAccountProfileDir(accountId);
      fs.rmSync(profileDir, { recursive: true, force: true });
      fs.mkdirSync(profileDir, { recursive: true });

      await deleteEncryptedAccountCookies(
        supabaseAdmin || db,
        accountId,
        userId,
        Boolean(supabaseAdmin)
      );

      res.json({ cleared: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menghapus cookies tersimpan.' });
    }
  });

  app.post('/api/worker/accounts/:accountId/close-browser', async (req, res) => {
    try {
      const { userId, db } = await authenticateRequest(req);
      const accountId = assertValidUuid(String(req.params.accountId));
      const { data: acc, error } = await db
        .from('social_accounts')
        .select('id, owner_id')
        .eq('id', accountId)
        .single();
      if (error || !acc || acc.owner_id !== userId) {
        res.status(404).json({ error: 'Akun Facebook tidak ditemukan.' });
        return;
      }
      const ctx = activeContexts.get(accountId);
      if (ctx) {
        const liveCookies = await ctx.cookies('https://www.facebook.com').catch(() => []);
        if (liveCookies.some((c) => c.name === 'c_user' && Boolean(c.value))) {
          await saveEncryptedAccountCookies(
            supabaseAdmin || db,
            accountId,
            acc.owner_id,
            liveCookies,
            'browser',
            Boolean(supabaseAdmin)
          ).catch(() => {});
        }
      }
      await closeAccountContext(accountId);
      await db.from('social_accounts').update({ novnc_active: false }).eq('id', accountId);
      res.json({ closed: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menutup browser.' });
    }
  });

  app.post('/api/worker/publish', async (req, res) => {
    try {
      const { userId, db } = await authenticateRequest(req);
      const jobId = assertValidUuid(String(req.body?.jobId || '').trim());
      const { data: job, error } = await db
        .from('publishing_jobs')
        .select('id, owner_id, scheduled_for, status')
        .eq('id', jobId)
        .single();

      if (error || !job || job.owner_id !== userId) {
        res.status(404).json({ error: 'Antrean upload tidak ditemukan.' });
        return;
      }

      const scheduledAtMs = job.scheduled_for ? Date.parse(job.scheduled_for) : 0;
      if (Number.isFinite(scheduledAtMs) && scheduledAtMs > Date.now() + 15000) {
        res.status(202).json({
          accepted: true,
          scheduled: true,
          scheduledFor: job.scheduled_for,
          jobId,
        });
        return;
      }

      if (!activeJobs.has(jobId)) {
        activeJobs.add(jobId);
        runPublishJob(db, jobId)
          .catch((err) => console.error('[Integrated Publish Error]', err))
          .finally(() => activeJobs.delete(jobId));
      }
      res.status(202).json({ accepted: true, scheduled: false, jobId });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Permintaan upload tidak valid.' });
    }
  });

  app.post('/api/worker/publish-due', async (req, res) => {
    try {
      const { userId, db } = await authenticateRequest(req);
      const nowIso = new Date().toISOString();
      const { data: dueJobs, error } = await db
        .from('publishing_jobs')
        .select('id')
        .eq('owner_id', userId)
        .eq('status', 'pending')
        .lte('scheduled_for', nowIso)
        .order('scheduled_for', { ascending: true })
        .limit(10);

      if (error) throw error;

      let triggered = 0;
      for (const job of dueJobs || []) {
        if (!activeJobs.has(job.id)) {
          activeJobs.add(job.id);
          triggered += 1;
          runPublishJob(db, job.id)
            .catch((err) => console.error('[Due Publish Error]', err))
            .finally(() => activeJobs.delete(job.id));
        }
      }
      res.json({ triggered });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menjalankan antrean terjadwal.' });
    }
  });

  app.post('/api/worker/inbox/sync', async (req, res) => {
    try {
      const { userId, db } = await authenticateRequest(req);
      const accountId = assertValidUuid(String(req.body?.accountId || '').trim());
      const { data: acc, error } = await db
        .from('social_accounts')
        .select('id, owner_id')
        .eq('id', accountId)
        .single();
      if (error || !acc || acc.owner_id !== userId) {
        res.status(404).json({ error: 'Akun Facebook tidak ditemukan.' });
        return;
      }
      const result = await syncInboxForAccount(db, acc.id, acc.owner_id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal sinkronisasi chat.' });
    }
  });

  app.post('/api/worker/inbox/send', async (req, res) => {
    try {
      const { db } = await authenticateRequest(req);
      const processed = await processOutboundQueue(db);
      res.json({ processed });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mengirim balasan.' });
    }
  });

  app.get('/api/worker/viewer', (req, res) => {
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
    const verified = verifyViewerTicket(ticket);
    if (!verified) {
      res.status(401).send('Sesi Live Browser kedaluwarsa. Silakan klik ulang tombol Buka Browser.');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderLiveViewerHtml(ticket));
  });

  // WebSocket server for CDP live browser streaming (/api/worker/ws)
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== '/api/worker/ws') {
        return;
      }
      const ticket = url.searchParams.get('ticket');
      const verified = verifyViewerTicket(ticket);
      if (!verified) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, verified);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws: WebSocket, meta: { userId: string; accountId: string }) => {
    let cdp: CDPSession | null = null;
    let urlInterval: NodeJS.Timeout | null = null;
    let flushTimer: NodeJS.Timeout | null = null;
    let currentPage: Page | null = null;
    let cleaned = false;
    let lastSentUrl = '';
    let lastFrameSentAt = 0;
    let pendingFrameBuf: Buffer | null = null;
    let inputQueue: Promise<void> = Promise.resolve();

    activeViewerCounts.set(meta.accountId, (activeViewerCounts.get(meta.accountId) || 0) + 1);

    const cleanup = async () => {
      if (cleaned) return;
      cleaned = true;
      const nextCount = Math.max(0, (activeViewerCounts.get(meta.accountId) || 1) - 1);
      if (nextCount === 0) {
        activeViewerCounts.delete(meta.accountId);
      } else {
        activeViewerCounts.set(meta.accountId, nextCount);
      }
      if (urlInterval) clearInterval(urlInterval);
      if (flushTimer) clearTimeout(flushTimer);
      pendingFrameBuf = null;
      if (cdp) {
        await cdp.send('Page.stopScreencast').catch(() => {});
        await cdp.detach().catch(() => {});
        cdp = null;
      }
    };

    try {
      const context = await getOrLaunchAccountContext(meta.accountId);
      currentPage = context.pages()[0] || (await context.newPage());
      const vp = currentPage.viewportSize();
      if (!vp || vp.width !== 1024 || vp.height !== 680) {
        await currentPage.setViewportSize({ width: 1024, height: 680 }).catch(() => {});
      }
      if (!currentPage.url().includes('facebook.com')) {
        await currentPage
          .goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 45000 })
          .catch(() => {});
      }

      const sendMeta = (force = false) => {
        if (ws.readyState !== WebSocket.OPEN || !currentPage) return;
        const currentUrl = currentPage.url();
        if (!force && currentUrl === lastSentUrl) return;
        lastSentUrl = currentUrl;
        ws.send(
          JSON.stringify({
            type: 'meta',
            url: currentUrl,
            width: 1024,
            height: 680,
          })
        );
      };

      const MIN_FRAME_INTERVAL_MS = 90;
      const MAX_WS_BUFFERED_BYTES = 96 * 1024;

      const tryFlushFrame = () => {
        flushTimer = null;
        if (ws.readyState !== WebSocket.OPEN || !pendingFrameBuf) return;
        const now = Date.now();
        const elapsed = now - lastFrameSentAt;
        if (elapsed < MIN_FRAME_INTERVAL_MS || ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
          flushTimer = setTimeout(tryFlushFrame, Math.max(40, MIN_FRAME_INTERVAL_MS - elapsed));
          return;
        }
        const buf = pendingFrameBuf;
        pendingFrameBuf = null;
        lastFrameSentAt = now;
        ws.send(buf, { binary: true });
      };

      cdp = await context.newCDPSession(currentPage);
      cdp.on('Page.screencastFrame', (frame) => {
        cdp?.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
        if (ws.readyState !== WebSocket.OPEN) return;

        const buf = Buffer.from(frame.data, 'base64');
        const now = Date.now();
        if (now - lastFrameSentAt >= MIN_FRAME_INTERVAL_MS && ws.bufferedAmount <= MAX_WS_BUFFERED_BYTES) {
          pendingFrameBuf = null;
          if (flushTimer) {
            clearTimeout(flushTimer);
            flushTimer = null;
          }
          lastFrameSentAt = now;
          ws.send(buf, { binary: true });
        } else {
          pendingFrameBuf = buf;
          if (!flushTimer) {
            const waitMs = Math.max(30, MIN_FRAME_INTERVAL_MS - (now - lastFrameSentAt));
            flushTimer = setTimeout(tryFlushFrame, waitMs);
          }
        }
      });

      await cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 58,
        maxWidth: 1024,
        maxHeight: 680,
        everyNthFrame: 2,
      });

      const firstShot = await currentPage.screenshot({ type: 'jpeg', quality: 65 }).catch(() => null);
      if (firstShot && ws.readyState === WebSocket.OPEN) {
        lastFrameSentAt = Date.now();
        ws.send(firstShot, { binary: true });
      }
      sendMeta(true);
      urlInterval = setInterval(() => sendMeta(false), 2000);

      ws.on('message', (raw) => {
        if (!currentPage) return;
        let msg: {
          type: string;
          action?: string;
          x?: number;
          y?: number;
          button?: 'left' | 'right';
          deltaX?: number;
          deltaY?: number;
          key?: string;
          text?: string;
        };
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }

        const page = currentPage;
        inputQueue = inputQueue
          .then(async () => {
            if (ws.readyState !== WebSocket.OPEN) return;
            if (msg.type === 'mouse' && typeof msg.x === 'number' && typeof msg.y === 'number') {
              const x = Math.max(0, Math.min(1024, Math.round(msg.x)));
              const y = Math.max(0, Math.min(680, Math.round(msg.y)));
              const btn = msg.button || 'left';
              if (msg.action === 'click') {
                await page.mouse.click(x, y, { button: btn });
                sendMeta(false);
              } else if (msg.action === 'move') {
                await page.mouse.move(x, y);
              } else if (msg.action === 'down') {
                await page.mouse.move(x, y);
                await page.mouse.down({ button: btn });
              } else if (msg.action === 'up') {
                await page.mouse.move(x, y);
                await page.mouse.up({ button: btn });
                sendMeta(false);
              }
            } else if (msg.type === 'wheel') {
              await page.mouse.wheel(Number(msg.deltaX || 0), Number(msg.deltaY || 0));
            } else if (msg.type === 'key') {
              if (msg.action === 'press' && msg.key) {
                await page.keyboard.press(msg.key);
              } else if (msg.action === 'text' && msg.text) {
                if (msg.text.length === 1) {
                  await page.keyboard.type(msg.text);
                } else {
                  await page.keyboard.insertText(msg.text);
                }
              }
            } else if (msg.type === 'nav') {
              if (msg.action === 'back') await page.goBack().catch(() => {});
              if (msg.action === 'reload') await page.reload().catch(() => {});
              sendMeta(true);
            }
          })
          .catch(() => {});
      });

      ws.on('close', cleanup);
      ws.on('error', cleanup);
    } catch {
      await cleanup();
      ws.close();
    }
  });

  // Optional background polling loop when SUPABASE_SERVICE_ROLE_KEY is configured in .env
  if (supabaseAdmin) {
    let pollingInbox = false;
    let pollingJobs = false;

    setInterval(async () => {
      if (pollingJobs) return;
      pollingJobs = true;
      try {
        await processOutboundQueue(supabaseAdmin);
        const { data: pendingJobs } = await supabaseAdmin
          .from('publishing_jobs')
          .select('id')
          .eq('status', 'pending')
          .lte('scheduled_for', new Date().toISOString())
          .order('created_at', { ascending: true })
          .limit(3);

        for (const job of pendingJobs || []) {
          if (!activeJobs.has(job.id)) {
            activeJobs.add(job.id);
            runPublishJob(supabaseAdmin, job.id)
              .catch(() => {})
              .finally(() => activeJobs.delete(job.id));
          }
        }
      } catch {
        // Ignore transient errors
      } finally {
        pollingJobs = false;
      }
    }, 6000);

    // Anti-Ban Safe Inbox Sync Loop:
    // Poll gently every 10 minutes instead of 20 seconds so cloud sessions never get rate-flagged.
    setInterval(async () => {
      if (pollingInbox) return;
      pollingInbox = true;
      try {
        const { data: activeAccounts } = await supabaseAdmin
          .from('social_accounts')
          .select('id, owner_id, safe_mode, proxy_mode, proxy_url, cooldown_until')
          .eq('session_status', 'active')
          .limit(10);

        for (const acc of activeAccounts || []) {
          if ((activeViewerCounts.get(acc.id) || 0) > 0) continue;
          if (acc.cooldown_until && Date.parse(acc.cooldown_until) > Date.now()) continue;
          // In safe_mode, never hammer FB inbox from bare datacenter IP when proxy isn't active
          if (acc.safe_mode !== false && acc.proxy_mode !== 'direct' && !acc.proxy_url) {
            continue;
          }
          await syncInboxForAccount(supabaseAdmin, acc.id, acc.owner_id);
          await humanSleep(4000, 9000);
        }
      } catch {
        // Ignore transient errors
      } finally {
        pollingInbox = false;
      }
    }, 600000);
  }
}
