import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { config, supabaseAdmin } from './config.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ActiveContextEntry {
  accountId: string;
  context: BrowserContext;
  busy: boolean;
  lastActiveAt: number;
  proxyUrl: string | null;
  proxyMode: string;
}

const activeContexts = new Map<string, ActiveContextEntry>();

export function assertValidAccountId(accountId: string): string {
  if (!UUID_RE.test(accountId)) {
    throw new Error('ID akun tidak valid.');
  }
  return accountId;
}

export function resolveProfileDir(accountId: string): string {
  const safeId = assertValidAccountId(accountId);
  fs.mkdirSync(config.profileBaseDir, { recursive: true });
  const resolved = path.resolve(config.profileBaseDir, safeId);
  if (!resolved.startsWith(config.profileBaseDir + path.sep)) {
    throw new Error('Path profil browser tidak valid.');
  }
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

function buildWorkerProxyOption(rawUrl: string | null | undefined) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(/^[a-z0-9]+:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    const proto = parsed.protocol.replace(':', '').toLowerCase();
    if (!['http', 'https', 'socks4', 'socks5'].includes(proto)) return undefined;
    const port = parsed.port || (proto === 'https' ? '443' : proto === 'http' ? '8080' : '1080');
    return {
      server: `${parsed.protocol}//${parsed.hostname}:${port}`,
      ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
      ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    };
  } catch {
    return undefined;
  }
}

export async function getOrLaunchAccountContext(
  accountId: string,
  opts?: { forceDirect?: boolean }
): Promise<BrowserContext> {
  const existing = activeContexts.get(accountId);
  if (existing && !opts?.forceDirect) {
    try {
      existing.context.pages();
      existing.lastActiveAt = Date.now();
      return existing.context;
    } catch {
      activeContexts.delete(accountId);
    }
  }
  if (existing && opts?.forceDirect) {
    await closeAccountContext(accountId);
  }

  let proxyUrl: string | null = null;
  let proxyMode = 'direct';
  let locale = 'id-ID';
  let timezoneId = 'Asia/Jakarta';
  let seed = 424242;
  let winW = 1366;
  let winH = 860;

  if (supabaseAdmin) {
    const { data } = await supabaseAdmin
      .from('social_accounts')
      .select(
        'proxy_url, proxy_mode, proxy_locale, proxy_timezone, fingerprint_seed, viewport_width, viewport_height'
      )
      .eq('id', accountId)
      .maybeSingle();
    if (data) {
      proxyMode = opts?.forceDirect ? 'direct' : data.proxy_mode || 'direct';
      proxyUrl = proxyMode === 'direct' ? null : data.proxy_url || null;
      locale = data.proxy_locale || 'id-ID';
      timezoneId = data.proxy_timezone || 'Asia/Jakarta';
      seed = data.fingerprint_seed || 424242;
      winW = Math.max(1024, Math.min(1920, data.viewport_width || 1366));
      winH = Math.max(680, Math.min(1200, data.viewport_height || 860));
    }
  }

  const profileDir = resolveProfileDir(accountId);
  const hasDisplay = Boolean(process.env.DISPLAY);
  const useHeadless = config.headless || !hasDisplay;
  const proxyOption = buildWorkerProxyOption(proxyUrl);

  const pickExe = (): { executablePath?: string; isHeadlessShell: boolean } => {
    const check = (p?: string | null) => (p && fs.existsSync(p) ? p : undefined);
    const envExe =
      check(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()) ||
      check(process.env.CHROME_EXECUTABLE_PATH?.trim());
    if (envExe) return { executablePath: envExe, isHeadlessShell: path.basename(envExe).includes('headless-shell') };
    try {
      const pw = check(chromium.executablePath());
      if (pw) return { executablePath: pw, isHeadlessShell: false };
    } catch {}
    for (const c of [
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    ]) {
      const found = check(c);
      if (found) return { executablePath: found, isHeadlessShell: path.basename(found).includes('headless-shell') };
    }
    const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH?.trim(), '/ms-playwright', path.join(os.homedir(), '.cache', 'ms-playwright')].filter(Boolean) as string[];
    for (const r of roots) {
      if (!fs.existsSync(r)) continue;
      for (const e of fs.readdirSync(r).sort().reverse()) {
        if (e.startsWith('chromium-')) {
          const hit = check(path.join(r, e, 'chrome-linux64', 'chrome')) || check(path.join(r, e, 'chrome-linux', 'chrome'));
          if (hit) return { executablePath: hit, isHeadlessShell: false };
        }
        if (e.startsWith('chromium_headless_shell-')) {
          const hit = check(path.join(r, e, 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
          if (hit) return { executablePath: hit, isHeadlessShell: true };
        }
      }
    }
    return { executablePath: undefined, isHeadlessShell: false };
  };

  const { executablePath, isHeadlessShell } = pickExe();
  if (!executablePath) {
    throw new Error(
      'Browser Chromium/Chrome tidak ditemukan. Jalankan "npx playwright install chromium" di server atau instal Google Chrome.'
    );
  }

  const context = await chromium.launchPersistentContext(profileDir, {
    executablePath,
    headless: isHeadlessShell,
    locale,
    timezoneId,
    viewport: null,
    ...(proxyOption ? { proxy: proxyOption } : {}),
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      ...(!isHeadlessShell && useHeadless ? ['--headless=new'] : []),
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-blink-features=AutomationControlled',
      `--lang=${locale}`,
      `--window-size=${winW},${winH}`,
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--enforce-webrtc-ip-permission-check',
    ],
  });

  await context
    .addInitScript(`(() => { try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); const s = ${seed}; const orig = CanvasRenderingContext2D.prototype.getImageData; CanvasRenderingContext2D.prototype.getImageData = function(x,y,w,h){ const d = orig.apply(this, arguments); if(w>8&&h>8&&d?.data?.length>=16){ const i=(s%7)*4; d.data[i]=d.data[i]^1; } return d; }; } catch {} })();`)
    .catch(() => {});

  context.on('close', () => {
    activeContexts.delete(accountId);
  });

  activeContexts.set(accountId, {
    accountId,
    context,
    busy: false,
    lastActiveAt: Date.now(),
    proxyUrl: proxyOption ? proxyUrl : null,
    proxyMode,
  });

  return context;
}

export async function closeAccountContext(accountId: string): Promise<void> {
  const entry = activeContexts.get(accountId);
  if (!entry) return;
  activeContexts.delete(accountId);
  try {
    await entry.context.close();
  } catch {
    // Already closed
  }
  if (supabaseAdmin) {
    await supabaseAdmin
      .from('social_accounts')
      .update({ novnc_active: false })
      .eq('id', accountId);
  }
}

export function isAccountContextBusy(accountId: string): boolean {
  return Boolean(activeContexts.get(accountId)?.busy);
}

export function isWorkerNetworkTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT|ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_CONNECTION_RESET|ERR_NAME_NOT_RESOLVED|TimeoutError|Timeout\s+\d+ms\s+exceeded/i.test(
    msg
  );
}

export async function navigateResilient(
  page: Page,
  targetUrl: string,
  timeoutMs = 60000
): Promise<void> {
  try {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (/Timeout\s+\d+ms\s+exceeded/i.test(msg)) {
      const currentUrl = page.url();
      const hasBody = await page
        .evaluate(() => Boolean(document.body && document.body.innerHTML.length > 100))
        .catch(() => false);
      if (currentUrl.includes('facebook.com') && hasBody) return;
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

export async function withAccountLock<T>(
  accountId: string,
  fn: (context: BrowserContext) => Promise<T>,
  opts?: { forceDirect?: boolean }
): Promise<T> {
  const context = await getOrLaunchAccountContext(accountId, opts);
  const entry = activeContexts.get(accountId);
  if (entry) {
    if (entry.busy) {
      throw new Error('Browser untuk akun ini sedang menjalankan tugas lain. Tunggu sebentar.');
    }
    entry.busy = true;
    entry.lastActiveAt = Date.now();
  }
  try {
    return await fn(context);
  } finally {
    const latest = activeContexts.get(accountId);
    if (latest) {
      latest.busy = false;
      latest.lastActiveAt = Date.now();
    }
  }
}

export async function withAccountNavigationRecovery<T>(
  accountId: string,
  targetUrlHint: string,
  fn: (context: BrowserContext) => Promise<T>
): Promise<T> {
  try {
    return await withAccountLock(accountId, fn);
  } catch (err) {
    const meta = activeContexts.get(accountId);
    const usedAutoProxy = Boolean(meta?.proxyUrl) && meta?.proxyMode !== 'manual';
    if (usedAutoProxy && isWorkerNetworkTimeoutError(err)) {
      await closeAccountContext(accountId);
      if (supabaseAdmin) {
        await supabaseAdmin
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
      }
      return await withAccountLock(accountId, fn, { forceDirect: true });
    }
    if (isWorkerNetworkTimeoutError(err)) {
      throw new Error(
        meta?.proxyUrl
          ? `Koneksi ke ${targetUrlHint} timeout melalui proxy. Ubah Mode Proxy ke "Direct (Tanpa Proxy)" atau ganti proxy di Anti-Blok & Proxy.`
          : `Koneksi ke ${targetUrlHint} timeout (net::ERR_TIMED_OUT). Pastikan server worker dapat mengakses www.facebook.com tanpa blokir jaringan/DNS.`
      );
    }
    throw err;
  }
}

export interface FacebookLoginCheck {
  loggedIn: boolean;
  checkpoint: boolean;
  captchaDetected: boolean;
  sessionStatus: 'active' | 'logged_out' | 'checkpoint';
  url: string;
}

export async function inspectFacebookSession(
  context: BrowserContext,
  page: Page
): Promise<FacebookLoginCheck> {
  const url = page.url();
  const cookies = await context.cookies('https://www.facebook.com');
  const hasCUser = cookies.some((c) => c.name === 'c_user' && Boolean(c.value));

  const lowerUrl = url.toLowerCase();
  const isLoginUrl =
    lowerUrl.includes('/login') ||
    lowerUrl.includes('login.php') ||
    lowerUrl.includes('/r.php');
  const isCheckpointUrl =
    lowerUrl.includes('/checkpoint') ||
    lowerUrl.includes('/two_step_verification') ||
    lowerUrl.includes('/recover');

  const domSignals = await page
    .evaluate(() => {
      const bodyText = (document.body?.innerText || '').toLowerCase();
      const hasLoginForm = Boolean(
        document.querySelector('input[name="email"], input[name="pass"], #loginbutton')
      );
      const hasCaptcha = Boolean(
        document.querySelector(
          'iframe[src*="captcha"], iframe[src*="recaptcha"], iframe[src*="arkose"], [data-testid*="captcha"]'
        )
      );
      const hasCheckpointText =
        bodyText.includes('security check') ||
        bodyText.includes('pemeriksaan keamanan') ||
        bodyText.includes('confirm your identity') ||
        bodyText.includes('konfirmasi identitas') ||
        bodyText.includes('account locked') ||
        bodyText.includes('akun dikunci') ||
        bodyText.includes('two-factor') ||
        bodyText.includes('autentikasi dua faktor');

      return { hasLoginForm, hasCaptcha, hasCheckpointText };
    })
    .catch(() => ({ hasLoginForm: false, hasCaptcha: false, hasCheckpointText: false }));

  const checkpoint = isCheckpointUrl || domSignals.hasCheckpointText;
  const captchaDetected = domSignals.hasCaptcha;
  const loggedIn =
    hasCUser && !isLoginUrl && !domSignals.hasLoginForm && !checkpoint && !captchaDetected;

  const sessionStatus: FacebookLoginCheck['sessionStatus'] = checkpoint
    ? 'checkpoint'
    : loggedIn
    ? 'active'
    : 'logged_out';

  return {
    loggedIn,
    checkpoint,
    captchaDetected,
    sessionStatus,
    url,
  };
}

export async function openFacebookLoginBrowser(accountId: string): Promise<FacebookLoginCheck> {
  const context = await getOrLaunchAccountContext(accountId);
  const pages = context.pages();
  const page = pages[0] || (await context.newPage());
  await page.bringToFront();

  const currentUrl = page.url();
  if (!currentUrl.includes('facebook.com')) {
    await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(1500);
  }

  const status = await inspectFacebookSession(context, page);
  if (supabaseAdmin) {
    await supabaseAdmin
      .from('social_accounts')
      .update({
        session_status: status.sessionStatus,
        novnc_active: true,
        last_checked_at: new Date().toISOString(),
        ...(status.loggedIn ? { last_manually_verified_at: new Date().toISOString() } : {}),
      })
      .eq('id', accountId);
  }
  return status;
}

export async function verifyFacebookAccountStatus(accountId: string): Promise<FacebookLoginCheck> {
  const context = await getOrLaunchAccountContext(accountId);
  const page = context.pages()[0] || (await context.newPage());
  await page.goto('https://www.facebook.com/marketplace/', {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  });
  await page.waitForTimeout(1500);

  const status = await inspectFacebookSession(context, page);
  if (supabaseAdmin) {
    await supabaseAdmin
      .from('social_accounts')
      .update({
        session_status: status.sessionStatus,
        last_checked_at: new Date().toISOString(),
        ...(status.loggedIn ? { last_manually_verified_at: new Date().toISOString() } : {}),
      })
      .eq('id', accountId);
  }
  return status;
}

export async function uploadScreenshotProof(
  ownerId: string,
  namePrefix: string,
  page: Page
): Promise<string | null> {
  if (!supabaseAdmin) return null;
  try {
    const buffer = await page.screenshot({ fullPage: false, type: 'jpeg', quality: 82 });
    const filePath = `${ownerId}/${namePrefix}-${Date.now()}.jpg`;
    const { error } = await supabaseAdmin.storage
      .from('listing-proofs')
      .upload(filePath, buffer, { contentType: 'image/jpeg', upsert: true });
    if (error) return null;
    const { data } = supabaseAdmin.storage.from('listing-proofs').getPublicUrl(filePath);
    return data.publicUrl;
  } catch {
    return null;
  }
}

export function getActiveAccountIds(): string[] {
  return Array.from(activeContexts.keys());
}
