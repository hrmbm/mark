import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Cookie } from 'playwright';

const ALLOWED_COOKIE_DOMAINS = ['facebook.com', 'messenger.com', 'fb.com', 'fbcdn.net'];
const DEFAULT_COOKIE_TTL_SECONDS = 180 * 24 * 60 * 60;
const LOCAL_DATA_DIR = path.resolve(process.env.FB_PROFILE_DIR ? path.dirname(process.env.FB_PROFILE_DIR) : './data');
const LOCAL_COOKIES_DIR = path.join(LOCAL_DATA_DIR, 'fb-cookies');
const LOCAL_KEY_FILE = path.join(LOCAL_DATA_DIR, '.omni-local-cookie-key');
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isAllowedFacebookDomain(rawDomain: string): boolean {
  const clean = rawDomain.trim().toLowerCase().replace(/^\./, '');
  if (!clean) return false;
  return ALLOWED_COOKIE_DOMAINS.some((base) => clean === base || clean.endsWith(`.${base}`));
}

function normalizeSameSite(raw: unknown): 'Strict' | 'Lax' | 'None' | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  if (v === 'strict') return 'Strict';
  if (v === 'lax') return 'Lax';
  if (v === 'none' || v === 'no_restriction') return 'None';
  return undefined;
}

function normalizeExpires(raw: unknown): number {
  const fallback = Math.floor(Date.now() / 1000) + DEFAULT_COOKIE_TTL_SECONDS;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (/^session$/i.test(trimmed)) {
      return fallback;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed > 1e12 ? Math.floor(parsed / 1000) : Math.floor(parsed);
    }
    const isoMs = Date.parse(trimmed);
    if (Number.isFinite(isoMs) && isoMs > 0) {
      return Math.floor(isoMs / 1000);
    }
  }
  return fallback;
}

function buildNormalizedCookie(input: {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: unknown;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: unknown;
}): Cookie | null {
  const name = input.name.trim();
  const value = input.value;
  if (!name || value === undefined || value === null) return null;

  const domain = (input.domain || '.facebook.com').trim();
  if (!isAllowedFacebookDomain(domain)) return null;

  const sameSite = normalizeSameSite(input.sameSite);
  const secure = sameSite === 'None' ? true : Boolean(input.secure ?? true);

  const cookie: Cookie = {
    name,
    value: String(value),
    domain,
    path: (input.path || '/').trim() || '/',
    expires: normalizeExpires(input.expires),
    httpOnly: Boolean(input.httpOnly ?? false),
    secure,
    sameSite: sameSite || 'Lax',
  };
  return cookie;
}

export function parseFacebookCookies(rawInput: string): Cookie[] {
  const text = (rawInput || '').trim();
  if (!text) {
    throw new Error('Tempel data cookies Facebook terlebih dahulu.');
  }

  const parsedCookies: Cookie[] = [];

  // 1. Try JSON format (Cookie-Editor, EditThisCookie, or Playwright storageState { cookies: [...] })
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const json = JSON.parse(text) as unknown;
      const list = Array.isArray(json)
        ? json
        : json && typeof json === 'object' && Array.isArray((json as { cookies?: unknown }).cookies)
        ? (json as { cookies: unknown[] }).cookies
        : null;

      if (list) {
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          if (typeof rec.name !== 'string' || typeof rec.value !== 'string') continue;
          const c = buildNormalizedCookie({
            name: rec.name,
            value: rec.value,
            domain: typeof rec.domain === 'string' ? rec.domain : '.facebook.com',
            path: typeof rec.path === 'string' ? rec.path : '/',
            expires: rec.expirationDate ?? rec.expires,
            httpOnly: Boolean(rec.httpOnly),
            secure: rec.secure !== undefined ? Boolean(rec.secure) : true,
            sameSite: rec.sameSite,
          });
          if (c) parsedCookies.push(c);
        }
      }
    } catch {
      throw new Error('Format JSON cookies tidak valid. Pastikan salinan JSON lengkap dari awal "[" sampai akhir "]".');
    }
  } else {
    // 2. Try Chrome DevTools Cookies table TSV (Name, Value, Domain, Path, Expires, Size, HttpOnly, Secure, SameSite, ...)
    const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
    const hasDevToolsLines = lines.some((l) => {
      const cols = l.split('\t');
      return cols.length >= 4 && isAllowedFacebookDomain(cols[2] || '') && (cols[3] || '').startsWith('/');
    });

    // 3. Try Netscape cookies.txt format (tab-separated, 7 columns, domain in col 0)
    const hasNetscapeLines =
      !hasDevToolsLines &&
      lines.some((l) => !l.startsWith('#') && l.split('\t').length >= 7 && isAllowedFacebookDomain(l.split('\t')[0] || ''));

    if (hasDevToolsLines) {
      for (const rawLine of lines) {
        const cols = rawLine.split('\t');
        if (cols.length < 4) continue;
        const name = (cols[0] || '').trim();
        const value = cols[1] ?? '';
        const domain = (cols[2] || '').trim();
        const cookiePath = (cols[3] || '/').trim() || '/';
        if (!name || !isAllowedFacebookDomain(domain)) continue;
        const expiresRaw = cols[4];
        const httpOnlyCell = (cols[6] || '').trim();
        const secureCell = (cols[7] || '').trim();
        const sameSiteRaw = (cols[8] || '').trim();
        const isChecked = (val: string) =>
          val === '✓' || /^true|1|yes$/i.test(val);
        const c = buildNormalizedCookie({
          name,
          value,
          domain,
          path: cookiePath,
          expires: expiresRaw,
          httpOnly: isChecked(httpOnlyCell),
          secure: cols.length >= 8 ? isChecked(secureCell) : true,
          sameSite: sameSiteRaw || 'None',
        });
        if (c) parsedCookies.push(c);
      }
    } else if (hasNetscapeLines) {
      for (const rawLine of lines) {
        let line = rawLine.trim();
        let httpOnly = false;
        if (line.startsWith('#HttpOnly_')) {
          httpOnly = true;
          line = line.slice('#HttpOnly_'.length);
        } else if (line.startsWith('#')) {
          continue;
        }
        const cols = line.split('\t');
        if (cols.length < 7) continue;
        const [domain, , cookiePath, secureStr, expiresStr, name, ...restVal] = cols;
        const value = restVal.join('\t');
        const c = buildNormalizedCookie({
          name,
          value,
          domain,
          path: cookiePath || '/',
          expires: expiresStr,
          httpOnly,
          secure: secureStr.toUpperCase() === 'TRUE',
          sameSite: 'None',
        });
        if (c) parsedCookies.push(c);
      }
    } else {
      // 3. Raw Cookie header / semicolon or newline key=value string
      const cleaned = text.replace(/^cookie:\s*/i, '');
      const pairs = cleaned.split(/[;\r\n]+/);
      for (const pair of pairs) {
        const trimmed = pair.trim();
        if (!trimmed) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;
        const name = trimmed.slice(0, eqIdx).trim();
        const value = trimmed.slice(eqIdx + 1).trim();
        const c = buildNormalizedCookie({
          name,
          value,
          domain: '.facebook.com',
          path: '/',
          secure: true,
          httpOnly: name === 'xs' || name === 'fr' || name === 'datr' || name === 'sb',
          sameSite: 'None',
        });
        if (c) parsedCookies.push(c);
      }
    }
  }

  // Deduplicate by (name, domain, path), keeping last occurrence
  const dedupedMap = new Map<string, Cookie>();
  for (const c of parsedCookies) {
    dedupedMap.set(`${c.name}|${c.domain}|${c.path}`, c);
  }
  const result = Array.from(dedupedMap.values());

  if (result.length === 0) {
    throw new Error('Tidak ada cookies Facebook yang terbaca. Gunakan format JSON Cookie-Editor, Netscape cookies.txt, atau string c_user=...; xs=...');
  }

  const hasCUser = result.some((c) => c.name === 'c_user' && c.value.trim().length > 0);
  const hasXs = result.some((c) => c.name === 'xs' && c.value.trim().length > 0);
  if (!hasCUser || !hasXs) {
    throw new Error('Cookies belum lengkap: wajib memiliki "c_user" dan "xs" dari akun Facebook yang sudah login.');
  }

  return result;
}

function getOrCreateLocalCookieSecret(): string {
  try {
    fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
    if (fs.existsSync(LOCAL_KEY_FILE)) {
      const existing = fs.readFileSync(LOCAL_KEY_FILE, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(LOCAL_KEY_FILE, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

function resolveLocalCookieFile(accountId: string): string | null {
  if (!UUID_REGEX.test(accountId)) return null;
  fs.mkdirSync(LOCAL_COOKIES_DIR, { recursive: true });
  const target = path.resolve(LOCAL_COOKIES_DIR, `${accountId}.enc`);
  if (!target.startsWith(LOCAL_COOKIES_DIR + path.sep)) return null;
  return target;
}

function getCookieCipherKey(): Buffer {
  const secret = (
    process.env.COOKIE_ENCRYPTION_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.WORKER_TICKET_SECRET ||
    ''
  ).trim() || getOrCreateLocalCookieSecret();
  return crypto.createHash('sha256').update(`omni-fb-cookie-v1:${secret}`).digest();
}

export function encryptCookiesPayload(cookies: Cookie[]): string {
  const key = getCookieCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(cookies), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptCookiesPayload(payload: string): Cookie[] {
  const parts = (payload || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Format cookies terenkripsi tidak dikenali.');
  }
  const key = getCookieCipherKey();
  const iv = Buffer.from(parts[1], 'base64url');
  const authTag = Buffer.from(parts[2], 'base64url');
  const ciphertext = Buffer.from(parts[3], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const parsed = JSON.parse(decrypted.toString('utf8')) as Cookie[];
  return Array.isArray(parsed) ? parsed : [];
}

export async function saveEncryptedAccountCookies(
  db: SupabaseClient,
  accountId: string,
  ownerId: string,
  cookies: Cookie[],
  loginMethod: 'browser' | 'cookies',
  useDatabaseVault = true
): Promise<void> {
  const fbCookies = cookies.filter((c) => isAllowedFacebookDomain(c.domain));
  if (fbCookies.length === 0) return;

  const hasCUser = fbCookies.some((c) => c.name === 'c_user' && Boolean(c.value));
  const encrypted = encryptCookiesPayload(fbCookies);
  const nowIso = new Date().toISOString();

  // Always save to encrypted local file vault so local mode works without any service_role secret
  const localFile = resolveLocalCookieFile(accountId);
  if (localFile) {
    try {
      fs.writeFileSync(localFile, encrypted, { encoding: 'utf8', mode: 0o600 });
    } catch {
      // Ignore local file errors if read-only
    }
  }

  if (useDatabaseVault) {
    try {
      await db.from('account_session_cookies').upsert(
        {
          account_id: accountId,
          owner_id: ownerId,
          encrypted_cookies: encrypted,
          cookie_count: fbCookies.length,
          has_c_user: hasCUser,
          updated_at: nowIso,
        },
        { onConflict: 'account_id' }
      );
    } catch {
      // Ignore DB vault error if local fallback is active
    }
  }

  await db
    .from('social_accounts')
    .update({
      has_saved_cookies: true,
      cookies_updated_at: nowIso,
      login_method: loginMethod,
    })
    .eq('id', accountId)
    .eq('owner_id', ownerId);
}

export async function loadEncryptedAccountCookies(
  db: SupabaseClient | null,
  accountId: string
): Promise<Cookie[] | null> {
  if (db) {
    try {
      const { data, error } = await db
        .from('account_session_cookies')
        .select('encrypted_cookies')
        .eq('account_id', accountId)
        .maybeSingle();

      if (!error && data?.encrypted_cookies) {
        const decoded = decryptCookiesPayload(data.encrypted_cookies);
        if (decoded.length > 0) return decoded;
      }
    } catch {
      // Fall through to local encrypted vault
    }
  }

  try {
    const localFile = resolveLocalCookieFile(accountId);
    if (localFile && fs.existsSync(localFile)) {
      const payload = fs.readFileSync(localFile, 'utf8').trim();
      if (payload) {
        const decoded = decryptCookiesPayload(payload);
        return decoded.length > 0 ? decoded : null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export async function deleteEncryptedAccountCookies(
  db: SupabaseClient,
  accountId: string,
  ownerId: string,
  useDatabaseVault = true
): Promise<void> {
  const localFile = resolveLocalCookieFile(accountId);
  if (localFile && fs.existsSync(localFile)) {
    fs.rmSync(localFile, { force: true });
  }

  if (useDatabaseVault) {
    await db
      .from('account_session_cookies')
      .delete()
      .eq('account_id', accountId)
      .eq('owner_id', ownerId);
  }

  await db
    .from('social_accounts')
    .update({
      has_saved_cookies: false,
      cookies_updated_at: null,
      login_method: 'browser',
      session_status: 'logged_out',
    })
    .eq('id', accountId)
    .eq('owner_id', ownerId);
}
