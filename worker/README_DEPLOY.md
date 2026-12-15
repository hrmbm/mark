# Panduan Menjalankan Browser Worker (Local Tanpa Secret atau VPS)

Worker ini menjalankan Playwright/Patchright Chromium serta otomasi Facebook Marketplace & Pesan Masuk secara real-time.

---

## Pilihan 1: Local (Tanpa Secret Apapun — Disarankan)

Anda **tidak perlu membuat `.env`**, **tidak perlu `service_role` key**, dan **tidak perlu menyewa server**.

1. Di folder root project, install lalu jalankan:
   ```bash
   npm install
   npm run dev
   ```
2. Server langsung aktif di `http://127.0.0.1:3000`:
   - Anda bisa langsung membuka `http://localhost:3000`, **atau**
   - Membuka dashboard GitHub Pages lalu memilih mode **Local (Tanpa Secret)** di tab **Akun Facebook** (otomatis terhubung ke `http://127.0.0.1:3000/api/worker`).

---

## Pilihan 2: VPS / Cloud (Docker + Caddy HTTPS atau Fly.io)

Gunakan pilihan ini jika ingin otomasi berjalan 24 jam di server VPS tanpa menyalakan komputer lokal.

### Opsi 2A: VPS Ubuntu + Docker + Caddy HTTPS Otomatis

1. Di VPS Ubuntu (minimal 2GB RAM), install Docker & Caddy:
   ```bash
   sudo apt update && sudo apt install -y docker.io caddy
   ```
2. Build & jalankan worker dengan volume persisten:
   ```bash
   cd worker
   docker build -t omni-fb-worker .
   docker run -d --name omni-fb-worker --restart unless-stopped \
     -p 127.0.0.1:8080:8080 \
     -v /var/lib/omni-fb-profiles:/data/fb-profiles \
     -e SUPABASE_URL="https://PROJECT_REF.supabase.co" \
     -e SUPABASE_SERVICE_ROLE_KEY="SERVICE_ROLE_KEY_ANDA" \
     -e WORKER_PUBLIC_URL="https://worker.domainanda.com" \
     -e ALLOWED_ORIGINS="https://USERNAME_GITHUB.github.io" \
     omni-fb-worker
   ```
3. Arahkan domain/subdomain ke IP VPS lalu aktifkan HTTPS otomatis lewat `/etc/caddy/Caddyfile`:
   ```caddy
   worker.domainanda.com {
       reverse_proxy 127.0.0.1:8080
   }
   ```
   Lalu `sudo systemctl reload caddy`.
4. Di dashboard (tab **Akun Facebook** → pilih **VPS / Cloud**), masukkan `https://worker.domainanda.com` lalu klik **Simpan & Tes**.

### Opsi 2B: Fly.io

1. Install Fly CLI lalu login:
   ```bash
   cd worker
   fly auth login
   ```
2. Buat aplikasi & disk persisten 3GB agar sesi login Facebook tidak hilang saat restart:
   ```bash
   cp fly.toml.example fly.toml
   fly launch --no-deploy --copy-config
   fly volumes create omni_fb_profiles --size 3 --region sin
   ```
3. Set variabel rahasia (isi nilai milik Anda, jangan bagikan ke publik):
   ```bash
   fly secrets set \
     SUPABASE_URL="https://PROJECT_REF.supabase.co" \
     SUPABASE_SERVICE_ROLE_KEY="SERVICE_ROLE_KEY_ANDA" \
     WORKER_PUBLIC_URL="https://NAMA_APP_ANDA.fly.dev" \
     ALLOWED_ORIGINS="https://USERNAME_GITHUB.github.io"
   ```
4. Deploy (`fly deploy`), lalu masukkan URL HTTPS worker Anda di mode **VPS / Cloud** pada dashboard.
