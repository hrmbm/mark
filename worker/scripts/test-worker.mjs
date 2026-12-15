import 'dotenv/config';

const WORKER_URL = (process.env.WORKER_PUBLIC_URL || `http://127.0.0.1:${process.env.PORT || 8080}`).replace(/\/$/, '');
const WORKER_TOKEN = process.env.WORKER_AUTH_TOKEN || '';

async function main() {
  console.log(`Menguji Cloud Browser Worker di: ${WORKER_URL}`);

  const healthResp = await fetch(`${WORKER_URL}/api/health`);
  if (!healthResp.ok) {
    throw new Error(`Healthcheck gagal: HTTP ${healthResp.status}`);
  }
  const health = await healthResp.json();
  console.log('1. /api/health OK:', health);

  if (!health.supabaseReady) {
    console.warn('PERINGATAN: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diatur di worker.');
  }
  if (!health.novncDirReady) {
    console.warn('INFO: Direktori noVNC tidak ditemukan (normal jika dijalankan di luar Docker).');
  }

  // Pastikan endpoint terproteksi menolak request tanpa token
  const unauthResp = await fetch(`${WORKER_URL}/api/accounts/00000000-0000-0000-0000-000000000000/open-login`, {
    method: 'POST',
    headers: WORKER_TOKEN ? {} : undefined,
  });
  if (unauthResp.status !== 401) {
    throw new Error(`Endpoint seharusnya mengembalikan 401 tanpa autentikasi, tetapi mendapat ${unauthResp.status}`);
  }
  console.log('2. Proteksi autentikasi endpoint OK (HTTP 401 untuk request tanpa token).');

  // Pastikan noVNC menolak request tanpa ticket
  const vncResp = await fetch(`${WORKER_URL}/novnc/vnc.html`);
  if (vncResp.status !== 401) {
    throw new Error(`noVNC seharusnya mengembalikan 401 tanpa ticket, tetapi mendapat ${vncResp.status}`);
  }
  console.log('3. Proteksi ticket noVNC OK (HTTP 401 tanpa ticket).');
  console.log('Semua pengujian dasar worker berhasil!');
}

main().catch((err) => {
  console.error('Pengujian worker gagal:', err);
  process.exit(1);
});
