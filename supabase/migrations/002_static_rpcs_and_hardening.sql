-- ============================================================================
-- OMNI MARKETPLACE COMMAND CENTER
-- Migration 002: Static-Host RPCs for GitHub Pages (Zero Express Dependency)
-- ============================================================================

-- 1. Live Storage & Quota Telemetry RPC
CREATE OR REPLACE FUNCTION public.get_workspace_storage_stats()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_db_bytes BIGINT := 0;
  v_accounts INT := 0;
  v_profiles INT := 0;
  v_products INT := 0;
  v_listings INT := 0;
  v_conversations INT := 0;
  v_messages INT := 0;
  v_leads INT := 0;
  v_follow_ups INT := 0;
  v_events INT := 0;
  v_cron JSONB := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT pg_database_size(current_database())::bigint INTO v_db_bytes;

  SELECT count(*)::int INTO v_accounts FROM public.social_accounts WHERE owner_id = v_uid;
  SELECT count(*)::int INTO v_profiles FROM public.browser_profiles WHERE owner_id = v_uid;
  SELECT count(*)::int INTO v_products FROM public.products WHERE owner_id = v_uid;
  SELECT count(*)::int INTO v_listings FROM public.listings WHERE owner_id = v_uid;
  SELECT count(*)::int INTO v_conversations FROM public.conversations WHERE owner_id = v_uid;
  SELECT count(*)::int INTO v_messages FROM public.messages WHERE owner_id = v_uid;
  SELECT count(*)::int INTO v_leads FROM public.leads WHERE owner_id = v_uid;
  SELECT count(*)::int INTO v_follow_ups FROM public.follow_up_tasks WHERE owner_id = v_uid;
  SELECT count(*)::int INTO v_events FROM public.integration_events WHERE owner_id = v_uid;

  SELECT jsonb_build_object(
    'jobname', jobname,
    'schedule', schedule,
    'active', active
  )
  INTO v_cron
  FROM cron.job
  WHERE jobname = 'omni_process_scheduled_operations'
  LIMIT 1;

  RETURN jsonb_build_object(
    'dbBytes', v_db_bytes,
    'freeQuotaBytes', 524288000,
    'counts', jsonb_build_object(
      'accounts', v_accounts,
      'profiles', v_profiles,
      'products', v_products,
      'listings', v_listings,
      'conversations', v_conversations,
      'messages', v_messages,
      'leads', v_leads,
      'follow_ups', v_follow_ups,
      'events', v_events
    ),
    'cronJob', v_cron
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_workspace_storage_stats() TO authenticated;

-- 2. On-Demand Scheduled Operations Trigger RPC
CREATE OR REPLACE FUNCTION public.run_scheduled_operations_now()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_processed INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT public.process_scheduled_operations() INTO v_processed;

  RETURN jsonb_build_object(
    'processed', COALESCE(v_processed, 0),
    'ranAt', timezone('utc', now())
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.run_scheduled_operations_now() TO authenticated;

-- 3. Sample Operational Dataset Seeder RPC (Idempotent, Owner-Scoped)
CREATE OR REPLACE FUNCTION public.seed_sample_workspace()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_existing INT := 0;
  v_now TIMESTAMPTZ := timezone('utc', now());
  p1 UUID; p2 UUID; p3 UUID;
  a1 UUID; a2 UUID; a3 UUID;
  grp UUID;
  pr1 UUID; pr2 UUID; pr3 UUID;
  l1 UUID; l2 UUID; l3 UUID;
  c1 UUID; c2 UUID;
  cv1 UUID; cv2 UUID;
  ld1 UUID; ld2 UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT count(*)::int INTO v_existing FROM public.social_accounts WHERE owner_id = v_uid;
  IF v_existing > 0 THEN
    RETURN jsonb_build_object('seeded', false, 'message', 'Workspace already contains accounts.');
  END IF;

  INSERT INTO public.browser_profiles (owner_id, name, adapter_type, external_profile_id, proxy_type, connection_status, notes)
  VALUES (v_uid, 'Cloak-JKT-01', 'cloak', 'cb_prof_jkt_01', 'direct', 'direct', 'Main Jakarta Marketplace profile (login directly inside CloakBrowser)')
  ON CONFLICT (owner_id, name) DO UPDATE SET updated_at = v_now
  RETURNING id INTO p1;

  INSERT INTO public.browser_profiles (owner_id, name, adapter_type, external_profile_id, proxy_type, connection_status, notes)
  VALUES (v_uid, 'Cloak-BDG-02', 'cloak', 'cb_prof_bdg_02', 'direct', 'direct', 'Bandung branch Marketplace profile')
  ON CONFLICT (owner_id, name) DO UPDATE SET updated_at = v_now
  RETURNING id INTO p2;

  INSERT INTO public.browser_profiles (owner_id, name, adapter_type, user_data_dir, proxy_type, connection_status, notes)
  VALUES (v_uid, 'Container-SBY-03', 'generic', '~/.omni-browser-profiles/sby-03', 'direct', 'direct', 'Isolated Chromium/Docker container profile')
  ON CONFLICT (owner_id, name) DO UPDATE SET updated_at = v_now
  RETURNING id INTO p3;

  INSERT INTO public.social_accounts (owner_id, account_name, account_label, platform, browser_profile_id, account_status, session_status, last_manually_verified_at, location, notes)
  VALUES (v_uid, 'Studio Gear Jakarta', 'Primary Store', 'facebook_marketplace', p1, 'active', 'active', v_now, 'Jakarta Selatan', 'Akun utama penjualan kursi & kamera')
  RETURNING id INTO a1;

  INSERT INTO public.social_accounts (owner_id, account_name, account_label, platform, browser_profile_id, account_status, session_status, location, notes)
  VALUES (v_uid, 'Kopi & Home Bandung', 'Branch BDG', 'facebook_marketplace', p2, 'active', 'unverified', 'Bandung', 'Fokus mesin espresso & home appliances')
  RETURNING id INTO a2;

  INSERT INTO public.social_accounts (owner_id, account_name, account_label, platform, browser_profile_id, account_status, session_status, last_manually_verified_at, location, notes)
  VALUES (v_uid, 'Studio Gear Page', 'FB Page Inbox', 'facebook_page', p3, 'active', 'active', v_now, 'Surabaya', 'Halaman resmi pendukung Messenger API gratis')
  RETURNING id INTO a3;

  INSERT INTO public.account_groups (owner_id, name, group_type, description)
  VALUES (v_uid, 'Electronics & Home Studio', 'brand', 'Primary catalog distribution group')
  ON CONFLICT (owner_id, name) DO UPDATE SET description = EXCLUDED.description
  RETURNING id INTO grp;

  INSERT INTO public.account_group_members (owner_id, group_id, account_id)
  VALUES (v_uid, grp, a1), (v_uid, grp, a2), (v_uid, grp, a3)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.products (owner_id, sku, name, description, category_name, price, currency, condition, quantity, location, status)
  VALUES (v_uid, 'CHR-ERGO-01', 'Ergonomic Mesh Office Chair Pro', 'Kursi kerja ergonomis mesh breathable dengan lumbar support adjustable dan armrest 3D.', 'Office Furniture', 2450000, 'IDR', 'like_new', 6, 'Jakarta Selatan', 'active')
  ON CONFLICT (owner_id, sku) DO UPDATE SET updated_at = v_now
  RETURNING id INTO pr1;

  INSERT INTO public.products (owner_id, sku, name, description, category_name, price, currency, condition, quantity, location, status)
  VALUES (v_uid, 'CAM-XT4-KIT', 'Mirrorless Camera Kit 35mm f/1.4', 'Body silver-black mulus terawat lengkap dengan lensa 35mm prime dan strap kulit.', 'Cameras & Optics', 16500000, 'IDR', 'used_good', 2, 'Jakarta Selatan', 'active')
  ON CONFLICT (owner_id, sku) DO UPDATE SET updated_at = v_now
  RETURNING id INTO pr2;

  INSERT INTO public.products (owner_id, sku, name, description, category_name, price, currency, condition, quantity, location, status)
  VALUES (v_uid, 'ESP-PRO-88', 'Stainless Home Espresso Machine', 'Mesin espresso dual-gauge stainless steel lengkap portafilter walnut dan tamper.', 'Home Appliances', 9800000, 'IDR', 'new', 4, 'Bandung', 'active')
  ON CONFLICT (owner_id, sku) DO UPDATE SET updated_at = v_now
  RETURNING id INTO pr3;

  INSERT INTO public.product_images (owner_id, product_id, storage_url, is_primary, sort_order)
  VALUES
    (v_uid, pr1, 'assets/sample/chair.jpg', true, 0),
    (v_uid, pr2, 'assets/sample/camera.jpg', true, 0),
    (v_uid, pr3, 'assets/sample/espresso.jpg', true, 0);

  INSERT INTO public.product_accounts (owner_id, product_id, account_id, mapping_status)
  VALUES
    (v_uid, pr1, a1, 'listed'),
    (v_uid, pr1, a2, 'queued'),
    (v_uid, pr2, a1, 'listed'),
    (v_uid, pr3, a2, 'listed')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.listings (owner_id, product_id, account_id, title, description, price, currency, location, publishing_mode, status, metric_source, published_at)
  VALUES (v_uid, pr1, a1, 'Ergonomic Mesh Office Chair Pro - Jakarta Selatan', 'Kursi kerja ergonomis mesh breathable dengan lumbar support adjustable dan armrest 3D.', 2450000, 'IDR', 'Jakarta Selatan', 'human_assisted', 'published', 'manually_recorded', v_now)
  RETURNING id INTO l1;

  INSERT INTO public.listings (owner_id, product_id, account_id, title, description, price, currency, location, publishing_mode, status, metric_source)
  VALUES (v_uid, pr1, a2, 'Kursi Kerja Ergonomis Mesh - Bandung', 'Kursi kerja ergonomis mesh breathable dengan lumbar support adjustable dan armrest 3D.', 2550000, 'IDR', 'Bandung', 'human_assisted', 'awaiting_manual_action', 'manually_recorded')
  RETURNING id INTO l2;

  INSERT INTO public.listings (owner_id, product_id, account_id, title, description, price, currency, location, publishing_mode, status, metric_source, published_at)
  VALUES (v_uid, pr3, a2, 'Stainless Home Espresso Machine Baru - Bandung', 'Mesin espresso dual-gauge stainless steel lengkap portafilter walnut dan tamper.', 9800000, 'IDR', 'Bandung', 'human_assisted', 'published', 'manually_recorded', v_now)
  RETURNING id INTO l3;

  INSERT INTO public.publishing_jobs (owner_id, job_name, listing_id, account_id, product_id, publishing_mode, scheduled_for, status, requires_manual_action)
  VALUES (v_uid, 'Publish Kursi Kerja ke Akun Bandung', l2, a2, pr1, 'human_assisted', v_now + interval '1 hour', 'ready_for_manual', true);

  INSERT INTO public.customers (owner_id, full_name, phone, location)
  VALUES (v_uid, 'Andi Wijaya', '0812-8890-1122', 'Kemang, Jakarta')
  RETURNING id INTO c1;

  INSERT INTO public.customers (owner_id, full_name, phone, location)
  VALUES (v_uid, 'Sinta Lestari', '0813-4421-9087', 'Dago, Bandung')
  RETURNING id INTO c2;

  INSERT INTO public.conversations (owner_id, account_id, channel_code, customer_id, product_id, status, unread_count, last_message_preview, last_message_at, original_url, data_source)
  VALUES (v_uid, a1, 'facebook_marketplace', c1, pr1, 'open', 1, 'Halo kak, kursi mesh hitam masih ready? Bisa COD hari ini?', v_now, 'https://www.facebook.com/marketplace/inbox', 'manual_capture')
  RETURNING id INTO cv1;

  INSERT INTO public.conversations (owner_id, account_id, channel_code, customer_id, product_id, status, unread_count, last_message_preview, last_message_at, original_url, data_source)
  VALUES (v_uid, a2, 'facebook_marketplace', c2, pr3, 'open', 0, 'Mesin espresso garansinya berapa lama ya?', v_now, 'https://www.facebook.com/marketplace/inbox', 'manual_capture')
  RETURNING id INTO cv2;

  INSERT INTO public.messages (owner_id, conversation_id, account_id, channel_code, customer_id, product_id, direction, message_text, data_source, status, event_received_at, db_inserted_at, sent_at)
  VALUES
    (v_uid, cv1, a1, 'facebook_marketplace', c1, pr1, 'incoming', 'Halo kak, kursi mesh hitam masih ready? Bisa COD hari ini?', 'manual_capture', 'received', v_now, v_now, v_now),
    (v_uid, cv2, a2, 'facebook_marketplace', c2, pr3, 'incoming', 'Mesin espresso garansinya berapa lama ya?', 'manual_capture', 'received', v_now, v_now, v_now);

  INSERT INTO public.leads (owner_id, customer_id, conversation_id, account_id, product_id, channel_code, title, contact_info, lead_value, currency, stage, next_follow_up_at, metric_source)
  VALUES (v_uid, c1, cv1, a1, pr1, 'facebook_marketplace', 'Andi Wijaya — Ergonomic Mesh Chair', '0812-8890-1122', 2450000, 'IDR', 'negotiation', v_now + interval '2 hours', 'estimated')
  RETURNING id INTO ld1;

  INSERT INTO public.leads (owner_id, customer_id, conversation_id, account_id, product_id, channel_code, title, contact_info, lead_value, currency, stage, metric_source, won_at)
  VALUES (v_uid, c2, cv2, a2, pr3, 'facebook_marketplace', 'Sinta Lestari — Espresso Machine', '0813-4421-9087', 9800000, 'IDR', 'won', 'manually_recorded', v_now)
  RETURNING id INTO ld2;

  INSERT INTO public.follow_up_tasks (owner_id, lead_id, conversation_id, account_id, product_id, title, due_at, priority, status)
  VALUES (v_uid, ld1, cv1, a1, pr1, 'Konfirmasi jadwal COD Kemang dengan Andi Wijaya', v_now + interval '2 hours', 'high', 'pending');

  INSERT INTO public.activity_logs (owner_id, actor_id, action, entity_type, details)
  VALUES (v_uid, v_uid, 'workspace.seeded', 'workspace', jsonb_build_object('accounts', 3, 'products', 3));

  RETURN jsonb_build_object('seeded', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.seed_sample_workspace() TO authenticated;
