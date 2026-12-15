-- ============================================================================
-- OMNI MARKETPLACE
-- Migration 004: Persistent Encrypted Facebook Session Cookies Per Account
-- ============================================================================

ALTER TABLE public.social_accounts
  ADD COLUMN IF NOT EXISTS has_saved_cookies BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cookies_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS login_method TEXT NOT NULL DEFAULT 'browser';

ALTER TABLE public.social_accounts
  DROP CONSTRAINT IF EXISTS social_accounts_login_method_check;

ALTER TABLE public.social_accounts
  ADD CONSTRAINT social_accounts_login_method_check
  CHECK (login_method IN ('browser', 'cookies'));

-- Server-only encrypted cookie vault (no client SELECT/INSERT/UPDATE/DELETE)
CREATE TABLE IF NOT EXISTS public.account_session_cookies (
  account_id UUID PRIMARY KEY REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  encrypted_cookies TEXT NOT NULL,
  cookie_count INTEGER NOT NULL DEFAULT 0,
  has_c_user BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

DROP TRIGGER IF EXISTS trg_account_session_cookies_updated_at ON public.account_session_cookies;
CREATE TRIGGER trg_account_session_cookies_updated_at
  BEFORE UPDATE ON public.account_session_cookies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.account_session_cookies ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.account_session_cookies FROM anon, authenticated;
GRANT ALL ON public.account_session_cookies TO service_role;
