-- ============================================================================
-- OMNI MARKETPLACE COMMAND CENTER
-- Migration 001: Full 26-Table Relational Schema, Indexes, RLS, Realtime, Cron
-- Strategy: API-Free First ($0), Strict Session Separation (No Passwords/Cookies)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Utility trigger for updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = timezone('utc', now());
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. PROFILES (Operators)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  full_name TEXT NOT NULL DEFAULT 'Operator',
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'operator', 'viewer')),
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(COALESCE(NEW.email, 'operator'), '@', 1)),
    'admin'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. BROWSER PROFILES (No Passwords, No Cookies, Metadata Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.browser_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  adapter_type TEXT NOT NULL DEFAULT 'cloak' CHECK (adapter_type IN ('cloak', 'generic', 'manual')),
  external_profile_id TEXT,
  user_data_dir TEXT,
  executable_path TEXT,
  proxy_type TEXT NOT NULL DEFAULT 'direct' CHECK (proxy_type IN ('direct', 'http', 'https', 'socks5')),
  proxy_host TEXT,
  proxy_port INTEGER CHECK (proxy_port IS NULL OR (proxy_port >= 1 AND proxy_port <= 65535)),
  proxy_username TEXT,
  connection_status TEXT NOT NULL DEFAULT 'untested' CHECK (connection_status IN ('direct', 'connected', 'untested', 'offline', 'error')),
  is_running BOOLEAN NOT NULL DEFAULT false,
  last_launched_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (owner_id, name)
);

CREATE INDEX IF NOT EXISTS idx_browser_profiles_owner ON public.browser_profiles(owner_id);
CREATE TRIGGER trg_browser_profiles_updated_at
  BEFORE UPDATE ON public.browser_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. SOCIAL ACCOUNTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.social_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  account_name TEXT NOT NULL,
  account_label TEXT,
  platform TEXT NOT NULL DEFAULT 'facebook_marketplace' CHECK (platform IN ('facebook_marketplace', 'facebook_page', 'instagram', 'whatsapp')),
  browser_profile_id UUID REFERENCES public.browser_profiles(id) ON DELETE SET NULL,
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'paused', 'needs_verification', 'restricted', 'archived')),
  session_status TEXT NOT NULL DEFAULT 'unverified' CHECK (session_status IN ('active', 'unverified', 'logged_out', 'unknown')),
  last_manually_verified_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ DEFAULT timezone('utc', now()),
  location TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_social_accounts_owner ON public.social_accounts(owner_id);
CREATE INDEX IF NOT EXISTS idx_social_accounts_profile ON public.social_accounts(browser_profile_id);
CREATE TRIGGER trg_social_accounts_updated_at
  BEFORE UPDATE ON public.social_accounts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. ACCOUNT GROUPS & 5. ACCOUNT GROUP MEMBERS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.account_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  group_type TEXT NOT NULL DEFAULT 'custom' CHECK (group_type IN ('brand', 'business', 'product_category', 'operator', 'location', 'custom')),
  description TEXT,
  color_token TEXT NOT NULL DEFAULT 'slate',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (owner_id, name)
);

CREATE TABLE IF NOT EXISTS public.account_group_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  group_id UUID NOT NULL REFERENCES public.account_groups(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (group_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_account_group_members_group ON public.account_group_members(group_id);
CREATE INDEX IF NOT EXISTS idx_account_group_members_account ON public.account_group_members(account_id);

-- ----------------------------------------------------------------------------
-- 6. PRODUCT CATEGORIES, 7. PRODUCTS, 8. PRODUCT IMAGES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  parent_id UUID REFERENCES public.product_categories(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (owner_id, slug)
);

CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category_id UUID REFERENCES public.product_categories(id) ON DELETE SET NULL,
  category_name TEXT NOT NULL DEFAULT 'Uncategorized',
  price NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  currency TEXT NOT NULL DEFAULT 'IDR',
  condition TEXT NOT NULL DEFAULT 'new' CHECK (condition IN ('new', 'like_new', 'used_good', 'used_fair')),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  location TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft', 'out_of_stock', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (owner_id, sku)
);

CREATE INDEX IF NOT EXISTS idx_products_owner_status ON public.products(owner_id, status);
CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.product_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  storage_url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_product_images_product ON public.product_images(product_id);

-- ----------------------------------------------------------------------------
-- 9. PRODUCT ACCOUNTS (Mapping), 10. LISTINGS, 11. LISTING HISTORY
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  mapping_status TEXT NOT NULL DEFAULT 'mapped' CHECK (mapping_status IN ('mapped', 'queued', 'listed', 'paused', 'archived')),
  custom_price NUMERIC(14,2),
  custom_title TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (product_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_product_accounts_product ON public.product_accounts(product_id);
CREATE INDEX IF NOT EXISTS idx_product_accounts_account ON public.product_accounts(account_id);
CREATE TRIGGER trg_product_accounts_updated_at
  BEFORE UPDATE ON public.product_accounts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  product_account_id UUID REFERENCES public.product_accounts(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  currency TEXT NOT NULL DEFAULT 'IDR',
  location TEXT NOT NULL DEFAULT '',
  listing_url TEXT,
  external_listing_id TEXT,
  publishing_mode TEXT NOT NULL DEFAULT 'human_assisted' CHECK (publishing_mode IN ('official_api', 'human_assisted')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'queued', 'awaiting_manual_action', 'published', 'paused', 'archived', 'failed')),
  metric_source TEXT NOT NULL DEFAULT 'manually_recorded' CHECK (metric_source IN ('actual', 'manually_recorded', 'connector_reported', 'estimated')),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_listings_owner_status ON public.listings(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_listings_account ON public.listings(account_id);
CREATE INDEX IF NOT EXISTS idx_listings_product ON public.listings(product_id);
CREATE TRIGGER trg_listings_updated_at
  BEFORE UPDATE ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.listing_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  previous_state JSONB,
  new_state JSONB,
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_listing_history_listing ON public.listing_history(listing_id);

-- ----------------------------------------------------------------------------
-- 12. PUBLISHING JOBS & 13. PUBLISHING LOGS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.publishing_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  job_name TEXT NOT NULL,
  listing_id UUID REFERENCES public.listings(id) ON DELETE CASCADE,
  account_id UUID REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.products(id) ON DELETE CASCADE,
  publishing_mode TEXT NOT NULL DEFAULT 'human_assisted' CHECK (publishing_mode IN ('official_api', 'human_assisted')),
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready_for_manual', 'running', 'completed', 'failed', 'cancelled')),
  requires_manual_action BOOLEAN NOT NULL DEFAULT true,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_publishing_jobs_owner_status ON public.publishing_jobs(owner_id, status, scheduled_for);
CREATE TRIGGER trg_publishing_jobs_updated_at
  BEFORE UPDATE ON public.publishing_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.publishing_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.publishing_jobs(id) ON DELETE CASCADE,
  level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error')),
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_publishing_logs_job ON public.publishing_logs(job_id);

-- ----------------------------------------------------------------------------
-- 14. CHANNELS & 15. CHANNEL CONNECTIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK (code IN ('facebook_marketplace', 'messenger', 'instagram', 'whatsapp', 'manual_inbox')),
  display_name TEXT NOT NULL,
  supports_auto_ingest BOOLEAN NOT NULL DEFAULT false,
  supports_outbound_reply BOOLEAN NOT NULL DEFAULT false,
  cost_tier TEXT NOT NULL DEFAULT 'free' CHECK (cost_tier IN ('free', 'free_quota_then_paid', 'unavailable')),
  notes TEXT NOT NULL DEFAULT ''
);

INSERT INTO public.channels (code, display_name, supports_auto_ingest, supports_outbound_reply, cost_tier, notes)
VALUES
  ('facebook_marketplace', 'Facebook Marketplace', false, false, 'unavailable', 'No public C2C API; operates via Quick Capture + CloakBrowser launch'),
  ('messenger', 'Messenger (Page)', true, true, 'free', 'Free Meta Messenger API for owned Facebook Pages (24h window)'),
  ('instagram', 'Instagram Messaging', true, true, 'free', 'Free IG Messaging API for owned Professional accounts (24h window)'),
  ('whatsapp', 'WhatsApp Cloud', true, true, 'free_quota_then_paid', 'Optional: 1,000 free service replies/mo; marketing/utility billed by Meta'),
  ('manual_inbox', 'Quick Capture / Manual', true, false, 'free', 'Always-on $0 operator message capture and CRM intake')
ON CONFLICT (code) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  supports_auto_ingest = EXCLUDED.supports_auto_ingest,
  supports_outbound_reply = EXCLUDED.supports_outbound_reply,
  cost_tier = EXCLUDED.cost_tier,
  notes = EXCLUDED.notes;

CREATE TABLE IF NOT EXISTS public.channel_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  channel_id UUID NOT NULL REFERENCES public.channels(id) ON DELETE CASCADE,
  connector_mode TEXT NOT NULL DEFAULT 'manual_capture' CHECK (connector_mode IN ('official_free_api', 'manual_capture', 'unavailable')),
  connection_status TEXT NOT NULL DEFAULT 'manual_only' CHECK (connection_status IN ('connected', 'manual_only', 'unavailable', 'error')),
  last_sync_at TIMESTAMPTZ,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (account_id, channel_id)
);

CREATE TRIGGER trg_channel_connections_updated_at
  BEFORE UPDATE ON public.channel_connections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 16. CUSTOMERS, 17. CONVERSATIONS, 18. MESSAGES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  social_handle TEXT,
  location TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_customers_owner ON public.customers(owner_id);
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  channel_id UUID REFERENCES public.channels(id) ON DELETE SET NULL,
  channel_code TEXT NOT NULL DEFAULT 'facebook_marketplace',
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  listing_id UUID REFERENCES public.listings(id) ON DELETE SET NULL,
  external_thread_id TEXT,
  subject TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'archived')),
  unread_count INTEGER NOT NULL DEFAULT 1 CHECK (unread_count >= 0),
  assigned_operator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_message_preview TEXT,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  original_url TEXT,
  data_source TEXT NOT NULL DEFAULT 'manual_capture' CHECK (data_source IN ('official_api', 'manual_capture', 'csv_import')),
  internal_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_conversations_owner_last ON public.conversations(owner_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_account ON public.conversations(account_id);
CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  channel_code TEXT NOT NULL DEFAULT 'facebook_marketplace',
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  external_message_id TEXT,
  dedup_hash TEXT UNIQUE,
  direction TEXT NOT NULL DEFAULT 'incoming' CHECK (direction IN ('incoming', 'outgoing', 'internal_note')),
  message_text TEXT NOT NULL,
  attachment_url TEXT,
  data_source TEXT NOT NULL DEFAULT 'manual_capture' CHECK (data_source IN ('official_api', 'manual_capture', 'csv_import')),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'sent', 'logged_locally', 'failed')),
  event_received_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  db_inserted_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON public.messages(conversation_id, sent_at ASC);

-- ----------------------------------------------------------------------------
-- 19. LEADS, 20. LEAD ACTIVITIES, 21. FOLLOW-UP TASKS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  account_id UUID REFERENCES public.social_accounts(id) ON DELETE SET NULL,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  channel_code TEXT NOT NULL DEFAULT 'facebook_marketplace',
  title TEXT NOT NULL,
  contact_info TEXT,
  lead_value NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (lead_value >= 0),
  currency TEXT NOT NULL DEFAULT 'IDR',
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'contacted', 'interested', 'negotiation', 'follow_up', 'won', 'lost')),
  assigned_operator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  first_contact_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  last_contact_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  next_follow_up_at TIMESTAMPTZ,
  notes TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  metric_source TEXT NOT NULL DEFAULT 'manually_recorded' CHECK (metric_source IN ('actual', 'manually_recorded', 'connector_reported', 'estimated')),
  won_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_leads_owner_stage ON public.leads(owner_id, stage);
CREATE INDEX IF NOT EXISTS idx_leads_product ON public.leads(product_id);
CREATE INDEX IF NOT EXISTS idx_leads_account ON public.leads(account_id);
CREATE TRIGGER trg_leads_updated_at
  BEFORE UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL,
  description TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_lead_activities_lead ON public.lead_activities(lead_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.follow_up_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.leads(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  account_id UUID REFERENCES public.social_accounts(id) ON DELETE SET NULL,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'snoozed', 'cancelled')),
  assigned_to UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_owner_due ON public.follow_up_tasks(owner_id, status, due_at);
CREATE TRIGGER trg_follow_up_tasks_updated_at
  BEFORE UPDATE ON public.follow_up_tasks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 22. NOTIFICATION SUBSCRIPTIONS & 23. NOTIFICATIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('incoming_message', 'new_lead', 'follow_up_due', 'publishing_task', 'account_status', 'system_alert')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  entity_type TEXT,
  entity_id UUID,
  is_read BOOLEAN NOT NULL DEFAULT false,
  dispatched_at TIMESTAMPTZ DEFAULT timezone('utc', now()),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_notifications_owner_unread ON public.notifications(owner_id, is_read, created_at DESC);

-- ----------------------------------------------------------------------------
-- 24. ACTIVITY LOGS, 25. SYSTEM SETTINGS, 26. INTEGRATION EVENTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_owner ON public.activity_logs(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.system_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  setting_key TEXT NOT NULL,
  setting_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (owner_id, setting_key)
);

CREATE TRIGGER trg_system_settings_updated_at
  BEFORE UPDATE ON public.system_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.integration_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  event_name TEXT NOT NULL,
  dedup_key TEXT UNIQUE,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'duplicate', 'failed')),
  event_received_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  db_inserted_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  dashboard_ack_at TIMESTAMPTZ,
  notification_dispatched_at TIMESTAMPTZ,
  latency_ms INTEGER,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_integration_events_owner_time ON public.integration_events(owner_id, event_received_at DESC);

-- ----------------------------------------------------------------------------
-- ROW LEVEL SECURITY (RLS) ON ALL 26 TABLES
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.browser_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.publishing_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.publishing_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follow_up_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_events ENABLE ROW LEVEL SECURITY;

-- Profiles policy (id = auth.uid())
DROP POLICY IF EXISTS "profiles_self_select" ON public.profiles;
DROP POLICY IF EXISTS "profiles_self_update" ON public.profiles;
DROP POLICY IF EXISTS "profiles_self_insert" ON public.profiles;
CREATE POLICY "profiles_self_select" ON public.profiles FOR SELECT USING (id = auth.uid());
CREATE POLICY "profiles_self_insert" ON public.profiles FOR INSERT WITH CHECK (id = auth.uid());
CREATE POLICY "profiles_self_update" ON public.profiles FOR UPDATE USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- Channels catalog policy (public read-only)
DROP POLICY IF EXISTS "channels_read_all" ON public.channels;
CREATE POLICY "channels_read_all" ON public.channels FOR SELECT USING (true);

-- Standard owner_id = auth.uid() policies for all tenant-owned operational tables
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'browser_profiles',
    'social_accounts',
    'account_groups',
    'account_group_members',
    'product_categories',
    'products',
    'product_images',
    'product_accounts',
    'listings',
    'listing_history',
    'publishing_jobs',
    'publishing_logs',
    'channel_connections',
    'customers',
    'conversations',
    'messages',
    'leads',
    'lead_activities',
    'follow_up_tasks',
    'notification_subscriptions',
    'notifications',
    'activity_logs',
    'system_settings',
    'integration_events'
  ])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "%s_owner_all" ON public.%I;', t, t);
    EXECUTE format(
      'CREATE POLICY "%s_owner_all" ON public.%I FOR ALL USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());',
      t, t
    );
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- SUPABASE REALTIME PUBLICATION
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  rt TEXT;
BEGIN
  FOR rt IN SELECT unnest(ARRAY[
    'browser_profiles',
    'social_accounts',
    'products',
    'product_accounts',
    'listings',
    'publishing_jobs',
    'conversations',
    'messages',
    'leads',
    'follow_up_tasks',
    'notifications',
    'integration_events',
    'activity_logs'
  ])
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = rt
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', rt);
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- PG_CRON SCHEDULER (Zero-Cost Automation & Honest Manual Reminders)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_scheduled_operations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  processed_count INTEGER := 0;
  job_rec RECORD;
  task_rec RECORD;
BEGIN
  -- 1. Advance due human-assisted jobs to ready_for_manual & notify operator (never claim auto-published!)
  FOR job_rec IN
    SELECT id, owner_id, job_name, listing_id, account_id, product_id
    FROM public.publishing_jobs
    WHERE status = 'pending'
      AND scheduled_for <= timezone('utc', now())
    LIMIT 50
  LOOP
    UPDATE public.publishing_jobs
    SET status = 'ready_for_manual',
        updated_at = timezone('utc', now())
    WHERE id = job_rec.id;

    UPDATE public.listings
    SET status = 'awaiting_manual_action',
        updated_at = timezone('utc', now())
    WHERE id = job_rec.listing_id AND status IN ('draft', 'ready', 'queued');

    INSERT INTO public.publishing_logs (owner_id, job_id, level, message, metadata)
    VALUES (
      job_rec.owner_id,
      job_rec.id,
      'info',
      'Scheduled time reached: queued for human-assisted browser publication.',
      jsonb_build_object('listing_id', job_rec.listing_id, 'account_id', job_rec.account_id)
    );

    INSERT INTO public.notifications (owner_id, event_type, title, body, entity_type, entity_id)
    VALUES (
      job_rec.owner_id,
      'publishing_task',
      'Publishing Task Ready',
      'Scheduled listing "' || job_rec.job_name || '" is ready for browser confirmation.',
      'publishing_job',
      job_rec.id
    );

    processed_count := processed_count + 1;
  END LOOP;

  -- 2. Emit follow-up due notifications once per pending due task
  FOR task_rec IN
    SELECT ft.id, ft.owner_id, ft.title, ft.due_at
    FROM public.follow_up_tasks ft
    WHERE ft.status = 'pending'
      AND ft.due_at <= timezone('utc', now())
      AND NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.entity_type = 'follow_up_task' AND n.entity_id = ft.id AND n.event_type = 'follow_up_due'
      )
    LIMIT 50
  LOOP
    INSERT INTO public.notifications (owner_id, event_type, title, body, entity_type, entity_id)
    VALUES (
      task_rec.owner_id,
      'follow_up_due',
      'Follow-up Due',
      'Follow-up reminder: ' || task_rec.title,
      'follow_up_task',
      task_rec.id
    );
    processed_count := processed_count + 1;
  END LOOP;

  RETURN processed_count;
END;
$$;

-- Schedule every 5 minutes on Supabase Free pg_cron
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('omni_process_scheduled_operations')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'omni_process_scheduled_operations');

    PERFORM cron.schedule(
      'omni_process_scheduled_operations',
      '*/5 * * * *',
      'SELECT public.process_scheduled_operations();'
    );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- POSTGREST GRANTS (Required when migrating directly via pg)
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON public.channels TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated, service_role;

