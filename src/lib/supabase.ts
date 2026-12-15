import { createClient } from '@supabase/supabase-js';

const DEFAULT_PUBLIC_SUPABASE_URL = 'https://nrovjpkiuwpvimfbaooh.supabase.co';
const DEFAULT_PUBLIC_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5yb3ZqcGtpdXdwdmltZmJhb29oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcxMzY3NTIsImV4cCI6MjExMjcxMjc1Mn0.8M9mTDBfCyi2rrfuWFaSyAjCBf1xdRyY4fX8vVBU_ZY';

function resolveValidSupabaseUrl(raw: string | undefined): string {
  const val = (raw || '').trim();
  if (!val || val.includes('YOUR_PROJECT_REF') || !val.startsWith('http')) {
    return DEFAULT_PUBLIC_SUPABASE_URL;
  }
  return val.replace(/\/$/, '');
}

function resolveValidAnonKey(raw: string | undefined): string {
  const val = (raw || '').trim();
  if (!val || val.includes('YOUR_SUPABASE') || !val.startsWith('eyJ')) {
    return DEFAULT_PUBLIC_SUPABASE_ANON_KEY;
  }
  return val;
}

const supabaseUrl = resolveValidSupabaseUrl(
  import.meta.env.VITE_SUPABASE_URL as string | undefined
);
const supabaseAnonKey = resolveValidAnonKey(
  import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
);

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});
