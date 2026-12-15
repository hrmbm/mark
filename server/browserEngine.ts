import fs from 'node:fs';
import { chromium as patchrightChromium } from 'patchright';
import { chromium as playwrightChromium, type BrowserContext } from 'playwright';
import { patchContext as patchCloakHumanContext, resolveConfig as resolveCloakHumanConfig } from 'cloakbrowser/human';
import {
  buildDeterministicStealthScript,
  buildNativeUserAgent,
  detectChromeMajorFromBinary,
} from './humanize.js';
import { parsePlaywrightProxy } from './proxyManager.js';

export type PreferredEngine = 'auto' | 'cloakbrowser' | 'patchright';

export interface StealthLaunchRequest {
  accountId: string;
  userDataDir: string;
  preferredEngine?: PreferredEngine;
  proxyUrl?: string | null;
  locale?: string;
  timezone?: string;
  fingerprintSeed?: number | null;
  viewportWidth?: number | null;
  viewportHeight?: number | null;
}

export interface StealthLaunchResult {
  context: BrowserContext;
  engineUsed: 'cloakbrowser' | 'patchright-cloakhuman' | 'playwright-hardened';
  chromeMajor: number;
}

let runtimeCloakBrowserKey = (process.env.CLOAKBROWSER_LICENSE_KEY || '').trim();

export function setRuntimeCloakBrowserKey(key: string): void {
  runtimeCloakBrowserKey = key.trim();
}

export function getRuntimeCloakBrowserKey(): string {
  return runtimeCloakBrowserKey || (process.env.CLOAKBROWSER_LICENSE_KEY || '').trim();
}

export function getAntiDetectEngineStatus() {
  const cloakKey = getRuntimeCloakBrowserKey();
  const cloakBinaryOverride = (process.env.CLOAKBROWSER_BINARY_PATH || '').trim();
  const pwExe = safePlaywrightExe();
  const chromeMajor = detectChromeMajorFromBinary(pwExe);
  return {
    cloakBrowserConfigured: Boolean(cloakKey || cloakBinaryOverride),
    patchrightReady: Boolean(pwExe && fs.existsSync(pwExe)),
    cloakHumanActive: true,
    chromeMajor,
    defaultEngine: cloakKey || cloakBinaryOverride ? 'cloakbrowser' : 'patchright-cloakhuman',
  };
}

function safePlaywrightExe(): string | undefined {
  try {
    const exe = playwrightChromium.executablePath();
    return exe && fs.existsSync(exe) ? exe : undefined;
  } catch {
    return undefined;
  }
}

export function extractViewportFromCookies(
  cookies: Array<{ name: string; value: string }>
): { width: number; height: number } | null {
  const wd = cookies.find((c) => c.name === 'wd')?.value;
  if (!wd) return null;
  const m = wd.match(/^(\d{3,4})x(\d{3,4})$/);
  if (!m) return null;
  const width = Math.max(960, Math.min(1920, Number(m[1])));
  const height = Math.max(640, Math.min(1200, Number(m[2])));
  return { width, height };
}

export async function launchStealthPersistentContext(
  req: StealthLaunchRequest
): Promise<StealthLaunchResult> {
  const hasDisplay = Boolean(process.env.DISPLAY);
  const locale = (req.locale || 'id-ID').trim() || 'id-ID';
  const timezone = (req.timezone || 'Asia/Jakarta').trim() || 'Asia/Jakarta';
  const seed = req.fingerprintSeed && req.fingerprintSeed > 0 ? req.fingerprintSeed : 51829;
  const winW = Math.max(1024, Math.min(1920, req.viewportWidth || 1280));
  const winH = Math.max(680, Math.min(1200, req.viewportHeight || 820));
  const proxyOption = parsePlaywrightProxy(req.proxyUrl);
  const cloakKey = getRuntimeCloakBrowserKey();
  const cloakBinaryOverride = (process.env.CLOAKBROWSER_BINARY_PATH || '').trim();
  const preferCloak =
    req.preferredEngine === 'cloakbrowser' ||
    (req.preferredEngine !== 'patchright' && Boolean(cloakKey || cloakBinaryOverride));

  // Tier 1: CloakBrowser C++-patched stealth Chromium (when license key or binary path is configured)
  if (preferCloak && (cloakKey || cloakBinaryOverride)) {
    try {
      const cloak = await import('cloakbrowser');
      const cloakCtx = await cloak.launchPersistentContext({
        userDataDir: req.userDataDir,
        licenseKey: cloakKey || undefined,
        headless: !hasDisplay,
        humanize: true,
        locale,
        timezone,
        ...(req.proxyUrl ? { proxy: req.proxyUrl } : {}),
        args: [
          '--no-sandbox',
          '--disable-dev-shm-usage',
          `--fingerprint=${seed}`,
          `--window-size=${winW},${winH}`,
          '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
          '--enforce-webrtc-ip-permission-check',
          '--mute-audio',
        ],
      });
      return {
        context: cloakCtx as unknown as BrowserContext,
        engineUsed: 'cloakbrowser',
        chromeMajor: 158,
      };
    } catch (err) {
      console.warn('[BrowserEngine] CloakBrowser launch fallback to Patchright:', err instanceof Error ? err.message : err);
    }
  }

  // Tier 2: Patchright (CDP Runtime.enable leak patched) + full Chrome (--headless=new) + CloakBrowser/Human Bezier layer
  const executablePath = safePlaywrightExe();
  const chromeMajor = detectChromeMajorFromBinary(executablePath);
  const nativeUa = buildNativeUserAgent(chromeMajor);

  const commonArgs = [
    ...(hasDisplay ? [] : ['--headless=new']),
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-blink-features=AutomationControlled',
    `--user-agent=${nativeUa}`,
    `--lang=${locale}`,
    `--window-size=${winW},${winH}`,
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--enable-unsafe-swiftshader',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--enforce-webrtc-ip-permission-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--mute-audio',
  ];

  const launchOpts = {
    executablePath,
    headless: false,
    viewport: null,
    locale,
    timezoneId: timezone,
    ...(proxyOption ? { proxy: proxyOption } : {}),
    ignoreDefaultArgs: ['--enable-automation'],
    args: commonArgs,
  };

  let context: BrowserContext;
  let engineUsed: StealthLaunchResult['engineUsed'] = 'patchright-cloakhuman';

  try {
    context = (await patchrightChromium.launchPersistentContext(
      req.userDataDir,
      launchOpts as Parameters<typeof patchrightChromium.launchPersistentContext>[1]
    )) as unknown as BrowserContext;
  } catch (err) {
    console.warn('[BrowserEngine] Patchright launch failed, using hardened Playwright:', err instanceof Error ? err.message : err);
    context = await playwrightChromium.launchPersistentContext(req.userDataDir, launchOpts);
    engineUsed = 'playwright-hardened';
  }

  // Apply CloakBrowser behavioral humanization layer (Bezier curves, hit-target, isolated CDP world)
  try {
    patchCloakHumanContext(
      context as unknown as Parameters<typeof patchCloakHumanContext>[0],
      resolveCloakHumanConfig('default')
    );
  } catch {
    // Keep going even if context wrapper encounters non-standard page
  }

  await context
    .addInitScript(buildDeterministicStealthScript({ seed, locale }))
    .catch(() => {});

  return {
    context,
    engineUsed,
    chromeMajor,
  };
}
