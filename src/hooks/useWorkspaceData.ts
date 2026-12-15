import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type {
  ConversationRow,
  CustomerRow,
  ListingRow,
  MessageRow,
  OutboundMessageRow,
  ProductImageRow,
  ProductRow,
  ProfileRow,
  PublishingJobRow,
  SocialAccountRow,
} from '../types/workspace';

export interface WorkspaceData {
  profile: ProfileRow | null;
  accounts: SocialAccountRow[];
  products: ProductRow[];
  productImages: ProductImageRow[];
  listings: ListingRow[];
  publishingJobs: PublishingJobRow[];
  customers: CustomerRow[];
  conversations: ConversationRow[];
  messages: MessageRow[];
  outboundMessages: OutboundMessageRow[];
}

const EMPTY_DATA: WorkspaceData = {
  profile: null,
  accounts: [],
  products: [],
  productImages: [],
  listings: [],
  publishingJobs: [],
  customers: [],
  conversations: [],
  messages: [],
  outboundMessages: [],
};

function playIncomingChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
  } catch {
    // Audio playback blocked before user gesture
  }
}

export interface IncomingToast {
  id: string;
  sender: string;
  preview: string;
}

export function useWorkspaceData(session: Session | null) {
  const [data, setData] = useState<WorkspaceData>(EMPTY_DATA);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [incomingToast, setIncomingToast] = useState<IncomingToast | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);

  const userId = session?.user?.id ?? null;
  const accessToken = session?.access_token ?? null;

  const fetchAll = useCallback(
    async (silent = false) => {
      if (!userId) {
        setData(EMPTY_DATA);
        return;
      }
      if (!silent) {
        setLoading(true);
      }
      setError(null);
      try {
        const [
          profileRes,
          accRes,
          prodRes,
          imgRes,
          listRes,
          jobsRes,
          custRes,
          convRes,
          msgRes,
          outRes,
        ] = await Promise.all([
          supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
          supabase.from('social_accounts').select('*').order('created_at', { ascending: true }),
          supabase.from('products').select('*').order('updated_at', { ascending: false }),
          supabase.from('product_images').select('*').order('sort_order', { ascending: true }),
          supabase.from('listings').select('*').order('updated_at', { ascending: false }),
          supabase.from('publishing_jobs').select('*').order('created_at', { ascending: false }).limit(100),
          supabase.from('customers').select('*').order('created_at', { ascending: false }),
          supabase.from('conversations').select('*').order('last_message_at', { ascending: false }),
          supabase.from('messages').select('*').order('sent_at', { ascending: true }).limit(500),
          supabase.from('outbound_messages').select('*').order('created_at', { ascending: true }).limit(200),
        ]);

        const firstError = [
          profileRes.error,
          accRes.error,
          prodRes.error,
          listRes.error,
          jobsRes.error,
          convRes.error,
          msgRes.error,
        ].find(Boolean);

        if (firstError) throw firstError;

        setData({
          profile: (profileRes.data as ProfileRow | null) || null,
          accounts: (accRes.data as SocialAccountRow[]) || [],
          products: (prodRes.data as ProductRow[]) || [],
          productImages: (imgRes.data as ProductImageRow[]) || [],
          listings: (listRes.data as ListingRow[]) || [],
          publishingJobs: (jobsRes.data as PublishingJobRow[]) || [],
          customers: (custRes.data as CustomerRow[]) || [],
          conversations: (convRes.data as ConversationRow[]) || [],
          messages: (msgRes.data as MessageRow[]) || [],
          outboundMessages: (outRes.data as OutboundMessageRow[]) || [],
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal memuat data dari Supabase');
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [userId]
  );

  useEffect(() => {
    fetchAll(false);
  }, [fetchAll]);

  useEffect(() => {
    if (accessToken) {
      supabase.realtime.setAuth(accessToken);
    }
  }, [accessToken]);

  useEffect(() => {
    if (!userId) return;

    let timer: number | undefined;
    const debouncedRefresh = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        fetchAll(true);
      }, 120);
    };

    const channel = supabase
      .channel(`workspace-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'social_accounts' }, debouncedRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, debouncedRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'product_images' }, debouncedRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'listings' }, debouncedRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'publishing_jobs' }, debouncedRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customers' }, debouncedRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, debouncedRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'outbound_messages' }, debouncedRefresh)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => {
          const msg = payload.new as MessageRow;
          if (msg && msg.direction === 'incoming') {
            playIncomingChime();
            setIncomingToast({
              id: msg.id,
              sender: 'Pesan Pembeli Baru',
              preview: msg.message_text.slice(0, 100),
            });
            if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
            toastTimerRef.current = window.setTimeout(() => setIncomingToast(null), 6000);
          }
          debouncedRefresh();
        }
      )
      .subscribe();

    return () => {
      if (timer) window.clearTimeout(timer);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      supabase.removeChannel(channel);
    };
  }, [userId, fetchAll]);

  const refresh = useCallback(() => fetchAll(true), [fetchAll]);

  return {
    data,
    loading,
    error,
    incomingToast,
    dismissToast: () => setIncomingToast(null),
    refresh,
  };
}
