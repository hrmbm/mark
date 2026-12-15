import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Inbox,
  RefreshCw,
  Send,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { triggerWorkerInboxSync, triggerWorkerSendOutbound } from '../lib/workerClient';
import type {
  ConversationRow,
  CustomerRow,
  MessageRow,
  OutboundMessageRow,
  SocialAccountRow,
} from '../types/workspace';

interface LiveInboxViewProps {
  userId: string;
  accessToken: string;
  workerUrl: string;
  accounts: SocialAccountRow[];
  customers: CustomerRow[];
  conversations: ConversationRow[];
  messages: MessageRow[];
  outboundMessages: OutboundMessageRow[];
  onRefresh: () => Promise<void>;
}

export const LiveInboxView: React.FC<LiveInboxViewProps> = ({
  userId,
  accessToken,
  workerUrl,
  accounts,
  customers,
  conversations,
  messages,
  outboundMessages,
  onRefresh,
}) => {
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedConvId && conversations.length > 0) {
      setSelectedConvId(conversations[0].id);
    }
  }, [conversations, selectedConvId]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === selectedConvId) || null,
    [conversations, selectedConvId]
  );

  const activeCustomer = useMemo(
    () => customers.find((c) => c.id === activeConv?.customer_id) || null,
    [customers, activeConv]
  );

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeConv?.account_id) || null,
    [accounts, activeConv]
  );

  const activeMessages = useMemo(
    () => (activeConv ? messages.filter((m) => m.conversation_id === activeConv.id) : []),
    [messages, activeConv]
  );

  const handleSelectConversation = async (conv: ConversationRow) => {
    setSelectedConvId(conv.id);
    if (conv.unread_count > 0) {
      await supabase.from('conversations').update({ unread_count: 0 }).eq('id', conv.id);
      await onRefresh();
    }
  };

  const handleSyncNow = async () => {
    if (!workerUrl) {
      setStatusNotice('URL Worker belum diatur. Pasang URL Worker untuk menyinkronkan chat Facebook.');
      return;
    }
    const targetAcc = activeAccount || accounts.find((a) => a.session_status === 'active') || accounts[0];
    if (!targetAcc) {
      setStatusNotice('Belum ada akun Facebook yang terdaftar.');
      return;
    }
    setSyncing(true);
    setStatusNotice(null);
    try {
      const res = await triggerWorkerInboxSync(workerUrl, accessToken, targetAcc.id);
      await onRefresh();
      if (res.error) {
        setStatusNotice(res.error);
      } else {
        setStatusNotice(
          `Sinkronisasi selesai: ${res.syncedThreads} percakapan diperiksa, ${res.newMessages} pesan baru.`
        );
      }
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : 'Gagal sinkronisasi pesan Facebook.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !replyText.trim() || sending) return;

    const textToSend = replyText.trim();
    setSending(true);
    setStatusNotice(null);
    const nowIso = new Date().toISOString();

    try {
      const { data: msgRow, error: msgErr } = await supabase
        .from('messages')
        .insert({
          owner_id: userId,
          conversation_id: activeConv.id,
          account_id: activeConv.account_id,
          channel_code: activeConv.channel_code || 'facebook_marketplace',
          customer_id: activeConv.customer_id,
          product_id: activeConv.product_id,
          direction: 'outgoing',
          message_text: textToSend,
          data_source: 'official_api',
          status: 'logged_locally',
          event_received_at: nowIso,
          db_inserted_at: nowIso,
          sent_at: nowIso,
        })
        .select('id')
        .single();

      if (msgErr) throw msgErr;

      const { error: outErr } = await supabase.from('outbound_messages').insert({
        owner_id: userId,
        conversation_id: activeConv.id,
        account_id: activeConv.account_id,
        message_id: msgRow.id,
        recipient_name: activeCustomer?.full_name || '',
        external_thread_id: activeConv.external_thread_id || activeConv.original_url || null,
        message_text: textToSend,
        status: 'queued',
      });

      if (outErr) throw outErr;

      await supabase
        .from('conversations')
        .update({
          last_message_preview: textToSend.slice(0, 140),
          last_message_at: nowIso,
          unread_count: 0,
        })
        .eq('id', activeConv.id);

      setReplyText('');
      if (workerUrl) {
        triggerWorkerSendOutbound(workerUrl, accessToken).catch(() => {});
      }
      await onRefresh();
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : 'Gagal mengirim balasan.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Pesan Masuk (Live)</h1>
        <button
          type="button"
          onClick={handleSyncNow}
          disabled={syncing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Menyinkronkan...' : 'Sinkronkan Chat FB'}
        </button>
      </div>

      {statusNotice && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
          {statusNotice}
        </div>
      )}

      {conversations.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
          <Inbox className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-3 text-sm font-semibold text-slate-900">Belum ada pesan masuk</p>
        </div>
      ) : (
        <div className="grid h-[640px] grid-cols-1 overflow-hidden rounded-xl border border-slate-200 bg-white lg:grid-cols-3">
          {/* Daftar Percakapan */}
          <div className="divide-y divide-slate-100 overflow-y-auto border-b border-slate-200 lg:border-b-0 lg:border-r">
            {conversations.map((conv) => {
              const cust = customers.find((c) => c.id === conv.customer_id);
              const acc = accounts.find((a) => a.id === conv.account_id);
              const active = conv.id === activeConv?.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => handleSelectConversation(conv)}
                  className={`flex w-full flex-col gap-1 px-4 py-3.5 text-left transition-colors ${
                    active ? 'bg-slate-100' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {cust?.full_name || 'Pembeli Facebook'}
                    </span>
                    {conv.unread_count > 0 && (
                      <span className="font-mono text-[11px] font-bold tabular-nums text-sky-700 shrink-0">
                        {conv.unread_count} baru
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 truncate">
                    {conv.last_message_preview || 'Tidak ada pratinjau pesan'}
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="truncate">{acc?.account_name || 'Akun FB'}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      {new Date(conv.last_message_at).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Stream Chat & Kolom Balas */}
          <div className="flex flex-col lg:col-span-2 min-h-0">
            {!activeConv ? (
              <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
                Pilih percakapan di sebelah kiri.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-slate-900 truncate">
                      {activeCustomer?.full_name || 'Pembeli Facebook'}
                    </h2>
                    <p className="text-xs text-slate-500 truncate">
                      Akun: {activeAccount?.account_name || 'Facebook Marketplace'}
                    </p>
                  </div>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/60 p-5">
                  {activeMessages.map((msg) => {
                    const isOutgoing = msg.direction === 'outgoing';
                    const outRecord = isOutgoing
                      ? outboundMessages.find((o) => o.message_id === msg.id)
                      : undefined;

                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isOutgoing ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[78%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                            isOutgoing
                              ? 'bg-slate-900 text-white'
                              : 'border border-slate-200 bg-white text-slate-900'
                          }`}
                        >
                          <p className="whitespace-pre-wrap">{msg.message_text}</p>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-400 font-mono tabular-nums">
                          <span>
                            {new Date(msg.sent_at).toLocaleTimeString('id-ID', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          {isOutgoing && (
                            <>
                              <span>·</span>
                              {outRecord?.status === 'sent' || msg.status === 'sent' ? (
                                <span className="inline-flex items-center gap-0.5 text-emerald-700">
                                  <Check className="h-3 w-3" />
                                  Terkirim ke FB
                                </span>
                              ) : outRecord?.status === 'failed' || msg.status === 'failed' ? (
                                <span className="text-red-600">
                                  Gagal{outRecord?.error_message ? `: ${outRecord.error_message}` : ''}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 text-amber-700">
                                  <Clock className="h-3 w-3" />
                                  Mengirim...
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <form
                  onSubmit={handleSendReply}
                  className="flex items-center gap-2 border-t border-slate-200 bg-white p-3"
                >
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Ketik balasan untuk dikirim ke Facebook pembeli..."
                    aria-label="Ketik balasan pesan"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sending || !replyText.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {sending ? 'Mengirim...' : 'Kirim ke FB'}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
