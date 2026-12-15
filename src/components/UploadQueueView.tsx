import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Monitor,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  openRemoteLoginBrowser,
  triggerWorkerPublish,
  triggerWorkerPublishDue,
} from '../lib/workerClient';
import type {
  ListingRow,
  PublishingJobRow,
  SocialAccountRow,
} from '../types/workspace';

interface UploadQueueViewProps {
  accessToken: string;
  workerUrl: string;
  jobs: PublishingJobRow[];
  listings: ListingRow[];
  accounts: SocialAccountRow[];
  onRefresh: () => Promise<void>;
  onOpenViewer: (account: SocialAccountRow, viewerUrl: string) => void;
  onGoToProducts: () => void;
}

export const UploadQueueView: React.FC<UploadQueueViewProps> = ({
  accessToken,
  workerUrl,
  jobs,
  listings,
  accounts,
  onRefresh,
  onOpenViewer,
  onGoToProducts,
}) => {
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const getStepBadge = (job: PublishingJobRow) => {
    const stepText = job.progress_step;
    if (job.status === 'completed') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {stepText || 'Tayang di FB'}
        </span>
      );
    }
    if (job.status === 'needs_captcha' || job.status === 'ready_for_manual') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
          <AlertTriangle className="h-3.5 w-3.5" />
          {stepText || 'Butuh Verifikasi CAPTCHA'}
        </span>
      );
    }
    if (job.status === 'running' || job.status === 'filling_form') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {stepText || 'Sedang Mengisi Form'}
        </span>
      );
    }
    if (job.status === 'failed' || job.status === 'cancelled') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
          <AlertTriangle className="h-3.5 w-3.5" />
          {job.status === 'cancelled' ? 'Dibatalkan' : stepText || 'Gagal'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
        <Clock className="h-3.5 w-3.5" />
        {stepText || 'Menunggu'}
      </span>
    );
  };

  const handleResolveInBrowser = async (job: PublishingJobRow) => {
    const acc = accounts.find((a) => a.id === job.account_id);
    if (!acc || !workerUrl) return;
    setBusyJobId(job.id);
    setErrorMsg(null);
    try {
      const res = await openRemoteLoginBrowser(workerUrl, accessToken, acc.id);
      onOpenViewer(acc, res.viewerUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuka Live Browser.');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleRetryJob = async (job: PublishingJobRow) => {
    setBusyJobId(job.id);
    setErrorMsg(null);
    try {
      await supabase
        .from('publishing_jobs')
        .update({
          status: 'pending',
          progress_step: 'Menunggu',
          scheduled_for: new Date().toISOString(),
          error_message: null,
        })
        .eq('id', job.id);
      if (job.listing_id) {
        await supabase
          .from('listings')
          .update({ status: 'queued', worker_status_detail: 'Mengulang upload...' })
          .eq('id', job.listing_id);
      }
      if (workerUrl) {
        await triggerWorkerPublish(workerUrl, accessToken, job.id);
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengulang upload.');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleRunDueJobs = async () => {
    if (!workerUrl) return;
    setBusyJobId('due');
    setErrorMsg(null);
    try {
      await triggerWorkerPublishDue(workerUrl, accessToken);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menjalankan antrean terjadwal.');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleDeleteJob = async (job: PublishingJobRow) => {
    setBusyJobId(job.id);
    try {
      await supabase.from('publishing_jobs').delete().eq('id', job.id);
      await onRefresh();
    } finally {
      setBusyJobId(null);
    }
  };

  const hasDueJobs = jobs.some(
    (j) => j.status === 'pending' && Date.parse(j.scheduled_for) <= Date.now()
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">
          Antrean &amp; Status Upload
        </h1>
        <div className="flex items-center gap-2 shrink-0">
          {hasDueJobs && workerUrl && (
            <button
              type="button"
              disabled={busyJobId === 'due'}
              onClick={handleRunDueJobs}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              Jalankan Antrean
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Muat Ulang
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {errorMsg}
        </div>
      )}

      {jobs.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
          <p className="text-sm font-semibold text-slate-900">Belum ada antrean upload</p>
          <button
            type="button"
            onClick={onGoToProducts}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
          >
            Buka Produk Saya
          </button>
        </div>
      ) : (
        <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {jobs.map((job) => {
            const acc = accounts.find((a) => a.id === job.account_id);
            const listing = listings.find((l) => l.id === job.listing_id);
            const realListingUrl = job.listing_url || listing?.listing_url;
            const proofShot = job.screenshot_url || listing?.proof_screenshot_url;

            return (
              <div key={job.id} className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="text-sm font-semibold text-slate-900 truncate">{job.job_name}</h2>
                    {getStepBadge(job)}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                    <span>Akun: {acc?.account_name || 'Tidak diketahui'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Jadwal: {new Date(job.scheduled_for).toLocaleString('id-ID')}
                    </span>
                  </div>

                  {job.error_message && (
                    <p className="text-xs text-red-700">{job.error_message}</p>
                  )}

                  {realListingUrl && (
                    <a
                      href={realListingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Lihat Iklan Asli di Facebook
                    </a>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {proofShot && (
                    <a
                      href={proofShot}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      Bukti Layar
                    </a>
                  )}

                  {(job.status === 'needs_captcha' || job.status === 'ready_for_manual') && acc && (
                    <button
                      type="button"
                      disabled={busyJobId === job.id || !workerUrl}
                      onClick={() => handleResolveInBrowser(job)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Monitor className="h-3.5 w-3.5" />
                      Selesaikan di Live Browser
                    </button>
                  )}

                  {(job.status === 'failed' || job.status === 'needs_captcha') && (
                    <button
                      type="button"
                      disabled={busyJobId === job.id}
                      onClick={() => handleRetryJob(job)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Coba Lagi
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label="Hapus antrean"
                    disabled={busyJobId === job.id}
                    onClick={() => handleDeleteJob(job)}
                    className="rounded-lg border border-slate-200 p-2 text-slate-400 hover:border-red-200 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
