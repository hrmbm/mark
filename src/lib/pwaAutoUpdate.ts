import { registerSW } from 'virtual:pwa-register';

declare const __APP_BUILD_ID__: string;

const SW_POLL_MS = 60 * 1000;
const VERSION_POLL_MS = 90 * 1000;
const RELOAD_GUARD_KEY = 'omni_last_auto_reload_build';

function triggerSafeReload(nextBuildId?: string) {
  try {
    const marker = nextBuildId || String(Math.floor(Date.now() / 15000));
    const prev = sessionStorage.getItem(RELOAD_GUARD_KEY);
    if (prev === marker) return;
    sessionStorage.setItem(RELOAD_GUARD_KEY, marker);
  } catch {
    // Ignore storage restriction
  }
  window.location.reload();
}

async function checkLatestBuildVersion() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  try {
    const base = import.meta.env.BASE_URL || '/';
    const url = `${base.endsWith('/') ? base : `${base}/`}version.json?t=${Date.now()}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return;
    const data = (await res.json()) as { buildId?: string };
    const currentId = typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__ : '';
    if (data.buildId && currentId && data.buildId !== currentId) {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
        await reg?.update().catch(() => {});
      }
      triggerSafeReload(data.buildId);
    }
  } catch {
    // Ignore offline or transient errors
  }
}

export function setupAutoUpdate() {
  if (typeof window === 'undefined') return;
  try {
    if ('serviceWorker' in navigator) {
      let hadController = Boolean(navigator.serviceWorker.controller);
      let reloading = false;

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) {
          hadController = true;
          return;
        }
        if (reloading) return;
        reloading = true;
        triggerSafeReload();
      });

      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          updateSW(true);
        },
        onRegisteredSW(_swUrl, registration) {
          if (!registration) return;
          const checkUpdate = () => {
            if (!navigator.onLine) return;
            registration.update().catch(() => {});
          };
          checkUpdate();
          window.setInterval(checkUpdate, SW_POLL_MS);
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              checkUpdate();
            }
          });
          window.addEventListener('online', checkUpdate);
        },
      });
    }

    window.setInterval(() => {
      void checkLatestBuildVersion();
    }, VERSION_POLL_MS);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void checkLatestBuildVersion();
      }
    });
  } catch {
    // Ignore restricted ServiceWorker contexts
  }
}
