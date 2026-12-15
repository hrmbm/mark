import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSku,
  findDuplicateSkus,
  renderListingDraft,
  toCsv,
  parseCsv,
  computeRealtimeLatencyMetrics,
  buildMessageDedupKey,
  summarizeFunnelBySource,
} from './domain';

test('normalizeSku and duplicate detection catch case/space collisions', () => {
  assert.equal(normalizeSku('  chair 001 '), 'CHAIR-001');
  const existing = [
    { id: '1', sku: 'CHAIR-001', name: 'Ergo Chair' },
    { id: '2', sku: 'CAM-XT4', name: 'Camera Kit' },
  ];
  assert.equal(findDuplicateSkus('chair 001', existing).length, 1);
  assert.equal(findDuplicateSkus('chair 001', existing, '1').length, 0);
  assert.equal(findDuplicateSkus('ESP-999', existing).length, 0);
});

test('renderListingDraft creates human-assisted draft without falsely marking published', () => {
  const draft = renderListingDraft({
    product: {
      sku: 'CHAIR-001',
      name: 'Ergonomic Mesh Chair',
      description: 'Mint condition lumbar chair',
      price: 2000000,
      currency: 'IDR',
      condition: 'like_new',
      location: 'Jakarta Selatan',
    },
    accountName: 'Akun Toko Pusat',
    priceAdjustmentPct: 10,
    titleTemplate: '[{{location}}] {{name}} ({{sku}})',
  });

  assert.equal(draft.price, 2200000);
  assert.equal(draft.publishing_mode, 'human_assisted');
  assert.equal(draft.status, 'ready');
  assert.equal(draft.title, '[Jakarta Selatan] Ergonomic Mesh Chair (CHAIR-001)');
  assert.match(draft.description, /Mint condition lumbar chair/);
});

test('CSV round-trip preserves commas, quotes, and newlines safely', () => {
  const csv = toCsv(
    ['sku', 'name', 'price'],
    [
      ['CHAIR-001', 'Chair, "Pro" Edition', 1500000],
      ['CAM-002', 'Camera Kit\nWith Lens', 12000000],
    ]
  );
  const parsed = parseCsv(csv);
  assert.equal(parsed.headers.length, 3);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].name, 'Chair, "Pro" Edition');
  assert.equal(parsed.rows[1].name, 'Camera Kit\nWith Lens');
});

test('computeRealtimeLatencyMetrics calculates P50, P95, failures, and duplicates', () => {
  const base = Date.parse('2026-12-12T10:00:00.000Z');
  const events = [10, 20, 30, 40, 50, 100, 200, 300, 400, 1000].map((ms, idx) => ({
    event_received_at: new Date(base).toISOString(),
    db_inserted_at: new Date(base + Math.floor(ms / 2)).toISOString(),
    dashboard_ack_at: new Date(base + ms).toISOString(),
    status: (idx === 0 ? 'failed' : idx === 1 ? 'duplicate' : 'processed') as
      | 'failed'
      | 'duplicate'
      | 'processed',
  }));

  const metrics = computeRealtimeLatencyMetrics(events);
  assert.equal(metrics.total, 10);
  assert.equal(metrics.p50Ms, 50);
  assert.equal(metrics.p95Ms, 1000);
  assert.equal(metrics.failedCount, 1);
  assert.equal(metrics.duplicateCount, 1);
});

test('buildMessageDedupKey prevents double-capture within the same minute', () => {
  const k1 = buildMessageDedupKey('acc1', 'facebook_marketplace', 'Budi', '  Masih   ready? ', '2026-12-12T10:15:05Z');
  const k2 = buildMessageDedupKey('acc1', 'facebook_marketplace', 'budi', 'masih ready?', '2026-12-12T10:15:52Z');
  assert.equal(k1, k2);
});

test('summarizeFunnelBySource separates actual/manually recorded vs estimated pipeline', () => {
  const summary = summarizeFunnelBySource({
    productsCount: 3,
    listings: [
      { status: 'published', metric_source: 'manually_recorded' },
      { status: 'awaiting_manual_action', metric_source: 'manually_recorded' },
    ],
    conversationsCount: 4,
    leads: [
      { stage: 'won', lead_value: 2000000, metric_source: 'manually_recorded' },
      { stage: 'won', lead_value: 5000000, metric_source: 'actual' },
      { stage: 'negotiation', lead_value: 3000000, metric_source: 'estimated' },
    ],
    followUpsPending: 2,
  });

  assert.equal(summary.publishedListings, 1);
  assert.equal(summary.wonCount, 2);
  assert.equal(summary.conversionRate, 66.7);
  assert.equal(summary.revenueBySource.actual, 5000000);
  assert.equal(summary.revenueBySource.manually_recorded, 2000000);
  assert.equal(summary.pipelineEstimated, 3000000);
});

test('resolveAssetUrl preserves remote URLs and handles GitHub Pages subpaths', async () => {
  const { resolveAssetUrl } = await import('./domain');
  assert.equal(resolveAssetUrl('https://cdn.example.com/a.jpg', '/omni-cmd/'), 'https://cdn.example.com/a.jpg');
  assert.equal(resolveAssetUrl('assets/photo.jpg', '/omni-cmd/'), '/omni-cmd/assets/photo.jpg');
  assert.equal(resolveAssetUrl('/assets/photo.jpg', '/omni-cmd'), '/omni-cmd/assets/photo.jpg');
});

