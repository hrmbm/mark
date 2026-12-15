-- Migration 006: Anti-detect browser engine, per-account proxy vault, fingerprint seed, and anti-ban pacing

ALTER TABLE public.social_accounts
  ADD COLUMN IF NOT EXISTS proxy_url TEXT,
  ADD COLUMN IF NOT EXISTS proxy_mode TEXT NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS proxy_country TEXT DEFAULT 'ID',
  ADD COLUMN IF NOT EXISTS proxy_exit_ip TEXT,
  ADD COLUMN IF NOT EXISTS proxy_isp TEXT,
  ADD COLUMN IF NOT EXISTS proxy_is_residential BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS proxy_timezone TEXT DEFAULT 'Asia/Jakarta',
  ADD COLUMN IF NOT EXISTS proxy_locale TEXT DEFAULT 'id-ID',
  ADD COLUMN IF NOT EXISTS proxy_latency_ms INTEGER,
  ADD COLUMN IF NOT EXISTS proxy_last_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS browser_engine TEXT NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS fingerprint_seed INTEGER,
  ADD COLUMN IF NOT EXISTS viewport_width INTEGER NOT NULL DEFAULT 1280,
  ADD COLUMN IF NOT EXISTS viewport_height INTEGER NOT NULL DEFAULT 800,
  ADD COLUMN IF NOT EXISTS safe_mode BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS daily_publish_limit INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS cooldown_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_warmup_at TIMESTAMPTZ;
