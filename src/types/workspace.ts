export type MainMenu = 'accounts' | 'products' | 'queue' | 'inbox';

export interface ProfileRow {
  id: string;
  email: string | null;
  full_name: string;
  role: 'admin' | 'operator' | 'viewer';
  avatar_url: string | null;
}

export interface SocialAccountRow {
  id: string;
  owner_id: string;
  account_name: string;
  account_label: string | null;
  platform: 'facebook_marketplace' | 'facebook_page' | 'instagram' | 'whatsapp';
  account_status: 'active' | 'paused' | 'needs_verification' | 'restricted' | 'archived';
  session_status: 'active' | 'needs_login' | 'unverified' | 'logged_out' | 'checkpoint' | 'unknown';
  last_manually_verified_at: string | null;
  last_checked_at: string | null;
  novnc_active?: boolean;
  has_saved_cookies?: boolean;
  cookies_updated_at?: string | null;
  login_method?: 'browser' | 'cookies';
  location: string | null;
  notes: string | null;
  proxy_url?: string | null;
  proxy_mode?: 'auto' | 'manual' | 'direct';
  proxy_country?: string | null;
  proxy_exit_ip?: string | null;
  proxy_isp?: string | null;
  proxy_is_residential?: boolean;
  proxy_timezone?: string | null;
  proxy_locale?: string | null;
  proxy_latency_ms?: number | null;
  proxy_last_checked_at?: string | null;
  browser_engine?: 'auto' | 'cloakbrowser' | 'patchright';
  fingerprint_seed?: number | null;
  safe_mode?: boolean;
  daily_publish_limit?: number;
  cooldown_until?: string | null;
  created_at: string;
}

export interface ProductRow {
  id: string;
  owner_id: string;
  sku: string;
  name: string;
  description: string;
  category_name: string;
  price: number;
  currency: string;
  condition: 'new' | 'like_new' | 'used_good' | 'used_fair';
  quantity: number;
  location: string;
  attributes?: Record<string, string> | null;
  status: 'active' | 'draft' | 'out_of_stock' | 'archived';
  created_at: string;
  updated_at: string;
}

export interface ProductImageRow {
  id: string;
  product_id: string;
  storage_url: string;
  sort_order: number;
  is_primary: boolean;
}

export interface ListingRow {
  id: string;
  product_id: string;
  account_id: string;
  title: string;
  description: string;
  price: number;
  currency: string;
  location: string;
  attributes?: Record<string, string> | null;
  listing_url: string | null;
  proof_screenshot_url?: string | null;
  worker_status_detail?: string | null;
  status:
    | 'draft'
    | 'ready'
    | 'queued'
    | 'uploading'
    | 'needs_user_action'
    | 'awaiting_manual_action'
    | 'published'
    | 'paused'
    | 'archived'
    | 'failed';
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublishingJobRow {
  id: string;
  job_name: string;
  listing_id: string | null;
  account_id: string | null;
  product_id: string | null;
  scheduled_for: string;
  status:
    | 'pending'
    | 'running'
    | 'filling_form'
    | 'needs_captcha'
    | 'ready_for_manual'
    | 'completed'
    | 'failed'
    | 'cancelled';
  progress_step?: string;
  screenshot_url?: string | null;
  listing_url?: string | null;
  error_message: string | null;
  created_at: string;
  updated_at?: string;
}

export interface CustomerRow {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  location: string | null;
}

export interface ConversationRow {
  id: string;
  account_id: string;
  channel_code: string;
  customer_id: string;
  product_id: string | null;
  listing_id: string | null;
  external_thread_id?: string | null;
  status: 'open' | 'pending' | 'resolved' | 'archived';
  unread_count: number;
  last_message_preview: string | null;
  last_message_at: string;
  original_url: string | null;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  account_id: string;
  channel_code: string;
  customer_id: string | null;
  product_id: string | null;
  direction: 'incoming' | 'outgoing' | 'internal_note';
  message_text: string;
  status: 'received' | 'sent' | 'logged_locally' | 'failed';
  sent_at: string;
}

export interface OutboundMessageRow {
  id: string;
  conversation_id: string;
  account_id: string;
  message_id: string | null;
  recipient_name: string;
  external_thread_id: string | null;
  message_text: string;
  status: 'queued' | 'sending' | 'sent' | 'failed';
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
}
