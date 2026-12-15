export const FB_MARKETPLACE_CATEGORIES = [
  'Elektronik',
  'Barang Rumah Tangga',
  'Kendaraan',
  'Properti & Sewa',
  'Pakaian',
  'Alat Kantor',
  'Alat Musik',
  'Hobi',
  'Peralatan Olahraga',
  'Perlengkapan Renovasi Rumah',
  'Taman & Outdoor',
  'Mainan & Game',
  'Keluarga',
  'Kebutuhan Hewan Peliharaan',
  'Hiburan',
  'Iklan Baris',
  'Barang Gratis',
  'Lainnya',
] as const;

export type MarketplaceCategory = (typeof FB_MARKETPLACE_CATEGORIES)[number];

export interface CategoryFieldDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select';
  placeholder?: string;
  options?: string[];
  fbLabels: string[];
  requiredOnFb?: boolean;
}

export interface CategorySchema {
  category: MarketplaceCategory;
  fbCreatePath: '/marketplace/create/item' | '/marketplace/create/vehicle' | '/marketplace/create/rental';
  supportsCondition: boolean;
  fields: CategoryFieldDef[];
}

const FIELD_DEFS: Record<string, CategoryFieldDef> = {
  merek: {
    key: 'merek',
    label: 'Merek / Brand',
    type: 'text',
    placeholder: 'Contoh: Samsung, Honda, Uniqlo',
    fbLabels: ['Merek', 'Brand', 'Make'],
  },
  model: {
    key: 'model',
    label: 'Model / Tipe',
    type: 'text',
    placeholder: 'Contoh: Galaxy S24, Brio RS',
    fbLabels: ['Model', 'Nama model', 'Model Name'],
  },
  warna: {
    key: 'warna',
    label: 'Warna',
    type: 'text',
    placeholder: 'Contoh: Hitam',
    fbLabels: ['Warna', 'Color'],
  },
  kapasitas_penyimpanan: {
    key: 'kapasitas_penyimpanan',
    label: 'Penyimpanan / Spesifikasi',
    type: 'text',
    placeholder: 'Contoh: 256GB / RAM 16GB',
    fbLabels: ['Kapasitas penyimpanan', 'Storage', 'Kapasitas', 'Spesifikasi'],
  },
  ukuran: {
    key: 'ukuran',
    label: 'Ukuran / Dimensi',
    type: 'text',
    placeholder: 'Contoh: XL, 42, atau 120x60 cm',
    fbLabels: ['Ukuran', 'Size', 'Dimensi'],
  },
  bahan: {
    key: 'bahan',
    label: 'Bahan / Material',
    type: 'text',
    placeholder: 'Contoh: Kayu Jati, Katun, Baja',
    fbLabels: ['Bahan', 'Material'],
  },
  target_pengguna: {
    key: 'target_pengguna',
    label: 'Target / Gender',
    type: 'select',
    options: ['Uniseks', 'Pria', 'Wanita', 'Anak'],
    fbLabels: ['Gender', 'Untuk'],
  },
  platform: {
    key: 'platform',
    label: 'Platform / Format',
    type: 'text',
    placeholder: 'Contoh: PS5, Switch, PC, Hardcover',
    fbLabels: ['Platform', 'Format'],
  },
  jenis_kendaraan: {
    key: 'jenis_kendaraan',
    label: 'Jenis Kendaraan',
    type: 'select',
    options: [
      'Mobil / Truk',
      'Sepeda Motor',
      'Power Sport',
      'Kendaraan Komersial',
      'Lainnya',
    ],
    fbLabels: ['Jenis kendaraan', 'Vehicle type'],
    requiredOnFb: true,
  },
  tahun: {
    key: 'tahun',
    label: 'Tahun',
    type: 'number',
    placeholder: '2022',
    fbLabels: ['Tahun', 'Year'],
    requiredOnFb: true,
  },
  jarak_tempuh: {
    key: 'jarak_tempuh',
    label: 'Jarak Tempuh (km)',
    type: 'number',
    placeholder: '25000',
    fbLabels: ['Jarak tempuh', 'Mileage'],
    requiredOnFb: true,
  },
  transmisi: {
    key: 'transmisi',
    label: 'Transmisi',
    type: 'select',
    options: ['Otomatis', 'Manual'],
    fbLabels: ['Transmisi', 'Transmission'],
  },
  bahan_bakar: {
    key: 'bahan_bakar',
    label: 'Bahan Bakar',
    type: 'select',
    options: ['Bensin', 'Solar', 'Listrik', 'Hibrida', 'Lainnya'],
    fbLabels: ['Jenis bahan bakar', 'Fuel type'],
  },
  warna_eksterior: {
    key: 'warna_eksterior',
    label: 'Warna Eksterior',
    type: 'text',
    placeholder: 'Contoh: Putih Mutiara',
    fbLabels: ['Warna eksterior', 'Exterior color'],
  },
  warna_interior: {
    key: 'warna_interior',
    label: 'Warna Interior',
    type: 'text',
    placeholder: 'Contoh: Hitam',
    fbLabels: ['Warna interior', 'Interior color'],
  },
  kondisi_kendaraan: {
    key: 'kondisi_kendaraan',
    label: 'Kondisi Kendaraan',
    type: 'select',
    options: ['Sangat Baik', 'Baik', 'Cukup'],
    fbLabels: ['Kondisi kendaraan', 'Vehicle condition'],
  },
  tipe_iklan: {
    key: 'tipe_iklan',
    label: 'Tipe Penawaran',
    type: 'select',
    options: ['Disewakan', 'Dijual'],
    fbLabels: ['Tipe penawaran', 'Properti disewakan atau dijual', 'Listing type'],
    requiredOnFb: true,
  },
  jenis_properti: {
    key: 'jenis_properti',
    label: 'Jenis Properti',
    type: 'select',
    options: ['Rumah', 'Apartemen', 'Kamar / Kos', 'Ruko / Komersial', 'Tanah'],
    fbLabels: ['Jenis properti', 'Property type'],
    requiredOnFb: true,
  },
  kamar_tidur: {
    key: 'kamar_tidur',
    label: 'Kamar Tidur',
    type: 'number',
    placeholder: '2',
    fbLabels: ['Kamar tidur', 'Jumlah kamar tidur', 'Bedrooms'],
  },
  kamar_mandi: {
    key: 'kamar_mandi',
    label: 'Kamar Mandi',
    type: 'number',
    placeholder: '1',
    fbLabels: ['Kamar mandi', 'Jumlah kamar mandi', 'Bathrooms'],
  },
  luas_m2: {
    key: 'luas_m2',
    label: 'Luas (m²)',
    type: 'number',
    placeholder: '72',
    fbLabels: ['Luas', 'Meter persegi', 'Square feet'],
  },
  perabotan: {
    key: 'perabotan',
    label: 'Perabotan',
    type: 'select',
    options: ['Berperabotan', 'Semi-Perabot', 'Tanpa Perabot'],
    fbLabels: ['Perabotan', 'Furnished'],
  },
};

export const COMMON_MARKETPLACE_FIELDS: CategoryFieldDef[] = [
  {
    key: 'ketersediaan',
    label: 'Ketersediaan Stok',
    type: 'select',
    options: ['Tersedia sebagai satuan', 'Tersedia stok banyak'],
    fbLabels: ['Ketersediaan', 'Availability'],
  },
  {
    key: 'tag_produk',
    label: 'Tag Produk (dipisah koma)',
    type: 'text',
    placeholder: 'laptop, gaming, bekas mulus',
    fbLabels: ['Tag produk', 'Product tags'],
  },
];

export const ALL_ATTRIBUTE_KEYS = Array.from(
  new Set([
    ...Object.keys(FIELD_DEFS),
    ...COMMON_MARKETPLACE_FIELDS.map((f) => f.key),
  ])
);

const SCHEMA_BY_CATEGORY: Record<MarketplaceCategory, CategorySchema> = {
  Elektronik: {
    category: 'Elektronik',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [
      FIELD_DEFS.merek,
      FIELD_DEFS.model,
      FIELD_DEFS.warna,
      FIELD_DEFS.kapasitas_penyimpanan,
    ],
  },
  'Barang Rumah Tangga': {
    category: 'Barang Rumah Tangga',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.warna, FIELD_DEFS.bahan, FIELD_DEFS.ukuran],
  },
  Kendaraan: {
    category: 'Kendaraan',
    fbCreatePath: '/marketplace/create/vehicle',
    supportsCondition: false,
    fields: [
      FIELD_DEFS.jenis_kendaraan,
      FIELD_DEFS.tahun,
      FIELD_DEFS.merek,
      FIELD_DEFS.model,
      FIELD_DEFS.jarak_tempuh,
      FIELD_DEFS.transmisi,
      FIELD_DEFS.bahan_bakar,
      FIELD_DEFS.warna_eksterior,
      FIELD_DEFS.warna_interior,
      FIELD_DEFS.kondisi_kendaraan,
    ],
  },
  'Properti & Sewa': {
    category: 'Properti & Sewa',
    fbCreatePath: '/marketplace/create/rental',
    supportsCondition: false,
    fields: [
      FIELD_DEFS.tipe_iklan,
      FIELD_DEFS.jenis_properti,
      FIELD_DEFS.kamar_tidur,
      FIELD_DEFS.kamar_mandi,
      FIELD_DEFS.luas_m2,
      FIELD_DEFS.perabotan,
    ],
  },
  Pakaian: {
    category: 'Pakaian',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [
      FIELD_DEFS.ukuran,
      FIELD_DEFS.merek,
      FIELD_DEFS.warna,
      FIELD_DEFS.target_pengguna,
      FIELD_DEFS.bahan,
    ],
  },
  'Alat Kantor': {
    category: 'Alat Kantor',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.warna, FIELD_DEFS.bahan, FIELD_DEFS.ukuran],
  },
  'Alat Musik': {
    category: 'Alat Musik',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.model, FIELD_DEFS.warna],
  },
  Hobi: {
    category: 'Hobi',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.warna, FIELD_DEFS.ukuran],
  },
  'Peralatan Olahraga': {
    category: 'Peralatan Olahraga',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.ukuran, FIELD_DEFS.warna],
  },
  'Perlengkapan Renovasi Rumah': {
    category: 'Perlengkapan Renovasi Rumah',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.bahan, FIELD_DEFS.ukuran, FIELD_DEFS.warna],
  },
  'Taman & Outdoor': {
    category: 'Taman & Outdoor',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.bahan, FIELD_DEFS.ukuran, FIELD_DEFS.warna],
  },
  'Mainan & Game': {
    category: 'Mainan & Game',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.platform, FIELD_DEFS.warna],
  },
  Keluarga: {
    category: 'Keluarga',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.ukuran, FIELD_DEFS.warna],
  },
  'Kebutuhan Hewan Peliharaan': {
    category: 'Kebutuhan Hewan Peliharaan',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.ukuran],
  },
  Hiburan: {
    category: 'Hiburan',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.platform],
  },
  'Iklan Baris': {
    category: 'Iklan Baris',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.warna],
  },
  'Barang Gratis': {
    category: 'Barang Gratis',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: false,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.warna],
  },
  Lainnya: {
    category: 'Lainnya',
    fbCreatePath: '/marketplace/create/item',
    supportsCondition: true,
    fields: [FIELD_DEFS.merek, FIELD_DEFS.warna, FIELD_DEFS.ukuran],
  },
};

export function getCategorySchema(categoryName: string): CategorySchema {
  const matched = FB_MARKETPLACE_CATEGORIES.find(
    (c) => c.toLowerCase() === (categoryName || '').trim().toLowerCase()
  );
  return SCHEMA_BY_CATEGORY[matched || 'Lainnya'];
}

export function getAllCategorySchemas(): CategorySchema[] {
  return FB_MARKETPLACE_CATEGORIES.map((c) => SCHEMA_BY_CATEGORY[c]);
}

export function sanitizeAttributes(
  raw: Record<string, unknown> | null | undefined
): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === null || v === undefined) continue;
    const str = String(v).trim();
    if (str) clean[k] = str;
  }
  return clean;
}
