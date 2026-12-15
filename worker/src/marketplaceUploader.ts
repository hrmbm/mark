import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright';
import { supabaseAdmin } from './config.js';
import {
  inspectFacebookSession,
  navigateResilient,
  uploadScreenshotProof,
  withAccountNavigationRecovery,
} from './browserManager.js';

const CONDITION_LABELS: Record<string, string[]> = {
  new: ['Baru', 'New'],
  like_new: ['Bekas - Seperti Baru', 'Used - Like New', 'Like New'],
  used_good: ['Bekas - Baik', 'Used - Good', 'Good'],
  used_fair: ['Bekas - Cukup', 'Used - Fair', 'Fair'],
};

function isAllowedRemoteImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function downloadImagesToTemp(urls: string[], tempDir: string): Promise<string[]> {
  fs.mkdirSync(tempDir, { recursive: true });
  const files: string[] = [];

  for (let i = 0; i < Math.min(urls.length, 10); i++) {
    const url = urls[i];
    if (!isAllowedRemoteImageUrl(url)) continue;
    try {
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const contentType = resp.headers.get('content-type') || 'image/jpeg';
      const ext = contentType.includes('png')
        ? 'png'
        : contentType.includes('webp')
        ? 'webp'
        : 'jpg';
      const arrBuf = await resp.arrayBuffer();
      const filePath = path.join(tempDir, `photo-${i + 1}.${ext}`);
      fs.writeFileSync(filePath, Buffer.from(arrBuf));
      files.push(filePath);
    } catch {
      // Skip unreadable photo
    }
  }
  return files;
}

async function fillFirstVisible(page: Page, selectors: string[], value: string): Promise<boolean> {
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if ((await loc.count()) > 0 && (await loc.isVisible())) {
        await loc.click({ timeout: 3000 });
        await loc.fill(value, { timeout: 5000 });
        return true;
      }
    } catch {
      // Try next selector
    }
  }
  return false;
}

async function selectDropdownOption(
  page: Page,
  triggerSelectors: string[],
  candidateTexts: string[]
): Promise<boolean> {
  for (const sel of triggerSelectors) {
    try {
      const trigger = page.locator(sel).first();
      if ((await trigger.count()) > 0 && (await trigger.isVisible())) {
        await trigger.click({ timeout: 4000 });
        await page.waitForTimeout(600);
        for (const text of candidateTexts) {
          const opt = page
            .locator('[role="option"], [role="menuitem"], [role="menuitemradio"], span')
            .filter({ hasText: new RegExp(text, 'i') })
            .first();
          if ((await opt.count()) > 0 && (await opt.isVisible())) {
            await opt.click({ timeout: 3000 });
            await page.waitForTimeout(300);
            return true;
          }
        }
        // Fallback: click first visible option if category text didn't match exactly
        const fallbackOpt = page.locator('[role="option"], [role="menuitem"]').first();
        if ((await fallbackOpt.count()) > 0 && (await fallbackOpt.isVisible())) {
          await fallbackOpt.click({ timeout: 3000 });
          return true;
        }
      }
    } catch {
      // Continue
    }
  }
  return false;
}

async function updateJobState(
  jobId: string,
  listingId: string | null,
  jobPatch: Record<string, unknown>,
  listingPatch?: Record<string, unknown>
) {
  if (!supabaseAdmin) return;
  await supabaseAdmin.from('publishing_jobs').update(jobPatch).eq('id', jobId);
  if (listingId && listingPatch) {
    await supabaseAdmin.from('listings').update(listingPatch).eq('id', listingId);
  }
}

export async function runMarketplaceUploadJob(jobId: string): Promise<void> {
  if (!supabaseAdmin) throw new Error('Supabase admin belum terkonfigurasi di worker.');

  const { data: job, error: jobErr } = await supabaseAdmin
    .from('publishing_jobs')
    .select('*')
    .eq('id', jobId)
    .single();

  if (jobErr || !job) throw new Error('Antrean upload tidak ditemukan.');
  if (!job.account_id || !job.product_id) {
    await updateJobState(
      jobId,
      job.listing_id,
      {
        status: 'failed',
        progress_step: 'Gagal',
        error_message: 'Akun Facebook atau produk tidak lengkap.',
      },
      { status: 'failed', worker_status_detail: 'Akun atau produk tidak lengkap.' }
    );
    return;
  }

  const [{ data: product }, { data: images }, { data: listing }] = await Promise.all([
    supabaseAdmin.from('products').select('*').eq('id', job.product_id).single(),
    supabaseAdmin
      .from('product_images')
      .select('*')
      .eq('product_id', job.product_id)
      .order('sort_order', { ascending: true }),
    job.listing_id
      ? supabaseAdmin.from('listings').select('*').eq('id', job.listing_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  if (!product) {
    await updateJobState(jobId, job.listing_id, {
      status: 'failed',
      progress_step: 'Gagal',
      error_message: 'Data produk tidak ditemukan.',
    });
    return;
  }

  const tempDir = path.join(os.tmpdir(), `omni-upload-${jobId}`);

  try {
    await updateJobState(
      jobId,
      job.listing_id,
      { status: 'running', progress_step: 'Membuka Halaman FB Marketplace', error_message: null },
      { status: 'uploading', worker_status_detail: 'Membuka halaman pembuatan iklan FB...' }
    );

    const imageUrls = (images || []).map((img: { storage_url: string }) => img.storage_url);
    const localPhotoPaths = await downloadImagesToTemp(imageUrls, tempDir);

    const catLower = String(product.category_name || '').toLowerCase();
    const isVehicle = catLower.includes('kendaraan') || catLower.includes('vehicle');
    const isRental = catLower.includes('properti') || catLower.includes('sewa');
    const createPath = isVehicle
      ? '/marketplace/create/vehicle'
      : isRental
      ? '/marketplace/create/rental'
      : '/marketplace/create/item';
    const supportsCondition = !isVehicle && !isRental && !catLower.includes('gratis');
    const mergedAttributes: Record<string, string> = {
      ...((product.attributes as Record<string, string>) || {}),
      ...((listing?.attributes as Record<string, string>) || {}),
    };

    const ATTR_FIELD_MAP: Array<{ key: string; type: 'text' | 'select'; labels: string[] }> = [
      { key: 'jenis_kendaraan', type: 'select', labels: ['Jenis kendaraan', 'Vehicle type'] },
      { key: 'tahun', type: 'text', labels: ['Tahun', 'Year'] },
      { key: 'merek', type: 'text', labels: ['Merek', 'Brand', 'Make'] },
      { key: 'model', type: 'text', labels: ['Model', 'Nama model'] },
      { key: 'jarak_tempuh', type: 'text', labels: ['Jarak tempuh', 'Mileage'] },
      { key: 'transmisi', type: 'select', labels: ['Transmisi', 'Transmission'] },
      { key: 'bahan_bakar', type: 'select', labels: ['Jenis bahan bakar', 'Fuel type'] },
      { key: 'warna_eksterior', type: 'text', labels: ['Warna eksterior', 'Exterior color'] },
      { key: 'warna_interior', type: 'text', labels: ['Warna interior', 'Interior color'] },
      { key: 'kondisi_kendaraan', type: 'select', labels: ['Kondisi kendaraan', 'Vehicle condition'] },
      { key: 'tipe_iklan', type: 'select', labels: ['Tipe penawaran', 'Listing type'] },
      { key: 'jenis_properti', type: 'select', labels: ['Jenis properti', 'Property type'] },
      { key: 'kamar_tidur', type: 'text', labels: ['Kamar tidur', 'Bedrooms'] },
      { key: 'kamar_mandi', type: 'text', labels: ['Kamar mandi', 'Bathrooms'] },
      { key: 'luas_m2', type: 'text', labels: ['Luas', 'Square feet'] },
      { key: 'perabotan', type: 'select', labels: ['Perabotan', 'Furnished'] },
      { key: 'ukuran', type: 'text', labels: ['Ukuran', 'Size'] },
      { key: 'warna', type: 'text', labels: ['Warna', 'Color'] },
      { key: 'bahan', type: 'text', labels: ['Bahan', 'Material'] },
      { key: 'kapasitas_penyimpanan', type: 'text', labels: ['Kapasitas penyimpanan', 'Storage'] },
      { key: 'platform', type: 'text', labels: ['Platform', 'Format'] },
      { key: 'ketersediaan', type: 'select', labels: ['Ketersediaan', 'Availability'] },
      { key: 'tag_produk', type: 'text', labels: ['Tag produk', 'Product tags'] },
    ];

    const targetCreateUrl = `https://www.facebook.com${createPath}`;
    await withAccountNavigationRecovery(job.account_id, targetCreateUrl, async (context) => {
      const page = context.pages()[0] || (await context.newPage());
      await page.bringToFront();

      await navigateResilient(page, targetCreateUrl, 60000);
      await page.waitForTimeout(2500);

      const sessionCheck = await inspectFacebookSession(context, page);
      if (!sessionCheck.loggedIn) {
        const shotUrl = await uploadScreenshotProof(job.owner_id, `auth-required-${jobId}`, page);
        await supabaseAdmin!
          .from('social_accounts')
          .update({
            session_status: sessionCheck.checkpoint ? 'checkpoint' : 'logged_out',
            novnc_active: true,
            last_checked_at: new Date().toISOString(),
          })
          .eq('id', job.account_id);

        await updateJobState(
          jobId,
          job.listing_id,
          {
            status: 'needs_captcha',
            progress_step: sessionCheck.checkpoint
              ? 'Butuh Verifikasi CAPTCHA'
              : 'Butuh Login Ulang',
            screenshot_url: shotUrl,
            error_message: sessionCheck.checkpoint
              ? 'Facebook meminta verifikasi keamanan / CAPTCHA. Buka Live Browser untuk menyelesaikan.'
              : 'Akun Facebook belum login. Buka Live Browser dan login terlebih dahulu.',
          },
          {
            status: 'needs_user_action',
            proof_screenshot_url: shotUrl,
            worker_status_detail: 'Menunggu verifikasi / login user di Live Browser.',
          }
        );
        return;
      }

      await updateJobState(
        jobId,
        job.listing_id,
        { status: 'filling_form', progress_step: 'Sedang Mengisi Form' },
        { status: 'uploading', worker_status_detail: 'Mengunggah foto & mengisi formulir...' }
      );

      // 1. Upload photos to Facebook Marketplace file input
      if (localPhotoPaths.length > 0) {
        const fileInput = page.locator('input[type="file"][accept*="image"], input[type="file"]').first();
        if ((await fileInput.count()) > 0) {
          await fileInput.setInputFiles(localPhotoPaths);
          await page.waitForTimeout(2000);
        }
      }

      const titleText = String(listing?.title || product.name).slice(0, 100);
      const priceText = String(Math.round(Number(listing?.price ?? product.price ?? 0)));
      const descriptionText = String(listing?.description || product.description || '');
      const locationText = String(listing?.location || product.location || '').trim();

      if (createPath === '/marketplace/create/item') {
        await fillFirstVisible(
          page,
          [
            'input[aria-label*="Title" i]',
            'input[aria-label*="Judul" i]',
            'label:has-text("Title") input',
            'label:has-text("Judul") input',
          ],
          titleText
        );
      }

      // 3. Price
      await fillFirstVisible(
        page,
        [
          'input[aria-label*="Price" i]',
          'input[aria-label*="Harga" i]',
          'label:has-text("Price") input',
          'label:has-text("Harga") input',
        ],
        priceText
      );

      if (createPath === '/marketplace/create/item') {
        await selectDropdownOption(
          page,
          [
            '[aria-label*="Category" i]',
            '[aria-label*="Kategori" i]',
            'label:has-text("Category")',
            'label:has-text("Kategori")',
          ],
          [product.category_name || 'Miscellaneous', 'Lainnya', 'Miscellaneous', 'Electronics', 'Furniture']
        );
      }

      if (supportsCondition) {
        const conditionCandidates = CONDITION_LABELS[product.condition] || CONDITION_LABELS.new;
        await selectDropdownOption(
          page,
          [
            '[aria-label*="Condition" i]',
            '[aria-label*="Kondisi" i]',
            'label:has-text("Condition")',
            'label:has-text("Kondisi")',
          ],
          conditionCandidates
        );
      }

      for (const def of ATTR_FIELD_MAP) {
        const val = mergedAttributes[def.key];
        if (!val) continue;
        if (def.type === 'select') {
          await selectDropdownOption(
            page,
            def.labels.flatMap((l) => [`[aria-label*="${l}" i]`, `label:has-text("${l}")`]),
            [String(val)]
          );
        } else {
          await fillFirstVisible(
            page,
            def.labels.flatMap((l) => [`input[aria-label*="${l}" i]`, `label:has-text("${l}") input`]),
            String(val)
          );
        }
      }

      // 6. Description
      await fillFirstVisible(
        page,
        [
          'textarea[aria-label*="Description" i]',
          'textarea[aria-label*="Keterangan" i]',
          'textarea[aria-label*="Deskripsi" i]',
          'label:has-text("Description") textarea',
          'label:has-text("Keterangan") textarea',
        ],
        descriptionText
      );

      // 7. Location (if editable)
      if (locationText) {
        const locFilled = await fillFirstVisible(
          page,
          [
            'input[aria-label*="Location" i]',
            'input[aria-label*="Lokasi" i]',
          ],
          locationText
        );
        if (locFilled) {
          await page.waitForTimeout(1200);
          const suggestion = page.locator('[role="option"], [role="listbox"] [role="presentation"]').first();
          if ((await suggestion.count()) > 0 && (await suggestion.isVisible())) {
            await suggestion.click().catch(() => {});
          }
        }
      }

      await page.waitForTimeout(1000);

      // 8. Click Next / Berikutnya if multi-step
      const nextBtn = page
        .locator('[role="button"]:has-text("Next"), [role="button"]:has-text("Berikutnya"), button:has-text("Next"), button:has-text("Berikutnya")')
        .first();
      if ((await nextBtn.count()) > 0 && (await nextBtn.isVisible())) {
        await nextBtn.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(1500);
      }

      // 9. Click Publish / Terbitkan
      const publishBtn = page
        .locator(
          '[role="button"]:has-text("Publish"), [role="button"]:has-text("Terbitkan"), button:has-text("Publish"), button:has-text("Terbitkan")'
        )
        .first();

      if ((await publishBtn.count()) === 0 || !(await publishBtn.isVisible())) {
        const formShot = await uploadScreenshotProof(job.owner_id, `form-review-${jobId}`, page);
        await updateJobState(
          jobId,
          job.listing_id,
          {
            status: 'needs_captcha',
            progress_step: 'Butuh Verifikasi CAPTCHA',
            screenshot_url: formShot,
            error_message:
              'Tombol Terbitkan belum aktif (mungkin ada field wajib Facebook atau verifikasi). Buka Live Browser untuk cek langsung.',
          },
          {
            status: 'needs_user_action',
            proof_screenshot_url: formShot,
            worker_status_detail: 'Form sudah diisi, tombol Terbitkan butuh pemeriksaan user.',
          }
        );
        return;
      }

      await publishBtn.click({ timeout: 8000 });
      await page.waitForTimeout(5000);

      // Check post-publish CAPTCHA / checkpoint
      const postCheck = await inspectFacebookSession(context, page);
      if (postCheck.checkpoint || postCheck.captchaDetected) {
        const shotUrl = await uploadScreenshotProof(job.owner_id, `captcha-${jobId}`, page);
        await updateJobState(
          jobId,
          job.listing_id,
          {
            status: 'needs_captcha',
            progress_step: 'Butuh Verifikasi CAPTCHA',
            screenshot_url: shotUrl,
            error_message: 'Facebook meminta verifikasi CAPTCHA saat menerbitkan listing.',
          },
          {
            status: 'needs_user_action',
            proof_screenshot_url: shotUrl,
            worker_status_detail: 'Butuh verifikasi CAPTCHA di Live Browser.',
          }
        );
        return;
      }

      // Extract real FB listing URL if navigated to /marketplace/item/<id> or /marketplace/you/selling
      let finalListingUrl = page.url();
      if (!finalListingUrl.includes('/marketplace/item/')) {
        await page.goto('https://www.facebook.com/marketplace/you/selling', {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        }).catch(() => {});
        await page.waitForTimeout(2000);
        const firstMatchingLink = await page
          .locator(`a[href*="/marketplace/item/"]`)
          .first()
          .getAttribute('href')
          .catch(() => null);
        if (firstMatchingLink) {
          finalListingUrl = firstMatchingLink.startsWith('http')
            ? firstMatchingLink
            : `https://www.facebook.com${firstMatchingLink}`;
        }
      }

      const proofShot = await uploadScreenshotProof(job.owner_id, `published-${jobId}`, page);
      const nowIso = new Date().toISOString();

      await updateJobState(
        jobId,
        job.listing_id,
        {
          status: 'completed',
          progress_step: 'Tayang di FB',
          listing_url: finalListingUrl,
          screenshot_url: proofShot,
          error_message: null,
        },
        {
          status: 'published',
          listing_url: finalListingUrl,
          proof_screenshot_url: proofShot,
          published_at: nowIso,
          worker_status_detail: 'Berhasil tayang di Facebook Marketplace.',
        }
      );
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan upload otomatis.';
    await updateJobState(
      jobId,
      job.listing_id,
      {
        status: 'failed',
        progress_step: 'Gagal',
        error_message: message,
      },
      {
        status: 'failed',
        worker_status_detail: message,
      }
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
