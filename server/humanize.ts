import { execFileSync } from 'node:child_process';
import type { Locator, Page } from 'playwright';

export function randomBetween(min: number, max: number): number {
  if (max <= min) return min;
  return min + Math.random() * (max - min);
}

/**
 * Triangular-like distribution clustered naturally around the midpoint
 * instead of flat uniform bot timings.
 */
export function humanBetween(min: number, max: number): number {
  if (max <= min) return min;
  const r = (Math.random() + Math.random()) / 2;
  return Math.round(min + r * (max - min));
}

/**
 * Pure Node.js sleep (sends ZERO CDP commands — avoids reCAPTCHA/Meta CDP detection).
 */
export async function humanSleep(minMs: number, maxMs: number): Promise<void> {
  const delay = humanBetween(minMs, maxMs);
  await new Promise((resolve) => setTimeout(resolve, delay));
}

export async function humanPause(_page: Page, minMs: number, maxMs: number): Promise<void> {
  await humanSleep(minMs, maxMs);
}

export async function humanScroll(
  page: Page,
  totalDeltaY = humanBetween(180, 480)
): Promise<void> {
  const steps = humanBetween(3, 6);
  const perStep = totalDeltaY / steps;
  for (let i = 0; i < steps; i++) {
    const stepDelta = perStep * randomBetween(0.75, 1.25);
    await page.mouse.wheel(0, stepDelta).catch(() => {});
    await humanSleep(65, 185);
  }
}

export async function humanClickLocator(page: Page, locator: Locator): Promise<boolean> {
  try {
    await locator.scrollIntoViewIfNeeded({ timeout: 4000 }).catch(() => {});
    await humanSleep(120, 320);

    const box = await locator.boundingBox({ timeout: 4000 }).catch(() => null);
    if (!box || box.width < 2 || box.height < 2) {
      await locator.click({ timeout: 4000 });
      return true;
    }

    const targetX = box.x + box.width * randomBetween(0.28, 0.72);
    const targetY = box.y + box.height * randomBetween(0.3, 0.7);
    const steps = humanBetween(8, 18);

    await page.mouse.move(targetX, targetY, { steps });
    await humanSleep(50, 140);
    await page.mouse.down({ button: 'left' });
    await humanSleep(45, 115);
    await page.mouse.up({ button: 'left' });
    return true;
  } catch {
    return false;
  }
}

export async function humanTypeLocator(
  page: Page,
  locator: Locator,
  value: string,
  options: { clearFirst?: boolean } = {}
): Promise<boolean> {
  try {
    const clicked = await humanClickLocator(page, locator);
    if (!clicked) return false;
    await humanSleep(140, 340);

    if (options.clearFirst !== false) {
      await page.keyboard.press('ControlOrMeta+a').catch(() => {});
      await humanSleep(60, 140);
      await page.keyboard.press('Backspace').catch(() => {});
      await humanSleep(90, 220);
    }

    const text = value || '';
    if (!text) return true;

    if (text.length <= 120) {
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        await page.keyboard.type(ch, { delay: 0 });
        if (ch === ' ' || ch === ',' || ch === '.') {
          await humanSleep(85, 220);
        } else {
          await humanSleep(38, 135);
        }
      }
      return true;
    }

    const chunks = text.match(/[\s\S]{1,42}/g) || [text];
    for (const chunk of chunks) {
      if (chunk.length <= 18) {
        for (const ch of chunk) {
          await page.keyboard.type(ch, { delay: 0 });
          await humanSleep(28, 95);
        }
      } else {
        await page.keyboard.insertText(chunk);
      }
      await humanSleep(130, 360);
    }
    return true;
  } catch {
    return false;
  }
}

export function detectChromeMajorFromBinary(executablePath: string | undefined): number {
  if (!executablePath) return 134;
  try {
    const out = execFileSync(executablePath, ['--version'], {
      timeout: 3000,
      encoding: 'utf8',
    });
    const m = out.match(/(\d+)\.\d+\.\d+\.\d+/);
    if (m?.[1]) return Number(m[1]);
  } catch {
    // Fallback
  }
  return 134;
}

/**
 * Matches the actual OS platform + Chrome major version natively so
 * User-Agent, Sec-CH-UA, navigator.platform, and navigator.userAgentData
 * never contradict each other.
 */
export function buildNativeUserAgent(chromeMajor: number): string {
  if (process.platform === 'win32') {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
  }
  if (process.platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
  }
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
}

export function buildDeterministicStealthScript(options: {
  seed: number;
  locale: string;
}): string {
  const seed = Math.abs(Math.trunc(options.seed || 424242));
  const hardwareConcurrency = [4, 8, 8, 12][seed % 4];
  const deviceMemory = [4, 8, 8, 16][(seed >> 2) % 4];
  const baseLang = (options.locale || 'id-ID').split('-')[0] || 'id';
  const langs = Array.from(new Set([options.locale || 'id-ID', baseLang, 'en-US', 'en']));

  return `
    (() => {
      try {
        const SEED = ${seed};
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        Object.defineProperty(navigator, 'languages', { get: () => ${JSON.stringify(langs)} });
        Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => ${hardwareConcurrency} });
        Object.defineProperty(navigator, 'deviceMemory', { get: () => ${deviceMemory} });

        if (!window.chrome) {
          window.chrome = {};
        }
        if (!window.chrome.runtime) {
          window.chrome.runtime = {};
        }

        // Deterministic subtle Canvas noise tied to account seed (same account = identical fingerprint)
        const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
        CanvasRenderingContext2D.prototype.getImageData = function(x, y, w, h) {
          const data = origGetImageData.apply(this, arguments);
          if (w > 8 && h > 8 && data && data.data && data.data.length >= 16) {
            const idx = ((SEED % 7) * 4);
            if (idx < data.data.length) {
              data.data[idx] = data.data[idx] ^ 1;
            }
          }
          return data;
        };

        // Ensure WebGL never reports headless SwiftShader or blank renderer
        const patchWebGL = (proto) => {
          if (!proto || !proto.getParameter) return;
          const orig = proto.getParameter;
          proto.getParameter = function(param) {
            if (param === 37445) return 'Google Inc. (Intel)';
            if (param === 37446) return 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 630 (CFL GT2), OpenGL 4.6)';
            return orig.apply(this, arguments);
          };
        };
        if (typeof WebGLRenderingContext !== 'undefined') patchWebGL(WebGLRenderingContext.prototype);
        if (typeof WebGL2RenderingContext !== 'undefined') patchWebGL(WebGL2RenderingContext.prototype);
      } catch {}
    })();
  `;
}

export const STEALTH_INIT_SCRIPT = buildDeterministicStealthScript({
  seed: 424242,
  locale: 'id-ID',
});
export const DEFAULT_DESKTOP_USER_AGENT = buildNativeUserAgent(134);
