import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  computeHumanStaggerIso,
  normalizeCategory,
  normalizeCondition,
  parseMarketplaceSpreadsheetBuffer,
  resolveImageInput,
} from './marketplaceImport.ts';
import type { SocialAccountRow } from '../types/workspace.ts';

const MOCK_ACCOUNTS: SocialAccountRow[] = [
  {
    id: 'acc-1',
    owner_id: 'owner-1',
    account_name: 'Heesyam',
    account_label: null,
    platform: 'facebook_marketplace',
    account_status: 'active',
    session_status: 'active',
    last_manually_verified_at: null,
    last_checked_at: null,
    location: 'Sidoarjo',
    notes: null,
    created_at: '2026-12-01T00:00:00Z',
  },
  {
    id: 'acc-2',
    owner_id: 'owner-1',
    account_name: 'Toko Surabaya',
    account_label: null,
    platform: 'facebook_marketplace',
    account_status: 'active',
    session_status: 'active',
    last_manually_verified_at: null,
    last_checked_at: null,
    location: 'Surabaya',
    notes: null,
    created_at: '2026-12-01T00:00:00Z',
  },
];

test('resolveImageInput maps Supabase bucket, Google Drive, Data URI, raw Base64, and Media_Base64 refs', () => {
  const bucket = resolveImageInput('supabase://product-images/u1/item.jpg');
  assert.equal(bucket?.kind, 'supabase_bucket');
  assert.equal(bucket?.bucketName, 'product-images');
  assert.equal(bucket?.bucketPath, 'u1/item.jpg');

  const drive = resolveImageInput('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view?usp=sharing');
  assert.equal(drive?.kind, 'google_drive');
  assert.equal(drive?.resolvedUrl, 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWx');

  const dataUri = resolveImageInput('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
  assert.equal(dataUri?.kind, 'base64');
  assert.equal(dataUri?.mimeType, 'image/png');

  const refs = new Map([
    ['foto1', { mimeType: 'image/jpeg', base64: '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=' }],
  ]);
  const refResolved = resolveImageInput('ref:foto1', refs);
  assert.equal(refResolved?.kind, 'base64');
  assert.equal(refResolved?.mimeType, 'image/jpeg');
});

test('parseMarketplaceSpreadsheetBuffer parses multi-account rows, schedule, stagger, and Media_Base64 sheet', () => {
  const wb = XLSX.utils.book_new();
  const produkWs = XLSX.utils.json_to_sheet([
    {
      sku: 'SKU-10',
      judul: 'Monitor Gaming 24 Inch',
      harga: 'Rp 1.450.000',
      kategori: 'Elektronik & Komputer',
      kondisi: 'Bekas - Seperti Baru',
      deskripsi: 'Mulus tanpa dead pixel',
      lokasi: 'Sidoarjo',
      akun_fb: 'Heesyam, Toko Surabaya',
      jadwal_upload: '2026-12-20 09:30',
      jeda_menit: 15,
      gambar_1: 'ref:mon1',
      gambar_2: 'https://drive.google.com/open?id=1234567890ABCDEF',
      gambar_3: 'supabase://product-images/u1/monitor.jpg',
    },
  ]);
  const mediaWs = XLSX.utils.json_to_sheet([
    {
      kode_gambar: 'mon1',
      mime_type: 'image/png',
      part_1: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      part_2: 'CAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    },
  ]);
  XLSX.utils.book_append_sheet(wb, produkWs, 'Produk');
  XLSX.utils.book_append_sheet(wb, mediaWs, 'Media_Base64');

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const rows = parseMarketplaceSpreadsheetBuffer(out, MOCK_ACCOUNTS);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].errors.length, 0);
  assert.equal(rows[0].harga, 1450000);
  assert.equal(rows[0].kategori, 'Elektronik');
  assert.equal(rows[0].kondisi, 'like_new');
  assert.equal(rows[0].matchedAccounts.length, 2);
  assert.equal(rows[0].images.length, 3);
  assert.equal(rows[0].images[0].kind, 'base64');
  assert.equal(rows[0].images[1].kind, 'google_drive');
  assert.equal(rows[0].images[2].kind, 'supabase_bucket');
});

import {
  getAllCategorySchemas,
  getCategorySchema,
} from './marketplaceCategories.ts';

test('normalizeCategory, normalizeCondition, and computeHumanStaggerIso produce valid results', () => {
  assert.equal(normalizeCategory('Furnitur'), 'Barang Rumah Tangga');
  assert.equal(normalizeCategory('Apartemen Sewa'), 'Properti & Sewa');
  assert.equal(normalizeCondition('Bekas - Baik'), 'used_good');
  const base = '2026-12-20T09:00:00.000Z';
  const next = computeHumanStaggerIso(base, 2, 10);
  assert.ok(Date.parse(next) > Date.parse(base) + 18 * 60 * 1000);
});

test('category schemas resolve distinct FB routes and dynamic fields per category', () => {
  const vehicle = getCategorySchema('Kendaraan');
  assert.equal(vehicle.fbCreatePath, '/marketplace/create/vehicle');
  assert.equal(vehicle.supportsCondition, false);
  assert.ok(vehicle.fields.some((f) => f.key === 'transmisi'));
  assert.ok(vehicle.fields.some((f) => f.key === 'jarak_tempuh'));

  const rental = getCategorySchema('Properti & Sewa');
  assert.equal(rental.fbCreatePath, '/marketplace/create/rental');
  assert.equal(rental.supportsCondition, false);
  assert.ok(rental.fields.some((f) => f.key === 'kamar_tidur'));

  const apparel = getCategorySchema('Pakaian');
  assert.equal(apparel.fbCreatePath, '/marketplace/create/item');
  assert.equal(apparel.supportsCondition, true);
  assert.ok(apparel.fields.some((f) => f.key === 'ukuran'));

  assert.ok(getAllCategorySchemas().length >= 18);
});

test('parseMarketplaceSpreadsheetBuffer extracts explicit attribute columns and spesifikasi_json', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet([
    {
      sku: 'KND-01',
      judul: 'Toyota Avanza Veloz 2021',
      harga: 195000000,
      kategori: 'Kendaraan',
      lokasi: 'Sidoarjo',
      akun_fb: 'Heesyam',
      merek: 'Toyota',
      model: 'Avanza Veloz',
      tahun: 2021,
      transmisi: 'Otomatis',
      jarak_tempuh: 32000,
      spesifikasi_json: '{"bahan_bakar":"Bensin","warna_eksterior":"Silver"}',
    },
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Produk');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const rows = parseMarketplaceSpreadsheetBuffer(out, MOCK_ACCOUNTS);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kategori, 'Kendaraan');
  assert.equal(rows[0].attributes.merek, 'Toyota');
  assert.equal(rows[0].attributes.tahun, '2021');
  assert.equal(rows[0].attributes.transmisi, 'Otomatis');
  assert.equal(rows[0].attributes.bahan_bakar, 'Bensin');
  assert.equal(rows[0].attributes.warna_eksterior, 'Silver');
});

