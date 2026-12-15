export type WorkerMode = 'local' | 'vps';

export interface WorkerConfigState {
  mode: WorkerMode;
  url: string;
  token: string;
}

export interface WorkerOpenLoginResponse {
  viewerUrl: string;
  ticket: string;
  loggedIn: boolean;
  checkpoint: boolean;
  captchaDetected: boolean;
  sessionStatus: 'active' | 'logged_out' | 'checkpoint';
  url: string;
}

export interface WorkerCheckLoginResponse {
  loggedIn: boolean;
  checkpoint: boolean;
  captchaDetected: boolean;
  sessionStatus: 'active' | 'logged_out' | 'checkpoint';
  url: string;
}

export interface WorkerHealthResponse {
  status: string;
  mode?: string;
  supabaseReady: boolean;
  novncDirReady: boolean;
  activeBrowsers: number;
  timestamp: string;
}

export const INTEGRATED_WORKER_BASE = '/api/worker';
export const DEFAULT_LOCAL_WORKER_URL = 'http://127.0.0.1:3000/api/worker';

export function isGitHubPagesOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.endsWith('.github.io');
}

export function normalizeWorkerUrlInput(raw: string, mode: WorkerMode): string {
  const trimmed = raw.trim().replace(/\/$/, '');
  if (!trimmed) {
    if (mode === 'local') {
      return isGitHubPagesOrigin() ? DEFAULT_LOCAL_WORKER_URL : INTEGRATED_WORKER_BASE;
    }
    return '';
  }
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    if (
      mode === 'local' &&
      (parsed.pathname === '' || parsed.pathname === '/') &&
      (parsed.port === '3000' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      parsed.port !== '8080'
    ) {
      return `${parsed.origin}${INTEGRATED_WORKER_BASE}`;
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return trimmed;
  }
}

export function getWorkerConfig(): WorkerConfigState {
  const fromEnv = ((import.meta.env.VITE_WORKER_URL as string | undefined) || '').trim().replace(/\/$/, '');
  const validEnv = fromEnv && !fromEnv.includes('YOUR_') ? fromEnv : '';

  if (typeof window === 'undefined') {
    return {
      mode: validEnv ? 'vps' : 'local',
      url: validEnv || INTEGRATED_WORKER_BASE,
      token: '',
    };
  }

  const storedMode = localStorage.getItem('omni_worker_mode');
  const storedUrl = (localStorage.getItem('omni_worker_url') || '').trim().replace(/\/$/, '');
  const storedToken = (localStorage.getItem('omni_worker_token') || '').trim();

  let mode: WorkerMode = storedMode === 'vps' || storedMode === 'local' ? storedMode : validEnv ? 'vps' : 'local';

  if (mode === 'local') {
    const localCandidate = storedUrl && !storedUrl.includes('YOUR_') ? storedUrl : '';
    const url = localCandidate
      ? normalizeWorkerUrlInput(localCandidate, 'local')
      : isGitHubPagesOrigin()
      ? DEFAULT_LOCAL_WORKER_URL
      : INTEGRATED_WORKER_BASE;
    return { mode: 'local', url, token: '' };
  }

  const vpsUrl = storedUrl || validEnv;
  return {
    mode: 'vps',
    url: vpsUrl && !vpsUrl.includes('YOUR_') ? vpsUrl : '',
    token: storedToken,
  };
}

export function saveWorkerConfig(next: WorkerConfigState): WorkerConfigState {
  const normalizedUrl = normalizeWorkerUrlInput(next.url, next.mode);
  const cleanToken = next.mode === 'local' ? '' : next.token.trim();

  if (typeof window !== 'undefined') {
    localStorage.setItem('omni_worker_mode', next.mode);
    if (normalizedUrl) {
      localStorage.setItem('omni_worker_url', normalizedUrl);
    } else {
      localStorage.removeItem('omni_worker_url');
    }
    if (cleanToken) {
      localStorage.setItem('omni_worker_token', cleanToken);
    } else {
      localStorage.removeItem('omni_worker_token');
    }
  }

  return {
    mode: next.mode,
    url: normalizedUrl,
    token: cleanToken,
  };
}

export function getConfiguredWorkerUrl(): string {
  return getWorkerConfig().url;
}

export function getConfiguredWorkerToken(): string {
  return getWorkerConfig().token;
}

export function resolveViewerUrl(workerUrl: string, rawViewerUrl: string): string {
  if (!rawViewerUrl) return rawViewerUrl;
  if (/^https?:\/\//i.test(rawViewerUrl)) return rawViewerUrl;
  const base = (workerUrl || INTEGRATED_WORKER_BASE).trim();
  if (/^https?:\/\//i.test(base)) {
    try {
      const origin = new URL(base).origin;
      return `${origin}${rawViewerUrl.startsWith('/') ? '' : '/'}${rawViewerUrl}`;
    } catch {
      return rawViewerUrl;
    }
  }
  return rawViewerUrl;
}

function resolveEndpoint(workerUrl: string, apiPath: string): string {
  const base = (workerUrl || INTEGRATED_WORKER_BASE).trim().replace(/\/$/, '');
  if (!base) {
    throw new Error('URL VPS Worker belum diisi. Silakan pilih mode Local (Tanpa Secret) atau isi URL VPS.');
  }
  if (base === INTEGRATED_WORKER_BASE || base.endsWith('/api/worker') || base.startsWith('/')) {
    return `${base}${apiPath.replace(/^\/api/, '')}`;
  }
  return `${base}${apiPath}`;
}

function buildHeaders(accessToken: string, workerToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
  };
  const wt = workerToken ?? getConfiguredWorkerToken();
  if (wt) headers['X-Worker-Token'] = wt;
  return headers;
}

async function workerFetch<T>(
  workerUrl: string,
  apiPath: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const endpoint = resolveEndpoint(workerUrl, apiPath);
  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      ...init,
      headers: {
        ...buildHeaders(accessToken),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    const cfg = getWorkerConfig();
    if (cfg.mode === 'local') {
      throw new Error(
        `Worker lokal (${endpoint}) belum aktif. Jalankan "npm run dev" di komputer Anda terlebih dahulu (tanpa secret).`
      );
    }
    throw new Error(`Gagal terhubung ke VPS Worker (${endpoint}). Pastikan URL aktif & HTTPS valid.`);
  }
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(json.error || `Server browser merespons HTTP ${resp.status}`);
  }
  return json as T;
}

export async function checkWorkerHealth(workerUrl: string): Promise<WorkerHealthResponse | null> {
  try {
    const resp = await fetch(resolveEndpoint(workerUrl, '/api/health'), { method: 'GET' });
    if (!resp.ok) return null;
    return (await resp.json()) as WorkerHealthResponse;
  } catch {
    return null;
  }
}

export async function openRemoteLoginBrowser(
  workerUrl: string,
  accessToken: string,
  accountId: string
): Promise<WorkerOpenLoginResponse> {
  const res = await workerFetch<WorkerOpenLoginResponse>(
    workerUrl,
    `/api/accounts/${accountId}/open-login`,
    accessToken,
    { method: 'POST' }
  );
  return {
    ...res,
    viewerUrl: resolveViewerUrl(workerUrl, res.viewerUrl),
  };
}

export async function checkRemoteLoginStatus(
  workerUrl: string,
  accessToken: string,
  accountId: string
): Promise<WorkerCheckLoginResponse> {
  return workerFetch<WorkerCheckLoginResponse>(
    workerUrl,
    `/api/accounts/${accountId}/check-login`,
    accessToken,
    { method: 'POST' }
  );
}

export interface WorkerImportCookiesResponse extends WorkerCheckLoginResponse {
  cookieCount: number;
  persistentSaved: boolean;
}

export async function importFacebookCookies(
  workerUrl: string,
  accessToken: string,
  accountId: string,
  cookies: string
): Promise<WorkerImportCookiesResponse> {
  return workerFetch<WorkerImportCookiesResponse>(
    workerUrl,
    `/api/accounts/${accountId}/import-cookies`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ cookies }),
    }
  );
}

export async function clearFacebookCookies(
  workerUrl: string,
  accessToken: string,
  accountId: string
): Promise<void> {
  await workerFetch(workerUrl, `/api/accounts/${accountId}/clear-cookies`, accessToken, {
    method: 'POST',
  });
}

export async function closeRemoteBrowser(
  workerUrl: string,
  accessToken: string,
  accountId: string
): Promise<void> {
  await workerFetch(workerUrl, `/api/accounts/${accountId}/close-browser`, accessToken, {
    method: 'POST',
  });
}

export async function triggerWorkerPublish(
  workerUrl: string,
  accessToken: string,
  jobId: string
): Promise<{ accepted: boolean; scheduled?: boolean; scheduledFor?: string }> {
  return workerFetch(workerUrl, `/api/publish`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ jobId }),
  });
}

export async function triggerWorkerPublishDue(
  workerUrl: string,
  accessToken: string
): Promise<{ triggered: number }> {
  return workerFetch(workerUrl, `/api/publish-due`, accessToken, {
    method: 'POST',
  });
}

export async function triggerWorkerInboxSync(
  workerUrl: string,
  accessToken: string,
  accountId: string
): Promise<{ syncedThreads: number; newMessages: number; error?: string }> {
  return workerFetch(workerUrl, `/api/inbox/sync`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ accountId }),
  });
}

export async function triggerWorkerSendOutbound(
  workerUrl: string,
  accessToken: string
): Promise<void> {
  await workerFetch(workerUrl, `/api/inbox/send`, accessToken, {
    method: 'POST',
  });
}

export interface AntiDetectEngineStatus {
  cloakBrowserConfigured: boolean;
  patchrightReady: boolean;
  cloakHumanActive: boolean;
  chromeMajor: number;
  defaultEngine: 'cloakbrowser' | 'patchright-cloakhuman';
}

export interface DiscoveredProxyItem {
  proxyUrl: string;
  protocol: 'http' | 'https' | 'socks4' | 'socks5';
  exitIp: string;
  country: string;
  city: string;
  isp: string;
  isResidential: boolean;
  fbReachable: boolean;
  timezone: string;
  locale: string;
  latencyMs: number;
  score: number;
}

export interface ProxyTestResponse {
  ok: boolean;
  fbReachable: boolean;
  exitIp: string | null;
  country: string | null;
  city: string | null;
  isp: string | null;
  isResidential: boolean;
  timezone: string;
  locale: string;
  latencyMs: number;
  error?: string;
}

export async function getAntiDetectStatus(
  workerUrl: string,
  accessToken: string
): Promise<AntiDetectEngineStatus> {
  return workerFetch<AntiDetectEngineStatus>(workerUrl, '/api/anti-detect/status', accessToken, {
    method: 'GET',
  });
}

export async function saveCloakBrowserKey(
  workerUrl: string,
  accessToken: string,
  licenseKey: string
): Promise<AntiDetectEngineStatus & { saved: boolean }> {
  return workerFetch(workerUrl, '/api/anti-detect/cloakbrowser-key', accessToken, {
    method: 'POST',
    body: JSON.stringify({ licenseKey }),
  });
}

export async function discoverFreeProxies(
  workerUrl: string,
  accessToken: string,
  countries: string[] = ['ID', 'SG', 'MY']
): Promise<{ proxies: DiscoveredProxyItem[] }> {
  return workerFetch(workerUrl, '/api/proxies/discover', accessToken, {
    method: 'POST',
    body: JSON.stringify({ countries }),
  });
}

export async function testCustomProxy(
  workerUrl: string,
  accessToken: string,
  proxyUrl: string
): Promise<ProxyTestResponse> {
  return workerFetch(workerUrl, '/api/proxies/test', accessToken, {
    method: 'POST',
    body: JSON.stringify({ proxyUrl }),
  });
}

export async function saveAccountAntiDetect(
  workerUrl: string,
  accessToken: string,
  accountId: string,
  payload: {
    proxyMode?: 'auto' | 'manual' | 'direct';
    proxyUrl?: string;
    proxyCountry?: string;
    browserEngine?: 'auto' | 'cloakbrowser' | 'patchright';
    safeMode?: boolean;
    dailyPublishLimit?: number;
    resetCooldown?: boolean;
    regenerateSeed?: boolean;
  }
): Promise<{ saved: boolean; account: Record<string, unknown> | null }> {
  return workerFetch(workerUrl, `/api/accounts/${accountId}/anti-detect`, accessToken, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
