import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatCurrency } from '../lib/domain';
import {
  base64ToUint8Array,
  computeHumanStaggerIso,
  downloadMarketplaceTemplateXlsx,
  parseMarketplaceSpreadsheetBuffer,
  type ParsedBulkRow,
  type ParsedImageSource,
} from '../lib/marketplaceImport';
import { triggerWorkerPublish } from '../lib/workerClient';
import type { SocialAccountRow } from '../types/workspace';

interface BulkXlsModalProps {
  userId: string;
  accessToken: string;
  workerUrl: string;
  accounts: SocialAccountRow[];
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

async function resolveImageToPublicUrl(
  img: ParsedImageSource,
  userId: string
): Promise<string> {
  if (img.kind === 'supabase_bucket' && img.bucketName && img.bucketPath) {
    const { data } = supabase.storage.from(img.bucketName).getPublicUrl(img.bucketPath);
    return data.publicUrl;
  }

  if (img.kind === 'base64' && img.base64Data) {
    const mime = img.mimeType || 'image/jpeg';
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
    const bytes = base64ToUint8Array(img.base64Data);
    const filePath = `${userId}/xls-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage
      .from('product-images')
      .upload(filePath, bytes, { contentType: mime, upsert: false });
    if (error) {
      throw new Error(`Upload gambar Base64 gagal: ${error.message}`);
    }
    const { data } = supabase.storage.from('product-images').getPublicUrl(filePath);
    return data.publicUrl;
  }

  return img.resolvedUrl || img.raw;
}

export const BulkXlsModal: React.FC<BulkXlsModalProps> = ({
  userId,
  accessToken,
  workerUrl,
  accounts,
  onClose,
  onSuccess,
}) => {
  const [fileName, setFileName] = useState<string>('');
  const [rows, setRows] = useState<ParsedBulkRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setFileName(file.name);
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMarketplaceSpreadsheetBuffer(buf, accounts);
      if (parsed.length === 0) {
        setParseError('Tidak ada baris produk yang terbaca dari file.');
        setRows([]);
      } else {
        setRows(parsed);
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Gagal membaca file XLS/CSV.');
      setRows([]);
    } finally {
      e.target.value = '';
    }
  };

  const validRows = rows.filter((r) => r.errors.length === 0 && r.matchedAccounts.length > 0);
  const totalJobs = validRows.reduce((sum, r) => sum + r.matchedAccounts.length, 0);

  const handleConfirmImport = async () => {
    if (validRows.length === 0 || submitting) return;
    setSubmitting(true);
    setParseError(null);

    try {
      let stepCursor = 0;
      const immediateJobIds: string[] = [];

      for (let i = 0; i < validRows.length; i++) {
        const row = validRows[i];
        setProgressText(`Memproses ${i + 1}/${validRows.length}: ${row.judul}`);

        const resolvedUrls: string[] = [];
        for (const img of row.images) {
          const url = await resolveImageToPublicUrl(img, userId);
          if (url) resolvedUrls.push(url);
        }

        const skuValue =
          row.sku || `XLS-${Date.now().toString(36).toUpperCase()}-${i + 1}`;

        const { data: prodRow, error: prodErr } = await supabase
          .from('products')
          .upsert(
            {
              owner_id: userId,
              sku: skuValue,
              name: row.judul,
              description: row.deskripsi,
              category_name: row.kategori,
              price: row.harga,
              currency: 'IDR',
              condition: row.kondisi,
              quantity: 1,
              location: row.lokasi || row.matchedAccounts[0]?.location || '',
              attributes: row.attributes,
              status: 'active',
            },
            { onConflict: 'owner_id,sku' }
          )
          .select('id')
          .single();

        if (prodErr) throw prodErr;

        await supabase.from('product_images').delete().eq('product_id', prodRow.id);
        if (resolvedUrls.length > 0) {
          const { error: imgErr } = await supabase.from('product_images').insert(
            resolvedUrls.map((url, idx) => ({
              owner_id: userId,
              product_id: prodRow.id,
              storage_url: url,
              sort_order: idx,
              is_primary: idx === 0,
            }))
          );
          if (imgErr) throw imgErr;
        }

        for (let aIdx = 0; aIdx < row.matchedAccounts.length; aIdx++) {
          const acc = row.matchedAccounts[aIdx];
          const scheduledIso = computeHumanStaggerIso(
            row.scheduledForIso,
            aIdx === 0 && i === 0 ? 0 : stepCursor,
            row.jedaMenit
          );
          stepCursor += 1;

          const isFuture = Date.parse(scheduledIso) > Date.now() + 15000;

          const { data: listing, error: listErr } = await supabase
            .from('listings')
            .insert({
              owner_id: userId,
              product_id: prodRow.id,
              account_id: acc.id,
              title: row.judul,
              description: row.deskripsi,
              price: row.harga,
              currency: 'IDR',
              location: row.lokasi || acc.location || '',
              attributes: row.attributes,
              publishing_mode: 'human_assisted',
              status: 'queued',
              metric_source: 'manually_recorded',
              worker_status_detail: isFuture
                ? `Terjadwal ${new Date(scheduledIso).toLocaleString('id-ID')}`
                : 'Menunggu antrean worker...',
            })
            .select('id')
            .single();

          if (listErr) throw listErr;

          const { data: job, error: jobErr } = await supabase
            .from('publishing_jobs')
            .insert({
              owner_id: userId,
              job_name: row.judul,
              listing_id: listing.id,
              account_id: acc.id,
              product_id: prodRow.id,
              publishing_mode: 'human_assisted',
              scheduled_for: scheduledIso,
              status: 'pending',
              progress_step: isFuture ? 'Terjadwal' : 'Menunggu',
              requires_manual_action: false,
            })
            .select('id')
            .single();

          if (jobErr) throw jobErr;

          if (!isFuture) {
            immediateJobIds.push(job.id);
          }
        }
      }

      if (workerUrl && immediateJobIds.length > 0) {
        for (const jobId of immediateJobIds) {
          triggerWorkerPublish(workerUrl, accessToken, jobId).catch(() => {});
        }
      }

      await onSuccess();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Gagal memproses import massal.');
    } finally {
      setSubmitting(false);
      setProgressText(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 text-slate-800" />
            <h2 className="text-base font-semibold text-slate-900">
              Import &amp; Jadwal Massal (XLS / XLSX / CSV)
            </h2>
          </div>
          <button
            type="button"
            aria-label="Tutup modal import XLS"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => downloadMarketplaceTemplateXlsx(accounts)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download Template .XLSX
            </button>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800">
              <Upload className="h-3.5 w-3.5" />
              {fileName ? `Ganti File (${fileName})` : 'Pilih File .XLSX / .XLS / .CSV'}
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            {rows.length > 0 && (
              <span className="ml-auto font-mono text-xs text-slate-600 tabular-nums">
                {validRows.length}/{rows.length} produk valid · {totalJobs} antrean upload
              </span>
            )}
          </div>

          {parseError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
              {parseError}
            </div>
          )}

          {rows.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Produk</th>
                    <th className="px-3 py-2.5 font-medium">Harga</th>
                    <th className="px-3 py-2.5 font-medium">Akun FB</th>
                    <th className="px-3 py-2.5 font-medium">Jadwal</th>
                    <th className="px-3 py-2.5 font-medium">Gambar</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.rowNumber} className={r.errors.length > 0 ? 'bg-red-50/40' : ''}>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900">{r.judul || '(Kosong)'}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.kategori} · {r.lokasi || '-'}
                          {Object.keys(r.attributes).length > 0 && (
                            <span className="ml-1 text-slate-400">
                              ({Object.entries(r.attributes)
                                .slice(0, 3)
                                .map(([k, v]) => `${k}: ${v}`)
                                .join(', ')})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {formatCurrency(r.harga)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {r.matchedAccounts.map((a) => a.account_name).join(', ') || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-600 whitespace-nowrap">
                        {new Date(r.scheduledForIso).toLocaleString('id-ID')}
                        {r.jedaMenit > 0 && r.matchedAccounts.length > 1 && (
                          <span className="block text-[10px] text-slate-400">
                            +{r.jedaMenit}m/akun
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {r.images.length} foto
                        {r.images.length > 0 && (
                          <span className="block text-[10px] text-slate-500">
                            {Array.from(new Set(r.images.map((i) => i.kind))).join(', ')}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {r.errors.length > 0 ? (
                          <span className="text-red-700 font-medium">{r.errors.join(' ')}</span>
                        ) : r.warnings.length > 0 ? (
                          <span className="text-amber-700">{r.warnings.join(' ')}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Siap
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="text-xs text-slate-600">
            {progressText && (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {progressText}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={submitting || validRows.length === 0}
              onClick={handleConfirmImport}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {submitting ? 'Menyimpan...' : `Simpan & Jadwalkan (${totalJobs})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
