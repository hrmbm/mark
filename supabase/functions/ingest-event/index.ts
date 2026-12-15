// Supabase Edge Function: ingest-event
// Zero-cost free tier: up to 500,000 invocations/month.
// Supports authenticated operator Bearer JWT or optional WEBHOOK_SHARED_SECRET.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const receivedAt = new Date().toISOString();
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const sharedSecret = Deno.env.get('WEBHOOK_SHARED_SECRET') ?? '';

    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const payload = await req.json();
    const authHeader = req.headers.get('authorization');
    const providedSecret = req.headers.get('x-webhook-secret') ?? '';

    let ownerId: string | null = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const { data: userRes } = await supabase.auth.getUser(token);
      if (userRes?.user?.id) {
        ownerId = userRes.user.id;
      }
    }

    if (!ownerId && sharedSecret && providedSecret === sharedSecret && payload.owner_id) {
      ownerId = String(payload.owner_id);
    }

    if (!ownerId) {
      return new Response(JSON.stringify({ error: 'Unauthorized: valid operator JWT or webhook secret required' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const sourceType = String(payload.source_type || payload.channel_code || payload.channelCode || 'messenger');
    const eventName = String(payload.event_name || payload.eventName || 'incoming_message');
    const externalMsgId = payload.external_message_id || payload.externalMessageId;
    const dedupKey = String(
      payload.dedup_key ||
        payload.dedupKey ||
        `${ownerId}:${sourceType}:${eventName}:${externalMsgId || crypto.randomUUID()}`
    );

    const { data: existing } = await supabase
      .from('integration_events')
      .select('id')
      .eq('dedup_key', dedupKey)
      .maybeSingle();

    if (existing) {
      return new Response(JSON.stringify({ status: 'duplicate', dedup_key: dedupKey }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    let conversationId: string | null = null;
    const rawCustomer = payload.customer_name || payload.customerName;
    const rawMessage = payload.message_text || payload.messageText;
    const rawAccount = payload.account_id || payload.accountId;
    const rawProduct = payload.product_id || payload.productId || null;

    const customerName = rawCustomer ? String(rawCustomer).slice(0, 120) : null;
    const messageText = rawMessage ? String(rawMessage) : null;
    const accountId = rawAccount ? String(rawAccount) : null;

    if (accountId && customerName && messageText) {
      const { data: ownedAccount } = await supabase
        .from('social_accounts')
        .select('id')
        .eq('id', accountId)
        .eq('owner_id', ownerId)
        .maybeSingle();

      if (!ownedAccount) {
        return new Response(JSON.stringify({ error: 'Account not found in authenticated operator workspace' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: customer } = await supabase
        .from('customers')
        .insert({ owner_id: ownerId, full_name: customerName })
        .select('id')
        .single();

      if (customer) {
        const { data: conv } = await supabase
          .from('conversations')
          .insert({
            owner_id: ownerId,
            account_id: accountId,
            channel_code: sourceType,
            customer_id: customer.id,
            product_id: rawProduct,
            status: 'open',
            unread_count: 1,
            last_message_preview: messageText.slice(0, 140),
            last_message_at: receivedAt,
            data_source: 'official_api',
          })
          .select('id')
          .single();

        if (conv) {
          conversationId = conv.id;
          const msgInsertedAt = new Date().toISOString();
          await supabase.from('messages').insert({
            owner_id: ownerId,
            conversation_id: conv.id,
            account_id: accountId,
            channel_code: sourceType,
            customer_id: customer.id,
            product_id: rawProduct,
            dedup_hash: dedupKey,
            direction: 'incoming',
            message_text: messageText,
            data_source: 'official_api',
            status: 'received',
            event_received_at: receivedAt,
            db_inserted_at: msgInsertedAt,
            sent_at: receivedAt,
          });

          await supabase.from('notifications').insert({
            owner_id: ownerId,
            event_type: 'incoming_message',
            title: `Webhook · ${customerName}`,
            body: messageText.slice(0, 100),
            entity_type: 'conversation',
            entity_id: conv.id,
          });
        }
      }
    }

    const insertedAt = new Date().toISOString();
    const latencyMs = Math.max(1, Date.parse(insertedAt) - Date.parse(receivedAt));

    const { error } = await supabase.from('integration_events').insert({
      owner_id: ownerId,
      source_type: sourceType,
      event_name: eventName,
      dedup_key: dedupKey,
      payload: payload.data ?? { conversation_id: conversationId },
      status: 'processed',
      event_received_at: receivedAt,
      db_inserted_at: insertedAt,
      latency_ms: latencyMs,
    });

    if (error) throw error;

    return new Response(
      JSON.stringify({
        status: 'processed',
        dedup_key: dedupKey,
        conversation_id: conversationId,
        latency_ms: latencyMs,
      }),
      {
        status: 201,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : 'Edge function error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
