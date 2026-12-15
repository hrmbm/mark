import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

function fileExistsExecutable(p: string | undefined | null): string | undefined {
  if (!p) return undefined;
  try {
    return fs.existsSync(p) ? p : undefined;
  } catch {
    return undefined;
  }
}

export function resolveChromiumExecutable(): {
  executablePath?: string;
  isHeadlessShell: boolean;
} {
  // 1. Explicit environment override
  const envExe =
    fileExistsExecutable(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()) ||
    fileExistsExecutable(process.env.CHROME_EXECUTABLE_PATH?.trim());
  if (envExe) {
    return {
      executablePath: envExe,
      isHeadlessShell: path.basename(envExe).includes('headless-shell'),
    };
  }

  // 2. Patchright / Playwright default expected executable
  try {
    const prExe = fileExistsExecutable(patchrightChromium.executablePath());
    if (prExe) return { executablePath: prExe, isHeadlessShell: false };
  } catch {
    // Ignore
  }
  try {
    const pwExe = fileExistsExecutable(playwrightChromium.executablePath());
    if (pwExe) return { executablePath: pwExe, isHeadlessShell: false };
  } catch {
    // Ignore
  }

  // 3. System Chrome / Chromium binaries
  const systemCandidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const candidate of systemCandidates) {
    const found = fileExistsExecutable(candidate);
    if (found) return { executablePath: found, isHeadlessShell: false };
  }

  // 4. Scan Playwright cache directories for any installed chromium or chromium_headless_shell
  const cacheRoots = Array.from(
    new Set(
      [
        process.env.PLAYWRIGHT_BROWSERS_PATH?.trim(),
        '/ms-playwright',
        path.join(os.homedir(), '.cache', 'ms-playwright'),
        path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright'),
      ].filter((v): v is string => Boolean(v))
    )
  );

  // Prefer full Chromium over headless-shell if both exist in cache
  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue;
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(root).sort().reverse();
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith('chromium-')) continue;
      const fullCandidates = [
        path.join(root, entry, 'chrome-linux64', 'chrome'),
        path.join(root, entry, 'chrome-linux', 'chrome'),
        path.join(root, entry, 'chrome-win64', 'chrome.exe'),
        path.join(root, entry, 'chrome-win', 'chrome.exe'),
        path.join(
          root,
          entry,
          'chrome-mac',
          'Google Chrome for Testing.app',
          'Contents',
          'MacOS',
          'Google Chrome for Testing'
        ),
        path.join(
          root,
          entry,
          'chrome-mac-arm64',
          'Google Chrome for Testing.app',
          'Contents',
          'MacOS',
          'Google Chrome for Testing'
        ),
      ];
      for (const candidate of fullCandidates) {
        const found = fileExistsExecutable(candidate);
        if (found) return { executablePath: found, isHeadlessShell: false };
      }
    }
  }

  // Fall back to Playwright chrome-headless-shell if full Chrome isn't installed (e.g. cloud containers)
  for (const root of cacheRoots) {
    const symlinkCandidates = [
      path.join(root, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      path.join(root, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
    ];
    for (const candidate of symlinkCandidates) {
      const found = fileExistsExecutable(candidate);
      if (found) return { executablePath: found, isHeadlessShell: true };
    }
    if (!fs.existsSync(root)) continue;
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(root).sort().reverse();
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith('chromium_headless_shell-')) continue;
      const shellCandidates = [
        path.join(root, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        path.join(root, entry, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
        path.join(root, entry, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
        path.join(root, entry, 'chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
      ];
      for (const candidate of shellCandidates) {
        const found = fileExistsExecutable(candidate);
        if (found) return { executablePath: found, isHeadlessShell: true };
      }
    }
  }

  return { executablePath: undefined, isHeadlessShell: false };
}

export function getAntiDetectEngineStatus() {
  const cloakKey = getRuntimeCloakBrowserKey();
  const cloakBinaryOverride = (process.env.CLOAKBROWSER_BINARY_PATH || '').trim();
  const { executablePath } = resolveChromiumExecutable();
  const chromeMajor = detectChromeMajorFromBinary(executablePath);
  return {
    cloakBrowserConfigured: Boolean(cloakKey || cloakBinaryOverride),
    patchrightReady: Boolean(executablePath && fs.existsSync(executablePath)),
    cloakHumanActive: true,
    chromeMajor,
    defaultEngine: cloakKey || cloakBinaryOverride ? 'cloakbrowser' : 'patchright-cloakhuman',
  };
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

  // Tier 2: Patchright (CDP Runtime.enable leak patched) + resolved Chrome/Chromium/Headless Shell + CloakHuman
  const { executablePath, isHeadlessShell } = resolveChromiumExecutable();
  if (!executablePath) {
    throw new Error(
      'Browser Chromium/Chrome tidak ditemukan. Jalankan "npx playwright install chromium" di terminal atau instal Google Chrome di perangkat Anda.'
    );
  }

  const chromeMajor = detectChromeMajorFromBinary(executablePath);
  const nativeUa = buildNativeUserAgent(chromeMajor);

  const commonArgs = [
    ...(!isHeadlessShell && !hasDisplay ? ['--headless=new'] : []),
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
    headless: isHeadlessShell,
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

