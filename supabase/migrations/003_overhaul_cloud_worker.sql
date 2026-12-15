-- ============================================================================
-- OMNI MARKETPLACE COMMAND CENTER
-- Migration 003: Remove Dummy Seeder, Clean Workspace, Add Cloud Worker Tables
-- ============================================================================

-- 1. Remove sample dummy seeder RPC permanently
DROP FUNCTION IF EXISTS public.seed_sample_workspace();

-- 2. Clean all dummy data from hrga.sfrd@gmail.com workspace (start 100% clean)
DO $$
DECLARE
  v_target_uid UUID;
BEGIN
  SELECT id INTO v_target_uid FROM auth.users WHERE email = 'hrga.sfrd@gmail.com' LIMIT 1;
  IF v_target_uid IS NOT NULL THEN
    DELETE FROM public.activity_logs WHERE owner_id = v_target_uid;
    DELETE FROM public.integration_events WHERE owner_id = v_target_uid;
    DELETE FROM public.notifications WHERE owner_id = v_target_uid;
    DELETE FROM public.follow_up_tasks WHERE owner_id = v_target_uid;
    DELETE FROM public.lead_activities WHERE owner_id = v_target_uid;
    DELETE FROM public.leads WHERE owner_id = v_target_uid;
    DELETE FROM public.messages WHERE owner_id = v_target_uid;
    DELETE FROM public.conversations WHERE owner_id = v_target_uid;
    DELETE FROM public.customers WHERE owner_id = v_target_uid;
    DELETE FROM public.publishing_logs WHERE owner_id = v_target_uid;
    DELETE FROM public.publishing_jobs WHERE owner_id = v_target_uid;
    DELETE FROM public.listing_history WHERE owner_id = v_target_uid;
    DELETE FROM public.listings WHERE owner_id = v_target_uid;
    DELETE FROM public.product_accounts WHERE owner_id = v_target_uid;
    DELETE FROM public.product_images WHERE owner_id = v_target_uid;
    DELETE FROM public.products WHERE owner_id = v_target_uid;
    DELETE FROM public.account_group_members WHERE owner_id = v_target_uid;
    DELETE FROM public.account_groups WHERE owner_id = v_target_uid;
    DELETE FROM public.social_accounts WHERE owner_id = v_target_uid;
    DELETE FROM public.browser_profiles WHERE owner_id = v_target_uid;
  END IF;
END $$;

-- 3. Expand social_accounts session_status for real remote browser login states
ALTER TABLE public.social_accounts
  DROP CONSTRAINT IF EXISTS social_accounts_session_status_check;

ALTER TABLE public.social_accounts
  ADD CONSTRAINT social_accounts_session_status_check
  CHECK (session_status IN ('active', 'needs_login', 'unverified', 'logged_out', 'checkpoint', 'unknown'));

ALTER TABLE public.social_accounts
  ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS novnc_active BOOLEAN NOT NULL DEFAULT false;

-- 4. Expand listings & publishing_jobs for real Cloud Worker upload progress & proof
ALTER TABLE public.listings
  DROP CONSTRAINT IF EXISTS listings_status_check;

ALTER TABLE public.listings
  ADD CONSTRAINT listings_status_check
  CHECK (status IN (
    'draft', 'ready', 'queued', 'uploading', 'needs_user_action',
    'awaiting_manual_action', 'published', 'paused', 'archived', 'failed'
  ));

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS proof_screenshot_url TEXT,
  ADD COLUMN IF NOT EXISTS worker_status_detail TEXT;

ALTER TABLE public.publishing_jobs
  DROP CONSTRAINT IF EXISTS publishing_jobs_status_check;

ALTER TABLE public.publishing_jobs
  ADD CONSTRAINT publishing_jobs_status_check
  CHECK (status IN (
    'pending', 'running', 'filling_form', 'needs_captcha',
    'ready_for_manual', 'completed', 'failed', 'cancelled'
  ));

ALTER TABLE public.publishing_jobs
  ADD COLUMN IF NOT EXISTS progress_step TEXT NOT NULL DEFAULT 'Menunggu',
  ADD COLUMN IF NOT EXISTS screenshot_url TEXT,
  ADD COLUMN IF NOT EXISTS listing_url TEXT;

-- 5. Deduplication index on conversations by external_thread_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_unique_thread
  ON public.conversations(owner_id, account_id, external_thread_id)
  WHERE external_thread_id IS NOT NULL;

-- 6. Outbound message queue for real-time replies from dashboard -> Facebook Messenger/Marketplace
CREATE TABLE IF NOT EXISTS public.outbound_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  external_thread_id TEXT,
  message_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  error_message TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_outbound_messages_owner_status
  ON public.outbound_messages(owner_id, status, created_at ASC);

DROP TRIGGER IF EXISTS trg_outbound_messages_updated_at ON public.outbound_messages;
CREATE TRIGGER trg_outbound_messages_updated_at
  BEFORE UPDATE ON public.outbound_messages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.outbound_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "outbound_messages_owner_all" ON public.outbound_messages;
CREATE POLICY "outbound_messages_owner_all"
  ON public.outbound_messages
  FOR ALL
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'outbound_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.outbound_messages;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'customers'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.customers;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'product_images'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.product_images;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.outbound_messages TO authenticated, service_role;

-- 7. Ensure Supabase Storage buckets & policies for product-images and listing-proofs
INSERT INTO storage.buckets (id, name, public)
VALUES ('product-images', 'product-images', true)
ON CONFLICT (id) DO UPDATE SET public = true;

INSERT INTO storage.buckets (id, name, public)
VALUES ('listing-proofs', 'listing-proofs', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "product_images_public_read" ON storage.objects;
CREATE POLICY "product_images_public_read"
  ON storage.objects FOR SELECT
  USING (bucket_id IN ('product-images', 'listing-proofs'));

DROP POLICY IF EXISTS "product_images_auth_insert" ON storage.objects;
CREATE POLICY "product_images_auth_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id IN ('product-images', 'listing-proofs')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "product_images_auth_update" ON storage.objects;
CREATE POLICY "product_images_auth_update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id IN ('product-images', 'listing-proofs')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "product_images_auth_delete" ON storage.objects;
CREATE POLICY "product_images_auth_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id IN ('product-images', 'listing-proofs')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
