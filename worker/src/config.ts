import 'dotenv/config';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_PUBLIC_SUPABASE_URL = 'https://nrovjpkiuwpvimfbaooh.supabase.co';
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5yb3ZqcGtpdXdwdmltZmJhb29oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcxMzY3NTIsImV4cCI6MjExMjcxMjc1Mn0.8M9mTDBfCyi2rrfuWFaSyAjCBf1xdRyY4fX8vVBU_ZY';

const resolvedUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '') || DEFAULT_PUBLIC_SUPABASE_URL;
const resolvedAnonKey = (process.env.SUPABASE_ANON_KEY || '').trim() || DEFAULT_PUBLIC_SUPABASE_ANON_KEY;

export const config = {
  port: Number(process.env.PORT || 8080),
  supabaseUrl: resolvedUrl,
  supabaseAnonKey: resolvedAnonKey,
  supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  workerAuthToken: (process.env.WORKER_AUTH_TOKEN || '').trim(),
  workerPublicUrl: (process.env.WORKER_PUBLIC_URL || '').trim().replace(/\/$/, ''),
  profileBaseDir: path.resolve(process.env.PROFILE_BASE_DIR || './data/fb-profiles'),
  novncWebDir: path.resolve(process.env.NOVNC_WEB_DIR || '/usr/share/novnc'),
  websockifyHost: process.env.WEBSOCKIFY_HOST || '127.0.0.1',
  websockifyPort: Number(process.env.WEBSOCKIFY_PORT || 6080),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  inboxPollIntervalMs: Math.max(60000, Number(process.env.INBOX_POLL_INTERVAL_MS || 600000)),
  headless: process.env.HEADLESS === 'true',
};

export const supabaseAdmin: SupabaseClient | null =
  config.supabaseUrl && config.supabaseServiceRoleKey
    ? createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      })
    : null;

export function createUserSupabaseClient(jwt: string): SupabaseClient {
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
