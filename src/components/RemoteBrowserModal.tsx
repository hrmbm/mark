import React, { useState } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw, X } from 'lucide-react';
import {
  checkRemoteLoginStatus,
  closeRemoteBrowser,
} from '../lib/workerClient';

interface RemoteBrowserModalProps {
  accountId: string;
  accountName: string;
  viewerUrl: string;
  workerUrl: string;
  accessToken: string;
  onClose: () => void;
  onSwitchToCookies?: (accountId: string) => void;
  onStatusUpdated: () => Promise<void>;
}

export const RemoteBrowserModal: React.FC<RemoteBrowserModalProps> = ({
  accountId,
  accountName,
  viewerUrl,
  workerUrl,
  accessToken,
  onClose,
  onSwitchToCookies,
  onStatusUpdated,
}) => {
  const [checking, setChecking] = useState(false);
  const [closing, setClosing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleCheckLogin = async () => {
    setChecking(true);
    setStatusMessage(null);
    try {
      const res = await checkRemoteLoginStatus(workerUrl, accessToken, accountId);
      await onStatusUpdated();
      if (res.loggedIn) {
        setStatusMessage('Berhasil terhubung! Akun Facebook sudah login.');
      } else if (res.checkpoint) {
        setStatusMessage('Facebook meminta verifikasi keamanan / CAPTCHA. Selesaikan di layar di bawah.');
      } else {
        setStatusMessage('Belum login. Silakan ketik email, kata sandi, dan 2FA Facebook di layar di bawah.');
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Gagal mengecek status login.');
    } finally {
      setChecking(false);
    }
  };

  const handleCloseSession = async () => {
    setClosing(true);
    try {
      await closeRemoteBrowser(workerUrl, accessToken, accountId);
      await onStatusUpdated();
    } catch {
      // Ignore close failure
    } finally {
      setClosing(false);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 sm:p-6">
      <div className="flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 truncate">
              Layar Browser Remote · {accountName}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSwitchToCookies && (
              <button
                type="button"
                onClick={() => onSwitchToCookies(accountId)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Terkena 2FA? Pakai Cookies
              </button>
            )}

            <button
              type="button"
              onClick={handleCheckLogin}
              disabled={checking}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              {checking ? 'Mengecek...' : 'Cek Status Login'}
            </button>

            <a
              href={viewerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Buka di Tab Baru
            </a>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Sembunyikan
            </button>

            <button
              type="button"
              onClick={handleCloseSession}
              disabled={closing}
              aria-label="Tutup layar browser"
              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
            >
              <X className="h-3.5 w-3.5" />
              Tutup Browser
            </button>
          </div>
        </div>

        {statusMessage && (
          <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-800">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>{statusMessage}</span>
          </div>
        )}

        <div className="relative flex-1 bg-slate-950">
          <iframe
            title={`Remote Browser ${accountName}`}
            src={viewerUrl}
            className="h-full w-full border-0"
            allow="clipboard-read; clipboard-write"
          />
        </div>
      </div>
    </div>
  );
};
