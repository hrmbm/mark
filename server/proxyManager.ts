import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

export interface DiscoveredProxy {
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

export interface ProxyTestResult {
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

export interface PlaywrightProxyOption {
  server: string;
  username?: string;
  password?: string;
}

const COUNTRY_DEFAULTS: Record<string, { locale: string; timezone: string }> = {
  ID: { locale: 'id-ID', timezone: 'Asia/Jakarta' },
  SG: { locale: 'en-SG', timezone: 'Asia/Singapore' },
  MY: { locale: 'ms-MY', timezone: 'Asia/Kuala_Lumpur' },
  TH: { locale: 'th-TH', timezone: 'Asia/Bangkok' },
  VN: { locale: 'vi-VN', timezone: 'Asia/Ho_Chi_Minh' },
  PH: { locale: 'en-PH', timezone: 'Asia/Manila' },
  JP: { locale: 'ja-JP', timezone: 'Asia/Tokyo' },
  US: { locale: 'en-US', timezone: 'America/New_York' },
  GB: { locale: 'en-GB', timezone: 'Europe/London' },
};

export function countryToLocaleTimezone(
  countryCode?: string | null,
  explicitTimezone?: string | null
): { country: string; locale: string; timezone: string } {
  const cc = (countryCode || 'ID').trim().toUpperCase();
  const base = COUNTRY_DEFAULTS[cc] || { locale: 'id-ID', timezone: 'Asia/Jakarta' };
  return {
    country: cc,
    locale: base.locale,
    timezone: (explicitTimezone || '').trim() || base.timezone,
  };
}

function isPrivateOrBlockedHost(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function validateProxyUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('URL proxy tidak boleh kosong.');
  }

  const withScheme = /^[a-z0-9]+:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Format proxy tidak valid. Gunakan format seperti socks5://ip:port atau http://user:pass@ip:port');
  }

  const proto = parsed.protocol.replace(':', '').toLowerCase();
  if (!['http', 'https', 'socks4', 'socks5'].includes(proto)) {
    throw new Error('Protokol proxy harus http, https, socks4, atau socks5.');
  }

  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Host proxy lokal atau alamat jaringan privat tidak diizinkan.');
  }

  const port = Number(parsed.port || (proto === 'https' ? 443 : proto === 'http' ? 8080 : 1080));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Port proxy tidak valid (1–65535).');
  }

  parsed.port = String(port);
  return parsed.toString().replace(/\/$/, '');
}

export function maskProxyUrl(raw: string | null | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.password) {
      parsed.password = '***';
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return trimmed.replace(/:[^:@/]+@/, ':***@');
  }
}

export function parsePlaywrightProxy(raw: string | null | undefined): PlaywrightProxyOption | undefined {
  const trimmed = (raw || '').trim();
  if (!trimmed) return undefined;
  try {
    const normalized = validateProxyUrl(trimmed);
    const parsed = new URL(normalized);
    const server = `${parsed.protocol}//${parsed.hostname}:${parsed.port}`;
    const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
    const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
    return {
      server,
      ...(username ? { username } : {}),
      ...(password ? { password } : {}),
    };
  } catch {
    return undefined;
  }
}

function createAgent(proxyUrl: string) {
  return proxyUrl.startsWith('socks')
    ? new SocksProxyAgent(proxyUrl, { timeout: 3500 })
    : new HttpsProxyAgent(proxyUrl);
}

function destroyAgentSafe(agent: HttpsProxyAgent<string> | SocksProxyAgent) {
  try {
    agent.destroy();
  } catch {
    // Ignore cleanup errors
  }
}

function isTcpPortOpen(host: string, port: number, timeoutMs = 1800): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const sock = net.createConnection({ host, port });
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    sock.on('connect', () => finish(true));
    sock.on('error', () => finish(false));
  });
}

async function lookupExitIpMetadata(ip: string): Promise<{
  countryCode: string | null;
  city: string | null;
  isp: string | null;
  org: string | null;
  hosting: boolean | null;
  timezone: string | null;
} | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const resp = await fetch(
        `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,countryCode,city,isp,org,hosting,timezone,query`,
        { signal: controller.signal }
      );
      if (resp.ok) {
        const data = (await resp.json()) as Record<string, unknown>;
        if (data?.status === 'success') {
          return {
            countryCode: typeof data.countryCode === 'string' ? data.countryCode : null,
            city: typeof data.city === 'string' ? data.city : null,
            isp: typeof data.isp === 'string' ? data.isp : null,
            org: typeof data.org === 'string' ? data.org : null,
            hosting: typeof data.hosting === 'boolean' ? data.hosting : null,
            timezone: typeof data.timezone === 'string' ? data.timezone : null,
          };
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fall through to ipwho.is
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const resp = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, { signal: controller.signal });
      if (!resp.ok) return null;
      const data = (await resp.json()) as {
        success?: boolean;
        country_code?: string;
        city?: string;
        connection?: { isp?: string; org?: string };
        timezone?: { id?: string };
      };
      if (!data?.success) return null;
      return {
        countryCode: data.country_code || null,
        city: data.city || null,
        isp: data.connection?.isp || null,
        org: data.connection?.org || null,
        hosting: null,
        timezone: data.timezone?.id || null,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

function checkFacebookHttpsViaProxy(
  agent: HttpsProxyAgent<string> | SocksProxyAgent,
  timeoutMs = 4500
): Promise<{ ok: boolean; statusCode: number | null }> {
  return new Promise((resolve) => {
    let settled = false;
    let req: http.ClientRequest | null = null;
    const finish = (val: { ok: boolean; statusCode: number | null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!val.ok && req) req.destroy();
      resolve(val);
    };
    const timer = setTimeout(() => finish({ ok: false, statusCode: null }), timeoutMs);
    try {
      req = https.get(
        'https://www.facebook.com/robots.txt',
        {
          agent,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
          },
        },
        (res) => {
          res.resume();
          const code = res.statusCode ?? null;
          finish({ ok: Boolean(code && code >= 200 && code < 500), statusCode: code });
        }
      );
      req.on('error', () => finish({ ok: false, statusCode: null }));
    } catch {
      finish({ ok: false, statusCode: null });
    }
  });
}

function fetchHttpsTextViaProxy(
  url: string,
  agent: HttpsProxyAgent<string> | SocksProxyAgent,
  timeoutMs = 3800
): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    let req: http.ClientRequest | null = null;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!val && req) req.destroy();
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      req = https.get(url, { agent }, (res) => {
        let body = '';
        res.on('data', (d) => {
          body += d;
        });
        res.on('end', () => finish(body));
      });
      req.on('error', () => finish(null));
    } catch {
      finish(null);
    }
  });
}

const DATACENTER_ISP_KEYWORDS = [
  'amazon',
  'aws',
  'google',
  'microsoft',
  'azure',
  'digitalocean',
  'linode',
  'akamai',
  'vultr',
  'hetzner',
  'ovh',
  'contabo',
  'alibaba',
  'tencent',
  'oracle',
  'choopa',
  'datacenter',
  'hosting',
  'leaseweb',
  'm247',
  'colocation',
];

function looksLikeDatacenterIsp(isp: string, org: string): boolean {
  const hay = `${isp} ${org}`.toLowerCase();
  return DATACENTER_ISP_KEYWORDS.some((kw) => hay.includes(kw));
}

export async function testProxyConnection(rawProxyUrl: string): Promise<ProxyTestResult> {
  const t0 = Date.now();
  let normalized: string;
  try {
    normalized = validateProxyUrl(rawProxyUrl);
  } catch (err) {
    return {
      ok: false,
      fbReachable: false,
      exitIp: null,
      country: null,
      city: null,
      isp: null,
      isResidential: false,
      timezone: 'Asia/Jakarta',
      locale: 'id-ID',
      latencyMs: Date.now() - t0,
      error: err instanceof Error ? err.message : 'Proxy tidak valid.',
    };
  }

  const agent = createAgent(normalized);

  try {
    const parsed = new URL(normalized);
    const tcpOk = await isTcpPortOpen(parsed.hostname, Number(parsed.port), 2200);
    if (!tcpOk) {
      return {
        ok: false,
        fbReachable: false,
        exitIp: null,
        country: null,
        city: null,
        isp: null,
        isResidential: false,
        timezone: 'Asia/Jakarta',
        locale: 'id-ID',
        latencyMs: Date.now() - t0,
        error: 'Port proxy tidak merespons (timeout TCP).',
      };
    }

    // Stage 1: Fast-fail HTTPS CONNECT check via ipify
    const ipifyText = await fetchHttpsTextViaProxy('https://api.ipify.org?format=json', agent, 4200);
    let exitIp: string | null = null;
    if (ipifyText) {
      try {
        exitIp = String((JSON.parse(ipifyText) as { ip?: string }).ip || '') || null;
      } catch {
        exitIp = null;
      }
    }

    if (!exitIp) {
      return {
        ok: false,
        fbReachable: false,
        exitIp: null,
        country: null,
        city: null,
        isp: null,
        isResidential: false,
        timezone: 'Asia/Jakarta',
        locale: 'id-ID',
        latencyMs: Date.now() - t0,
        error: 'Proxy hidup tetapi gagal tunneling HTTPS.',
      };
    }

    // Stage 2: Check Meta reachability through proxy + direct IP reputation/ISP classification
    const [fbCheck, geoMeta] = await Promise.all([
      checkFacebookHttpsViaProxy(agent, 4800),
      lookupExitIpMetadata(exitIp),
    ]);

    const isp = geoMeta?.isp || '';
    const org = geoMeta?.org || '';
    const isDc = looksLikeDatacenterIsp(isp, org);
    const isResidential = Boolean(
      geoMeta && (geoMeta.hosting === false || (geoMeta.hosting === null && isp && !isDc)) && !isDc
    );
    const geo = countryToLocaleTimezone(geoMeta?.countryCode || null, geoMeta?.timezone || undefined);

    return {
      ok: true,
      fbReachable: fbCheck.ok,
      exitIp,
      country: geoMeta?.countryCode || null,
      city: geoMeta?.city || null,
      isp: isp || org || null,
      isResidential,
      timezone: geo.timezone,
      locale: geo.locale,
      latencyMs: Date.now() - t0,
    };
  } finally {
    destroyAgentSafe(agent);
  }
}

interface RawProxyCandidate {
  proxyUrl: string;
  protocol: 'http' | 'https' | 'socks4' | 'socks5';
  countryHint: string;
  ispHint: string;
}

async function fetchJsonSafe(url: string, timeoutMs = 5500): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextSafe(url: string, timeoutMs = 5500): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return '';
    return await resp.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverFreeProxies(
  preferredCountries: string[] = ['ID', 'SG', 'MY']
): Promise<DiscoveredProxy[]> {
  const normalizedCountries = preferredCountries
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c));

  const targetCountries = normalizedCountries.length > 0 ? normalizedCountries : ['ID', 'SG', 'MY'];

  const [pfId, pfSg, pfMy, pfAll, psHttp, psSocks5, mHttp, mSocks5, vHttp, vSocks5, tsHttp, tsSocks5, gnTop] =
    await Promise.all([
      fetchJsonSafe('https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/countries/ID/data.json'),
      fetchJsonSafe('https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/countries/SG/data.json'),
      fetchJsonSafe('https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/countries/MY/data.json'),
      fetchJsonSafe('https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/all/data.json'),
      fetchTextSafe('https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=4000&ssl=yes'),
      fetchTextSafe('https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&timeout=4000'),
      fetchTextSafe('https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt'),
      fetchTextSafe('https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt'),
      fetchTextSafe('https://cdn.jsdelivr.net/gh/vakhov/fresh-proxy-list@master/http.txt'),
      fetchTextSafe('https://cdn.jsdelivr.net/gh/vakhov/fresh-proxy-list@master/socks5.txt'),
      fetchTextSafe('https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt'),
      fetchTextSafe('https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt'),
      fetchJsonSafe('https://proxylist.geonode.com/api/proxy-list?limit=80&page=1&sort_by=lastChecked&sort_type=desc'),
    ]);

  const seen = new Set<string>();
  const candidates: RawProxyCandidate[] = [];

  const pushCandidate = (rawUrl: string, countryHint = '', ispHint = '') => {
    try {
      const normalized = validateProxyUrl(rawUrl);
      if (seen.has(normalized)) return;
      seen.add(normalized);
      const proto = new URL(normalized).protocol.replace(':', '') as RawProxyCandidate['protocol'];
      candidates.push({
        proxyUrl: normalized,
        protocol: proto,
        countryHint: countryHint.toUpperCase(),
        ispHint,
      });
    } catch {
      // Ignore invalid/private candidates
    }
  };

  // Balanced feeds so no single regional list starves working SSL/SOCKS5 proxies
  for (const line of psHttp.split(/\r?\n/).slice(0, 80)) {
    const clean = line.trim();
    if (clean) pushCandidate(`http://${clean}`, '');
  }
  for (const line of mHttp.split(/\r?\n/).slice(0, 120)) {
    const clean = line.trim();
    if (clean) pushCandidate(`http://${clean}`, '');
  }
  for (const line of vHttp.split(/\r?\n/).slice(0, 120)) {
    const clean = line.trim();
    if (clean) pushCandidate(`http://${clean}`, '');
  }
  for (const line of tsHttp.split(/\r?\n/).slice(0, 100)) {
    const clean = line.trim();
    if (clean) pushCandidate(`http://${clean}`, '');
  }
  for (const line of psSocks5.split(/\r?\n/).slice(0, 60)) {
    const clean = line.trim();
    if (clean) pushCandidate(`socks5://${clean}`, '');
  }
  for (const line of mSocks5.split(/\r?\n/).slice(0, 80)) {
    const clean = line.trim();
    if (clean) pushCandidate(`socks5://${clean}`, '');
  }
  for (const line of vSocks5.split(/\r?\n/).slice(0, 80)) {
    const clean = line.trim();
    if (clean) pushCandidate(`socks5://${clean}`, '');
  }
  for (const line of tsSocks5.split(/\r?\n/).slice(0, 80)) {
    const clean = line.trim();
    if (clean) pushCandidate(`socks5://${clean}`, '');
  }

  for (const list of [pfId, pfSg, pfMy]) {
    if (!Array.isArray(list)) continue;
    const filtered = (list as Array<{ proxy?: string; protocol?: string; geolocation?: { country?: string } }>).filter(
      (item) => item?.protocol === 'socks5' || item?.protocol === 'http'
    );
    for (const item of filtered.slice(0, 60)) {
      if (item?.proxy) pushCandidate(item.proxy, item.geolocation?.country || 'ID');
    }
  }

  if (Array.isArray(pfAll)) {
    const eliteRegional = (
      pfAll as Array<{
        proxy?: string;
        protocol?: string;
        anonymity?: string;
        geolocation?: { country?: string };
      }>
    ).filter(
      (x) =>
        (x?.protocol === 'http' || x?.protocol === 'socks5') &&
        x?.anonymity !== 'transparent' &&
        ['ID', 'SG', 'MY', 'TH', 'VN', 'JP', 'US', 'GB'].includes((x?.geolocation?.country || '').toUpperCase())
    );
    for (const item of eliteRegional.slice(0, 80)) {
      if (item?.proxy) pushCandidate(item.proxy, item.geolocation?.country || '');
    }
  }

  const gnRows = (gnTop as { data?: Array<{ ip?: string; port?: string; protocols?: string[]; country?: string; isp?: string }> })
    ?.data;
  if (Array.isArray(gnRows)) {
    for (const r of gnRows.slice(0, 60)) {
      if (!r?.ip || !r?.port) continue;
      const proto = r.protocols?.[0] || 'http';
      pushCandidate(`${proto}://${r.ip}:${r.port}`, r.country || '', r.isp || '');
    }
  }

  // Stage 0: Fast TCP reachability filter in batches of 300 (~4.8s for 850 candidates)
  const tcpAlive: RawProxyCandidate[] = [];
  const stage0Pool = candidates.slice(0, 850);
  for (let i = 0; i < stage0Pool.length; i += 300) {
    const chunk = stage0Pool.slice(i, i + 300);
    const checked = await Promise.all(
      chunk.map(async (c) => {
        const parsed = new URL(c.proxyUrl);
        return (await isTcpPortOpen(parsed.hostname, Number(parsed.port), 1600)) ? c : null;
      })
    );
    for (const item of checked) {
      if (item) tcpAlive.push(item);
    }
  }

  // Prioritize regional hints first among TCP-live proxies
  tcpAlive.sort((a, b) => {
    const aPref = targetCountries.indexOf(a.countryHint);
    const bPref = targetCountries.indexOf(b.countryHint);
    const aScore = (aPref >= 0 ? 50 - aPref * 10 : 0) + (a.protocol === 'socks5' || a.protocol === 'http' ? 5 : 0);
    const bScore = (bPref >= 0 ? 50 - bPref * 10 : 0) + (b.protocol === 'socks5' || b.protocol === 'http' ? 5 : 0);
    return bScore - aScore;
  });

  const probeBatch = tcpAlive.slice(0, 60);
  const discovered: DiscoveredProxy[] = [];

  for (let i = 0; i < probeBatch.length; i += 20) {
    const slice = probeBatch.slice(i, i + 20);
    const tested = await Promise.all(
      slice.map(async (c): Promise<DiscoveredProxy | null> => {
        const res = await testProxyConnection(c.proxyUrl);
        if (!res.ok || !res.exitIp) return null;
        const country = res.country || c.countryHint || 'US';
        const ccIndex = targetCountries.indexOf(country);
        let score = 0;
        if (res.fbReachable) score += 100;
        if (res.isResidential) score += 70;
        if (ccIndex >= 0) score += 45 - ccIndex * 10;
        if (c.protocol === 'socks5' || c.protocol === 'http') score += 10;
        score -= Math.min(40, Math.floor(res.latencyMs / 250));

        return {
          proxyUrl: c.proxyUrl,
          protocol: c.protocol,
          exitIp: res.exitIp,
          country,
          city: res.city || '',
          isp: res.isp || c.ispHint || 'Unknown ISP',
          isResidential: res.isResidential,
          fbReachable: res.fbReachable,
          timezone: res.timezone,
          locale: res.locale,
          latencyMs: res.latencyMs,
          score,
        };
      })
    );
    for (const item of tested) {
      if (item) discovered.push(item);
    }
    if (discovered.filter((d) => d.fbReachable).length >= 5) break;
  }

  return discovered.sort((a, b) => b.score - a.score);
}

export interface AccountProxyProfile {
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
}

export function isNetworkOrProxyTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT|ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_CONNECTION_RESET|ERR_NAME_NOT_RESOLVED|TimeoutError|Timeout\s+\d+ms\s+exceeded/i.test(
    msg
  );
}

export async function ensureWorkingProxyForAccount(
  db: SupabaseClient,
  account: AccountProxyProfile
): Promise<{
  proxyUrl: string | null;
  timezone: string;
  locale: string;
  country: string;
  exitIp: string | null;
  isp: string | null;
  isResidential: boolean;
}> {
  const mode = (account.proxy_mode || 'auto').toLowerCase();
  const defaultGeo = countryToLocaleTimezone(account.proxy_country || 'ID', account.proxy_timezone);

  if (mode === 'direct') {
    return {
      proxyUrl: null,
      timezone: defaultGeo.timezone,
      locale: defaultGeo.locale,
      country: defaultGeo.country,
      exitIp: null,
      isp: 'Direct Connection',
      isResidential: false,
    };
  }

  const existingUrl = (account.proxy_url || '').trim();
  const checkedAtMs = account.proxy_last_checked_at ? Date.parse(account.proxy_last_checked_at) : 0;
  const recentlyVerified = Boolean(existingUrl && checkedAtMs > 0 && Date.now() - checkedAtMs < 5 * 60 * 1000);

  if (existingUrl && (mode === 'manual' || recentlyVerified)) {
    return {
      proxyUrl: existingUrl,
      timezone: account.proxy_timezone || defaultGeo.timezone,
      locale: account.proxy_locale || defaultGeo.locale,
      country: account.proxy_country || defaultGeo.country,
      exitIp: account.proxy_exit_ip || null,
      isp: account.proxy_isp || null,
      isResidential: Boolean(account.proxy_is_residential),
    };
  }

  if (existingUrl) {
    const check = await testProxyConnection(existingUrl);
    if (check.ok && check.fbReachable) {
      await db
        .from('social_accounts')
        .update({
          proxy_exit_ip: check.exitIp,
          proxy_country: check.country || defaultGeo.country,
          proxy_isp: check.isp,
          proxy_is_residential: check.isResidential,
          proxy_timezone: check.timezone,
          proxy_locale: check.locale,
          proxy_latency_ms: check.latencyMs,
          proxy_last_checked_at: new Date().toISOString(),
        })
        .eq('id', account.id);

      return {
        proxyUrl: existingUrl,
        timezone: check.timezone,
        locale: check.locale,
        country: check.country || defaultGeo.country,
        exitIp: check.exitIp,
        isp: check.isp,
        isResidential: check.isResidential,
      };
    }
  }

  if (mode === 'auto') {
    const candidates = await discoverFreeProxies([account.proxy_country || 'ID', 'SG', 'MY']);
    const best = candidates.find((c) => c.fbReachable && c.latencyMs <= 3800) || candidates.find((c) => c.fbReachable);
    if (best) {
      await db
        .from('social_accounts')
        .update({
          proxy_url: best.proxyUrl,
          proxy_exit_ip: best.exitIp,
          proxy_country: best.country,
          proxy_isp: best.isp,
          proxy_is_residential: best.isResidential,
          proxy_timezone: best.timezone,
          proxy_locale: best.locale,
          proxy_latency_ms: best.latencyMs,
          proxy_last_checked_at: new Date().toISOString(),
        })
        .eq('id', account.id);

      return {
        proxyUrl: best.proxyUrl,
        timezone: best.timezone,
        locale: best.locale,
        country: best.country,
        exitIp: best.exitIp,
        isp: best.isp,
        isResidential: best.isResidential,
      };
    }

    // Clear stale dead auto-proxy and safely fall back to Direct connection
    if (existingUrl) {
      await db
        .from('social_accounts')
        .update({
          proxy_url: null,
          proxy_exit_ip: null,
          proxy_isp: 'Direct Connection',
          proxy_is_residential: false,
          proxy_last_checked_at: new Date().toISOString(),
        })
        .eq('id', account.id);
    }

    return {
      proxyUrl: null,
      timezone: defaultGeo.timezone,
      locale: defaultGeo.locale,
      country: defaultGeo.country,
      exitIp: null,
      isp: 'Direct Connection',
      isResidential: false,
    };
  }

  return {
    proxyUrl: existingUrl || null,
    timezone: defaultGeo.timezone,
    locale: defaultGeo.locale,
    country: defaultGeo.country,
    exitIp: account.proxy_exit_ip || null,
    isp: account.proxy_isp || null,
    isResidential: Boolean(account.proxy_is_residential),
  };
}

