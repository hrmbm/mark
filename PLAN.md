# OMNI MARKETPLACE — RENCANA ARSITEKTUR & IMPLEMENTASI

## Tujuan Utama
Menyediakan dashboard operasional Facebook Marketplace yang bersih, selalu ter-update otomatis (PWA & GitHub Pages), mendukung penuh field dinamis tiap kategori pada upload tunggal maupun upload massal XLS/XLSX/CSV terjadwal lintas akun, serta **melindungi sesi & cookies akun Facebook dari pemblokiran/checkpoint** melalui arsitektur Anti-Detect + Proxy + Humanifikasi menyeluruh.

---

## Analisis Akar Masalah & Rencana Penyelesaian

### 1. GitHub Pages Putih & Kegagalan Build Actions (`npm ci EUSAGE`)
- **Akar Masalah**: `deploy-pages.yml` menjalankan `npm ci` yang langsung gagal (`Missing: xlsx@0.18.5 from lock file`) ketika `package-lock.json` di GitHub belum sinkron dengan `package.json`, sehingga GitHub Pages terus menyajikan branch mentah/halaman putih.
- **Solusi**: Memperbarui `.github/workflows/deploy-pages.yml` agar selalu menjalankan `npm install --no-audit --no-fund`, memastikan `vite.config.ts` menghasilkan `dist/.nojekyll`, `dist/404.html`, dan `dist/version.json`, serta memakai `%BASE_URL%` di `index.html` dengan `setupAutoUpdate()` di `src/main.tsx`.

### 2. Mengapa Cookies Facebook Cepat Diblokir & Cara Mengatasinya
Berdasarkan audit mendalam kode worker & sistem deteksi anti-bot Meta (`bd.js` / `fb_dtsg` / TLS-IP-Session consistency):
1. **Polling Inbox Agresif Tiap 20 Detik (`integratedWorker.ts`)**: Sebelumnya background loop membuka `/marketplace/inbox` setiap **20 detik** dari IP datacenter Google Cloud — pola robot paling fatal bagi Meta.
   - *Solusi*: Jeda polling diperpanjang menjadi **10 menit (600.000 ms)**, melewati akun yang sedang masa jeda (`cooldown_until`), dan menonaktifkan polling otomatis tanpa proxy pada *Mode Aman*.
2. **Sidik Jari Browser Tidak Konsisten & Kebocoran CDP**: Sebelumnya worker memakai `chromium_headless_shell`, UA palsu `Chrome/131 Windows` di atas binary `Chrome/160 Linux` (kontradiksi `Sec-CH-UA` vs `User-Agent` vs `navigator.platform`), viewport `1024x680` yang tidak cocok dengan cookie `wd=1187x989`, serta `page.waitForTimeout` via CDP.
   - *Solusi*: Arsitektur **Dual-Tier Stealth Engine** (`server/browserEngine.ts` & `server/humanize.ts`):
     - **Tier 1 — CloakBrowser**: Menggunakan binary Chromium C++-patched CloakBrowser (`humanize: true`, `--fingerprint=<seed>`) saat `CLOAKBROWSER_LICENSE_KEY` (tersedia gratis di `cloakbrowser.dev/free`) atau `CLOAKBROWSER_BINARY_PATH` dikonfigurasi via `.env` atau modal UI.
     - **Tier 2 — Patchright + CloakHuman (Aktif Otomatis Tanpa Lisensi)**: Menggunakan `patchright` (memutus kebocoran CDP `Runtime.enable`) di atas binary Chromium penuh (`--headless=new`), dikombinasikan dengan modul kurva Bezier `cloakbrowser/human`, User-Agent asli yang selaras OS + versi Chrome, sinkronisasi viewport dari cookie `wd`, pemblokiran kebocoran WebRTC UDP lokal, serta spoofing WebGL (`Intel UHD 630`) + Canvas deterministik berbasis `fingerprint_seed` per akun.
3. **IP Datacenter Cloud & Ketidaksesuaian Geografis/Timezone**: Login cookies dari IP rumah Indonesia lalu dipakai dari IP datacenter AS memicu checkpoint instan.
   - *Solusi*: **Live Proxy Hunter + Penyelarasan Zona Waktu/Bahasa Otomatis** (`server/proxyManager.ts`, migrasi `006_anti_detect_proxies.sql`):
     - Dukungan mode `Auto Proxy Gratis` (pencarian multi-sumber: Proxifly, GeoNode, ProxyScrape, Monosans, Vakhov, TheSpeedX dengan pre-filter TCP cepat, validasi HTTPS + akses `facebook.com`, serta deteksi ISP/Residensial vs Datacenter melalui IP exit aktual), `Proxy Manual` (HTTP/SOCKS5 residensial), dan `Direct`.
     - Penyelarasan otomatis `locale` & `timezoneId` browser sesuai negara exit IP proxy.
     - Perlindungan SSRF ketat (memblokir host lokal/privat `127.0.0.1`, `10.*`, `192.168.*`, `169.254.*`) & penyembunyian kata sandi proxy di response API.
4. **Perlindungan Ritme Operasional**: Batas upload harian per akun (`daily_publish_limit`, default `5`), `cooldown_until` otomatis 2 jam jika terjadi checkpoint, dan pemanasan (*warm-up*) beranda Facebook natural sebelum upload.
5. **Jalur Standalone Worker Lokal (`/worker/`)**: Opsi menjalankan worker Playwright/Chromium di perangkat lokal operator (memakai IP residensial/Seluler Indonesia asli $0) sambil tetap terhubung ke dashboard GitHub Pages melalui Supabase.

---

## Rencana & Tahapan Kerja

- [x] **Tahap 1 — GitHub Actions & Pages Auto-Update**: Perbaikan `.github/workflows/deploy-pages.yml` (`npm install`), verifikasi build `VITE_BASE_PATH=/fb/`, `.nojekyll`, `404.html`, `version.json`, dan `setupAutoUpdate()`.
- [x] **Tahap 2 — Skema Database & Keamanan Anti-Blok (`006_anti_detect_proxies.sql`)**: Penambahan kolom proxy, engine stealth, `fingerprint_seed`, `viewport_width/height`, `safe_mode`, `daily_publish_limit`, `cooldown_until`, dan `last_warmup_at` pada PostgreSQL live.
- [x] **Tahap 3 — Engine CloakBrowser / Patchright + CloakHuman & Proxy Hunter**: Implementasi `server/browserEngine.ts`, `server/proxyManager.ts`, pembaruan `server/humanize.ts`, `server/integratedWorker.ts`, serta `worker/src/*`.
- [x] **Tahap 4 — UI Clean Modal `Anti-Blok & Proxy`**: Penambahan tombol & modal pengaturan Proxy/Auto-Finder/CloakBrowser Key/Mode Aman di `FacebookAccountsView.tsx`.
- [x] **Tahap 5 — Verifikasi Nyata End-to-End (`aboremosdra@gmail.com`)**: Uji unit test, fingerprint main-world browser, API + UI Proxy Discovery & Tes Proxy, penyimpanan pengaturan ke PostgreSQL, build GitHub Pages `/fb/`, serta compile & lint penuh.
