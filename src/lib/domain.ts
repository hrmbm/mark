/**
 * Pure Domain Logic for Omni Marketplace Command Center
 * Decoupled from React/DOM so every rule is fast-tested via node:test.
 */

export type PublishingMode = 'official_api' | 'human_assisted';
export type MetricSource = 'actual' | 'manually_recorded' | 'connector_reported' | 'estimated';

export interface ProductRecord {
  id: string;
  sku: string;
  name: string;
  description: string;
  category_name: string;
  price: number;
  currency: string;
  condition: 'new' | 'like_new' | 'used_good' | 'used_fair';
  quantity: number;
  location: string;
  status: 'active' | 'draft' | 'out_of_stock' | 'archived';
}

export interface ListingTemplateInput {
  product: Pick<ProductRecord, 'sku' | 'name' | 'description' | 'price' | 'currency' | 'condition' | 'location'>;
  accountName: string;
  titleTemplate?: string;
  descriptionTemplate?: string;
  priceAdjustmentPct?: number;
  customLocation?: string;
}

export interface IntegrationLatencyRow {
  event_received_at: string;
  db_inserted_at: string;
  dashboard_ack_at?: string | null;
  notification_dispatched_at?: string | null;
  status: 'received' | 'processed' | 'duplicate' | 'failed';
}

/**
 * Normalizes a SKU and checks for duplicates across existing products.
 */
export function normalizeSku(sku: string): string {
  return sku.trim().toUpperCase().replace(/\s+/g, '-');
}

export function findDuplicateSkus(
  candidateSku: string,
  existingProducts: Array<{ id: string; sku: string; name: string }>,
  ignoreProductId?: string
): Array<{ id: string; sku: string; name: string }> {
  const normalized = normalizeSku(candidateSku);
  if (!normalized) return [];
  return existingProducts.filter(
    (p) => p.id !== ignoreProductId && normalizeSku(p.sku) === normalized
  );
}

/**
 * Formats currency cleanly without floating point drift.
 */
export function formatCurrency(amount: number, currency = 'IDR'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (currency.toUpperCase() === 'IDR') {
    return `Rp ${Math.round(safe).toLocaleString('id-ID')}`;
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency.toUpperCase(),
    maximumFractionDigits: 2,
  }).format(safe);
}

/**
 * Renders a bulk listing draft from templates.
 * Human-assisted publishing NEVER returns status 'published' automatically.
 */
export function renderListingDraft(input: ListingTemplateInput): {
  title: string;
  description: string;
  price: number;
  location: string;
  publishing_mode: PublishingMode;
  status: 'ready';
} {
  const { product, accountName, titleTemplate, descriptionTemplate, priceAdjustmentPct = 0, customLocation } = input;
  const adjustedPrice = Math.max(0, Math.round(product.price * (1 + priceAdjustmentPct / 100)));
  const location = (customLocation ?? product.location ?? '').trim();

  const replaceTokens = (tpl: string) =>
    tpl
      .replaceAll('{{sku}}', product.sku)
      .replaceAll('{{name}}', product.name)
      .replaceAll('{{price}}', formatCurrency(adjustedPrice, product.currency))
      .replaceAll('{{condition}}', product.condition.replace('_', ' '))
      .replaceAll('{{location}}', location || 'Local Pickup')
      .replaceAll('{{account}}', accountName)
      .replaceAll('{{description}}', product.description);

  const title = (titleTemplate ? replaceTokens(titleTemplate) : product.name).slice(0, 120).trim();
  const description = (
    descriptionTemplate
      ? replaceTokens(descriptionTemplate)
      : `${product.name}\nKondisi: ${product.condition.replace('_', ' ')}\nLokasi: ${location || 'Hubungi penjual'}\nSKU: ${product.sku}\n\n${product.description}`
  ).trim();

  return {
    title,
    description,
    price: adjustedPrice,
    location,
    publishing_mode: 'human_assisted',
    status: 'ready',
  };
}

/**
 * Escapes and serializes rows to RFC 4180 CSV.
 */
export function toCsv(headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>): string {
  const escapeCell = (val: string | number | boolean | null | undefined): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.map(escapeCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCell).join(','));
  }
  return lines.join('\n');
}

/**
 * Parses CSV text supporting quoted commas and escaped quotes.
 */
export function parseCsv(csvText: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines: string[][] = [];
  let currentRow: string[] = [];
  let currentVal = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentVal += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentVal += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentVal.trim());
        currentVal = '';
      } else if (ch === '\n' || (ch === '\r' && next === '\n')) {
        if (ch === '\r') i++;
        currentRow.push(currentVal.trim());
        if (currentRow.some((cell) => cell.length > 0)) {
          lines.push(currentRow);
        }
        currentRow = [];
        currentVal = '';
      } else if (ch !== '\r') {
        currentVal += ch;
      }
    }
  }
  currentRow.push(currentVal.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    lines.push(currentRow);
  }

  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = lines[0];
  const rows = lines.slice(1).map((cols) => {
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      record[h] = cols[idx] ?? '';
    });
    return record;
  });

  return { headers, rows };
}

/**
 * Computes P50, P95, failed, and duplicate counts for Realtime Engine Monitoring.
 */
export function computeRealtimeLatencyMetrics(events: IntegrationLatencyRow[]): {
  total: number;
  p50Ms: number;
  p95Ms: number;
  failedCount: number;
  duplicateCount: number;
} {
  const latencies: number[] = [];
  let failedCount = 0;
  let duplicateCount = 0;

  for (const ev of events) {
    if (ev.status === 'failed') failedCount++;
    if (ev.status === 'duplicate') duplicateCount++;
    const start = Date.parse(ev.event_received_at);
    const end = Date.parse(ev.dashboard_ack_at || ev.db_inserted_at);
    if (!Number.isNaN(start) && !Number.isNaN(end) && end >= start) {
      latencies.push(end - start);
    }
  }

  if (latencies.length === 0) {
    return { total: events.length, p50Ms: 0, p95Ms: 0, failedCount, duplicateCount };
  }

  latencies.sort((a, b) => a - b);
  const percentile = (p: number) => {
    const idx = Math.min(latencies.length - 1, Math.max(0, Math.ceil((p / 100) * latencies.length) - 1));
    return Math.round(latencies[idx]);
  };

  return {
    total: events.length,
    p50Ms: percentile(50),
    p95Ms: percentile(95),
    failedCount,
    duplicateCount,
  };
}

/**
 * Deterministic deduplication key for Quick Capture / incoming message ingestion.
 */
export function buildMessageDedupKey(
  accountId: string,
  channelCode: string,
  customerKey: string,
  messageText: string,
  timestampIso: string
): string {
  const minuteBucket = timestampIso.slice(0, 16);
  const normalizedMsg = messageText.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
  return `${accountId}|${channelCode}|${customerKey.trim().toLowerCase()}|${minuteBucket}|${normalizedMsg}`;
}

/**
 * Computes honest sales funnel & metric breakdown separated by MetricSource.
 */
export function summarizeFunnelBySource(items: {
  productsCount: number;
  listings: Array<{ status: string; metric_source: MetricSource }>;
  conversationsCount: number;
  leads: Array<{ stage: string; lead_value: number; metric_source: MetricSource }>;
  followUpsPending: number;
}) {
  const wonLeads = items.leads.filter((l) => l.stage === 'won');
  const activeListings = items.listings.filter((l) => l.status === 'published');
  const conversionRate =
    items.leads.length > 0 ? Number(((wonLeads.length / items.leads.length) * 100).toFixed(1)) : 0;

  const revenueBySource: Record<MetricSource, number> = {
    actual: 0,
    manually_recorded: 0,
    connector_reported: 0,
    estimated: 0,
  };

  for (const lead of wonLeads) {
    revenueBySource[lead.metric_source] =
      (revenueBySource[lead.metric_source] ?? 0) + Number(lead.lead_value || 0);
  }

  const pipelineEstimated = items.leads
    .filter((l) => l.stage !== 'won' && l.stage !== 'lost')
    .reduce((acc, l) => acc + Number(l.lead_value || 0), 0);

  return {
    productsCount: items.productsCount,
    totalListings: items.listings.length,
    publishedListings: activeListings.length,
    conversationsCount: items.conversationsCount,
    totalLeads: items.leads.length,
    wonCount: wonLeads.length,
    followUpsPending: items.followUpsPending,
    conversionRate,
    revenueBySource,
    pipelineEstimated,
  };
}

/**
 * Resolves static asset URLs cleanly across root hosting, AI Studio, and GitHub Pages subpaths.
 */
export function resolveAssetUrl(url: string, baseUrl = '/'): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed;
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanPath = trimmed.replace(/^\/+/, '');
  return `${normalizedBase}${cleanPath}`;
}

