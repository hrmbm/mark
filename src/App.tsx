import React, { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  Inbox,
  KeyRound,
  LogOut,
  Menu,
  Package,
  Send,
  ShieldCheck,
  UserCircle,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import { useWorkspaceData } from './hooks/useWorkspaceData';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { AuthGate } from './components/AuthGate';
import { PWAInstallButton } from './components/PWAInstallButton';
import { FacebookAccountsView } from './components/FacebookAccountsView';
import { MyProductsView } from './components/MyProductsView';
import { UploadQueueView } from './components/UploadQueueView';
import { LiveInboxView } from './components/LiveInboxView';
import { RemoteBrowserModal } from './components/RemoteBrowserModal';
import {
  getWorkerConfig,
  saveWorkerConfig,
  type WorkerConfigState,
} from './lib/workerClient';
import type { MainMenu, SocialAccountRow } from './types/workspace';

const MAIN_MENUS: Array<{ id: MainMenu; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'accounts', label: 'Akun Facebook', icon: Users },
  { id: 'products', label: 'Produk Saya', icon: Package },
  { id: 'queue', label: 'Antrean & Status Upload', icon: Send },
  { id: 'inbox', label: 'Pesan Masuk (Live)', icon: Inbox },
];

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeMenu, setActiveMenu] = useState<MainMenu>('accounts');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [workerConfig, setWorkerConfig] = useState<WorkerConfigState>(() => getWorkerConfig());
  const workerUrl = workerConfig.url;

  const handleUpdateWorkerConfig = (next: WorkerConfigState) => {
    const saved = saveWorkerConfig(next);
    setWorkerConfig(saved);
    return saved;
  };

  const [remoteViewer, setRemoteViewer] = useState<{
    account: SocialAccountRow;
    viewerUrl: string;
  } | null>(null);
  const [cookieAccountTrigger, setCookieAccountTrigger] = useState<string | null>(null);

  const [showAccountDialog, setShowAccountDialog] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [pwMessage, setPwMessage] = useState<string | null>(null);
  const [updatingPw, setUpdatingPw] = useState(false);

  const isOnline = useOnlineStatus();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthReady(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const { data, loading, error, incomingToast, dismissToast, refresh } = useWorkspaceData(session);

  const unreadInboxCount = data.conversations.reduce((sum, c) => sum + (c.unread_count || 0), 0);
  const activeUploadCount = data.publishingJobs.filter(
    (j) =>
      j.status === 'pending' ||
      j.status === 'running' ||
      j.status === 'filling_form' ||
      j.status === 'needs_captcha'
  ).length;

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      setPwMessage('Kata sandi baru minimal 6 karakter.');
      return;
    }
    setUpdatingPw(true);
    setPwMessage(null);
    try {
      const { error: err } = await supabase.auth.updateUser({ password: newPassword });
      if (err) throw err;
      setNewPassword('');
      setPwMessage('Kata sandi berhasil diperbarui.');
    } catch (err) {
      setPwMessage(err instanceof Error ? err.message : 'Gagal memperbarui kata sandi.');
    } finally {
      setUpdatingPw(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Memuat aplikasi...
      </div>
    );
  }

  if (!session) {
    return <AuthGate />;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Sidebar Desktop */}
      <aside className="hidden md:flex w-60 flex-col border-r border-slate-200 bg-white shrink-0">
        <div className="flex h-14 items-center gap-2.5 border-b border-slate-200 px-4">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <span className="font-display text-sm font-bold tracking-tight text-slate-900 truncate">
            Omni Marketplace
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Menu Utama">
          {MAIN_MENUS.map((item) => {
            const Icon = item.icon;
            const active = activeMenu === item.id;
            const count =
              item.id === 'inbox' && unreadInboxCount > 0
                ? unreadInboxCount
                : item.id === 'queue' && activeUploadCount > 0
                ? activeUploadCount
                : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveMenu(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {count !== null && (
                  <span
                    className={`font-mono text-[11px] font-semibold tabular-nums ${
                      active ? 'text-sky-300' : 'text-sky-700'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Drawer Mobile */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 flex w-64 flex-col border-r border-slate-200 bg-white">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
              <span className="font-display text-sm font-bold text-slate-900">Omni Marketplace</span>
              <button
                type="button"
                aria-label="Tutup menu"
                onClick={() => setMobileNavOpen(false)}
                className="rounded p-1.5 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {MAIN_MENUS.map((item) => {
                const Icon = item.icon;
                const active = activeMenu === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveMenu(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Kolom Utama */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 lg:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Buka menu"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 md:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-xs font-medium text-slate-500 truncate">
              {MAIN_MENUS.find((m) => m.id === activeMenu)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />

            <button
              type="button"
              aria-label="Akun & Kata Sandi"
              onClick={() => {
                setPwMessage(null);
                setShowAccountDialog(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 max-w-[210px] whitespace-nowrap shrink-0"
            >
              <UserCircle className="h-4 w-4 shrink-0 text-slate-500" />
              <span className="hidden sm:inline truncate">
                {data.profile?.full_name || session.user.email}
              </span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1320px] flex-1 p-4 lg:p-6">
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              {error}
            </div>
          )}

          {loading && data.accounts.length === 0 && data.products.length === 0 ? (
            <div className="space-y-4">
              <div className="h-20 rounded-xl bg-slate-200/70 animate-pulse" />
              <div className="h-44 rounded-xl bg-slate-200/70 animate-pulse" />
            </div>
          ) : (
            <>
              {activeMenu === 'accounts' && (
                <FacebookAccountsView
                  userId={session.user.id}
                  accessToken={session.access_token}
                  workerUrl={workerUrl}
                  workerConfig={workerConfig}
                  onUpdateWorkerConfig={handleUpdateWorkerConfig}
                  accounts={data.accounts}
                  initialCookieAccountId={cookieAccountTrigger}
                  onClearInitialCookieAccount={() => setCookieAccountTrigger(null)}
                  onRefresh={refresh}
                  onOpenViewer={(account, viewerUrl) => setRemoteViewer({ account, viewerUrl })}
                />
              )}

              {activeMenu === 'products' && (
                <MyProductsView
                  userId={session.user.id}
                  accessToken={session.access_token}
                  workerUrl={workerUrl}
                  products={data.products}
                  productImages={data.productImages}
                  accounts={data.accounts}
                  onRefresh={refresh}
                  onGoToQueue={() => setActiveMenu('queue')}
                  onGoToAccounts={() => setActiveMenu('accounts')}
                />
              )}

              {activeMenu === 'queue' && (
                <UploadQueueView
                  accessToken={session.access_token}
                  workerUrl={workerUrl}
                  jobs={data.publishingJobs}
                  listings={data.listings}
                  accounts={data.accounts}
                  onRefresh={refresh}
                  onOpenViewer={(account, viewerUrl) => setRemoteViewer({ account, viewerUrl })}
                  onGoToProducts={() => setActiveMenu('products')}
                />
              )}

              {activeMenu === 'inbox' && (
                <LiveInboxView
                  userId={session.user.id}
                  accessToken={session.access_token}
                  workerUrl={workerUrl}
                  accounts={data.accounts}
                  customers={data.customers}
                  conversations={data.conversations}
                  messages={data.messages}
                  outboundMessages={data.outboundMessages}
                  onRefresh={refresh}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Live Remote Browser Modal */}
      {remoteViewer && (
        <RemoteBrowserModal
          accountId={remoteViewer.account.id}
          accountName={remoteViewer.account.account_name}
          viewerUrl={remoteViewer.viewerUrl}
          workerUrl={workerUrl}
          accessToken={session.access_token}
          onClose={() => setRemoteViewer(null)}
          onSwitchToCookies={(accId) => {
            setRemoteViewer(null);
            setActiveMenu('accounts');
            setCookieAccountTrigger(accId);
          }}
          onStatusUpdated={refresh}
        />
      )}

      {/* Modal Ganti Password & Logout */}
      {showAccountDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Pengaturan Akun</h2>
              <button
                type="button"
                onClick={() => setShowAccountDialog(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="text-xs text-slate-600">
              Masuk sebagai <strong className="text-slate-900">{session.user.email}</strong>
            </div>

            <form onSubmit={handleUpdatePassword} className="space-y-3 border-t border-slate-100 pt-4">
              <label htmlFor="new-pw" className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <KeyRound className="h-3.5 w-3.5" />
                Ganti Kata Sandi Akun Dashboard
              </label>
              <input
                id="new-pw"
                type="password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Kata sandi baru (minimal 6 karakter)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
              />
              {pwMessage && <p className="text-xs text-slate-700">{pwMessage}</p>}
              <button
                type="submit"
                disabled={updatingPw}
                className="w-full rounded-lg border border-slate-300 bg-white py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                {updatingPw ? 'Menyimpan...' : 'Perbarui Kata Sandi'}
              </button>
            </form>

            <div className="border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={async () => {
                  await supabase.auth.signOut();
                  setSession(null);
                  setShowAccountDialog(false);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 py-2 text-xs font-medium text-white hover:bg-red-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                Keluar (Logout)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notifikasi Pesan Masuk Real-time */}
      {incomingToast && (
        <div className="fixed bottom-4 right-4 z-50 flex max-w-sm items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
          <Inbox className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-900">{incomingToast.sender}</div>
            <p className="mt-0.5 text-xs text-slate-600 line-clamp-2">{incomingToast.preview}</p>
            <button
              type="button"
              onClick={() => {
                setActiveMenu('inbox');
                dismissToast();
              }}
              className="mt-1.5 text-xs font-medium text-sky-700 hover:underline"
            >
              Buka Pesan Masuk
            </button>
          </div>
          <button
            type="button"
            aria-label="Tutup notifikasi"
            onClick={dismissToast}
            className="text-slate-400 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-2 text-xs font-medium text-white">
          <WifiOff className="h-3.5 w-3.5" />
          Koneksi internet terputus
        </div>
      )}
    </div>
  );
}
