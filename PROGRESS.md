# OMNI MARKETPLACE — CATATAN PROGRES

## Ringkasan Status Terkini
Seluruh pembaruan inti telah selesai dibangun, diterapkan langsung ke database produksi, dan diuji secara nyata end-to-end dengan akun **`aboremosdra@gmail.com`**:
1. **Workflow GitHub Pages (`deploy-pages.yml`)** diperbaiki agar tidak gagal akibat `package-lock.json` yang tidak sinkron (`xlsx@0.18.5`).
2. **Akar Masalah Cookies Cepat Diblokir** telah diatasi secara menyeluruh dari sisi jaringan/proxy, pola polling, sinkronisasi sidik jari browser, hingga engine anti-detect **CloakBrowser + Patchright + CloakHuman**.
3. **Live Free Proxy Hunter & Pengaturan Anti-Blok per Akun** tersedia langsung di dashboard (`Akun Facebook → Anti-Blok & Proxy`).

---

## Log Kemajuan & Temuan Teknis

### 1. Perbaikan Halaman Putih GitHub Pages (`deploy-pages.yml`)
- **Temuan dari Log GitHub Actions**: Job build gagal pada `npm ci` dengan galat `EUSAGE: Missing: xlsx@0.18.5 from lock file`.
- **Perbaikan**: Mengganti langkah `npm ci` di `.github/workflows/deploy-pages.yml` menjadi `npm install --no-audit --no-fund` dan menjaga validasi `dist/index.html`, `dist/.nojekyll`, `dist/404.html`, serta `dist/version.json`.
- **Catatan Push**: Perubahan siap di-push ke repository GitHub `hrmbm/fb` (pastikan di GitHub **Settings → Pages → Source** dipilih **GitHub Actions**).

### 2. Audit & Pemecahan Masalah Blokir Cookies Facebook
1. **Eliminasi Polling Agresif**: Mengubah interval polling inbox latar belakang dari `20.000 ms` (20 detik) menjadi `600.000 ms` (10 menit), dengan pengecekan `cooldown_until` dan perlindungan `safe_mode`.
2. **Engine Stealth Berlapis (`server/browserEngine.ts`, `server/humanize.ts`)**:
   - **CloakBrowser Tier 1**: Integrasi `cloakbrowser@0.8.0` (`humanize: true`, `--fingerprint=<seed>`) saat `CLOAKBROWSER_LICENSE_KEY` (atau `CLOAKBROWSER_BINARY_PATH`) diisi lewat `.env` ataupun langsung melalui modal *Anti-Blok & Proxy*.
   - **Patchright + CloakHuman Tier 2 (Aktif Otomatis Tanpa Lisensi)**: Memakai `patchright@1.66.0` (tanpa kebocoran CDP `Runtime.enable`) di atas binary Chromium penuh (`Chrome/160`, `--headless=new`), dibungkus perilaku mouse Bezier `cloakbrowser/human`.
   - **Penyelarasan Identitas Browser**: UA asli sesuai platform/versi Chrome, sinkronisasi resolusi jendela dari cookie `wd`, pemblokiran IP lokal WebRTC UDP, `window.chrome.runtime` lengkap, serta spoofing Canvas/WebGL (`Intel UHD Graphics 630`) deterministik berbasis `fingerprint_seed` — tidak lagi membocorkan string `SwiftShader` maupun `HeadlessChrome`.
3. **Proxy Hunter & Penyelarasan Lokasi (`server/proxyManager.ts`)**:
   - Pengujian 2 tahap berkecepatan tinggi (~7–10 detik): Pre-filter TCP port (`1600ms`) pada pool seimbang (ProxyScrape, Monosans, Vakhov, TheSpeedX, Proxifly, GeoNode) → uji tunneling HTTPS `api.ipify.org` → cek akses langsung `https://www.facebook.com/robots.txt` + klasifikasi ISP/Residensial vs Datacenter (`ip-api.com` / `ipwho.is`) tanpa false positive.
   - Proteksi keamanan server: pemblokiran host lokal/privat (anti-SSRF), masking kredensial proxy di API response, serta otorisasi kepemilikan akun per user.
4. **Migrasi Database Live (`006_anti_detect_proxies.sql`)**: Seluruh 17 kolom konfigurasi anti-blok (`proxy_url`, `proxy_mode`, `proxy_country`, `proxy_exit_ip`, `proxy_isp`, `proxy_is_residential`, `proxy_timezone`, `proxy_locale`, `proxy_latency_ms`, `proxy_last_checked_at`, `browser_engine`, `fingerprint_seed`, `viewport_width`, `viewport_height`, `safe_mode`, `daily_publish_limit`, `cooldown_until`, `last_warmup_at`) telah diterapkan ke `public.social_accounts`.

---

## Hasil Verifikasi Nyata
| Pengujian | Cakupan & Kondisi Nyata | Hasil |
| :--- | :--- | :--- |
| Unit Tests (`proxyManager`, `cookieVault`, `domain`, `marketplaceImport`, `marketplaceCategories`) | 21 pengujian termasuk SSRF host blocking, masking kredensial, parsing `wd` viewport, konversi cookies | **21/21 LULUS** |
| Stealth Main-World Fingerprint (`browserEngine.ts`) | Halaman HTML lokal di dalam `patchright-cloakhuman` | **`webdriver: undefined`, UA `Chrome/160` selaras OS, WebGL `Intel UHD 630`, `chrome.runtime: true`, `1187px`** |
| Live E2E UI & API (`aboremosdra@gmail.com` @ port 3000) | Buka modal `Anti-Blok & Proxy` → `Cari Proxy Gratis` (`102.244.78.61:8089` ISP Residensial + `20.98.234.24:8080`) → `Tes Proxy` → `Simpan Pengaturan` → pulihkan DB | **LULUS (HTTP 200, 0 error konsol/halaman)** |
| Build & Simulasi GitHub Pages (`VITE_BASE_PATH=/fb/`) | `dist/.nojekyll`, `dist/404.html`, `dist/version.json`, render Playwright `/fb/` & `/fb/spa-fallback-test` | **LULUS (0 error)** |
| TypeScript & Lint (`compile_applet`, `lint_applet`, `worker tsc --noEmit`) | Pemeriksaan tipe & sintaks root dan folder `worker/` | **LULUS** |
