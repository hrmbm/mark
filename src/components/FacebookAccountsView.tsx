import React, { useEffect, useState } from 'react';
import {
  Laptop,
  CheckCircle2,
  Cookie,
  Globe,
  LogIn,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { SocialAccountRow } from '../types/workspace';
import {
  checkRemoteLoginStatus,
  checkWorkerHealth,
  clearFacebookCookies,
  DEFAULT_LOCAL_WORKER_URL,
  discoverFreeProxies,
  getAntiDetectStatus,
  importFacebookCookies,
  INTEGRATED_WORKER_BASE,
  isGitHubPagesOrigin,
  openRemoteLoginBrowser,
  saveAccountAntiDetect,
  saveCloakBrowserKey,
  testCustomProxy,
  type AntiDetectEngineStatus,
  type DiscoveredProxyItem,
  type ProxyTestResponse,
  type WorkerConfigState,
  type WorkerMode,
} from '../lib/workerClient';

interface FacebookAccountsViewProps {
  userId: string;
  accessToken: string;
  workerUrl: string;
  workerConfig: WorkerConfigState;
  onUpdateWorkerConfig: (next: WorkerConfigState) => WorkerConfigState;
  accounts: SocialAccountRow[];
  initialCookieAccountId?: string | null;
  onClearInitialCookieAccount?: () => void;
  onRefresh: () => Promise<void>;
  onOpenViewer: (account: SocialAccountRow, viewerUrl: string) => void;
}

export const FacebookAccountsView: React.FC<FacebookAccountsViewProps> = ({
  userId,
  accessToken,
  workerUrl,
  workerConfig,
  onUpdateWorkerConfig,
  accounts,
  initialCookieAccountId,
  onClearInitialCookieAccount,
  onRefresh,
  onOpenViewer,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [accountName, setAccountName] = useState('');
  const [location, setLocation] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [selectedMode, setSelectedMode] = useState<WorkerMode>(workerConfig.mode);
  const [workerUrlDraft, setWorkerUrlDraft] = useState(workerConfig.url);
  const [workerTokenDraft, setWorkerTokenDraft] = useState(workerConfig.token);
  const [testingWorker, setTestingWorker] = useState(false);
  const [workerCheckResult, setWorkerCheckResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [cookieModalAcc, setCookieModalAcc] = useState<SocialAccountRow | null>(null);
  const [cookieText, setCookieText] = useState('');
  const [importingCookies, setImportingCookies] = useState(false);
  const [clearingCookies, setClearingCookies] = useState(false);
  const [cookieError, setCookieError] = useState<string | null>(null);

  const [shieldModalAcc, setShieldModalAcc] = useState<SocialAccountRow | null>(null);
  const [engineStatus, setEngineStatus] = useState<AntiDetectEngineStatus | null>(null);
  const [proxyMode, setProxyMode] = useState<'auto' | 'manual' | 'direct'>('auto');
  const [proxyUrlInput, setProxyUrlInput] = useState('');
  const [proxyCountry, setProxyCountry] = useState('ID');
  const [browserEngine, setBrowserEngine] = useState<'auto' | 'cloakbrowser' | 'patchright'>('auto');
  const [safeMode, setSafeMode] = useState(true);
  const [dailyLimit, setDailyLimit] = useState(5);
  const [cloakKeyInput, setCloakKeyInput] = useState('');
  const [savingCloakKey, setSavingCloakKey] = useState(false);
  const [discoveringProxies, setDiscoveringProxies] = useState(false);
  const [discoveredProxies, setDiscoveredProxies] = useState<DiscoveredProxyItem[]>([]);
  const [testingProxy, setTestingProxy] = useState(false);
  const [proxyTestResult, setProxyTestResult] = useState<ProxyTestResponse | null>(null);
  const [savingShield, setSavingShield] = useState(false);
  const [shieldError, setShieldError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedMode(workerConfig.mode);
    setWorkerUrlDraft(workerConfig.url);
    setWorkerTokenDraft(workerConfig.token);
  }, [workerConfig]);

  const handleSelectWorkerMode = async (mode: WorkerMode) => {
    setSelectedMode(mode);
    setWorkerCheckResult(null);
    if (mode === 'local') {
      const defaultLocal = isGitHubPagesOrigin() ? DEFAULT_LOCAL_WORKER_URL : INTEGRATED_WORKER_BASE;
      const saved = onUpdateWorkerConfig({ mode: 'local', url: defaultLocal, token: '' });
      setWorkerUrlDraft(saved.url);
      setWorkerTokenDraft('');
      setTestingWorker(true);
      const health = await checkWorkerHealth(saved.url);
      setTestingWorker(false);
      setWorkerCheckResult(
        health
          ? { ok: true, message: `Worker Local aktif (${saved.url}) tanpa secret.` }
          : {
              ok: false,
              message: `Worker Local (${saved.url}) belum merespons. Jalankan "npm run dev" di komputer Anda (tanpa .env/secret).`,
            }
      );
    } else {
      const nextUrl =
        workerUrlDraft && !workerUrlDraft.includes('127.0.0.1') && !workerUrlDraft.includes('localhost') && !workerUrlDraft.startsWith('/')
          ? workerUrlDraft
          : '';
      const saved = onUpdateWorkerConfig({ mode: 'vps', url: nextUrl, token: workerTokenDraft });
      setWorkerUrlDraft(saved.url);
    }
  };

  const handleSaveAndTestWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    const saved = onUpdateWorkerConfig({
      mode: selectedMode,
      url: workerUrlDraft,
      token: selectedMode === 'local' ? '' : workerTokenDraft,
    });
    setWorkerUrlDraft(saved.url);
    if (!saved.url) {
      setWorkerCheckResult({ ok: false, message: 'Masukkan URL VPS Worker terlebih dahulu.' });
      return;
    }
    setTestingWorker(true);
    setWorkerCheckResult(null);
    const health = await checkWorkerHealth(saved.url);
    setTestingWorker(false);
    setWorkerCheckResult(
      health
        ? {
            ok: true,
            message:
              selectedMode === 'local'
                ? `Terhubung ke Worker Local (${saved.url}) tanpa secret.`
                : `Terhubung ke VPS Worker (${saved.url}).`,
          }
        : {
            ok: false,
            message:
              selectedMode === 'local'
                ? `Belum terhubung ke ${saved.url}. Jalankan "npm run dev" di komputer Anda tanpa mengisi secret apa pun.`
                : `Gagal terhubung ke ${saved.url}. Pastikan server VPS & HTTPS aktif.`,
          }
    );
  };

  useEffect(() => {
    if (!initialCookieAccountId) return;
    const found = accounts.find((a) => a.id === initialCookieAccountId);
    if (found) {
      setCookieError(null);
      setCookieText('');
      setCookieModalAcc(found);
      onClearInitialCookieAccount?.();
    }
  }, [initialCookieAccountId, accounts, onClearInitialCookieAccount]);

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountName.trim()) {
      setErrorMsg('Nama akun Facebook wajib diisi.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { error } = await supabase.from('social_accounts').insert({
        owner_id: userId,
        account_name: accountName.trim(),
        platform: 'facebook_marketplace',
        account_status: 'active',
        session_status: 'needs_login',
        proxy_mode: 'direct',
        location: location.trim() || null,
      });
      if (error) throw error;
      setAccountName('');
      setLocation('');
      setShowAdd(false);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah akun Facebook.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenBrowserLogin = async (acc: SocialAccountRow) => {
    setBusyId(acc.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await openRemoteLoginBrowser(workerUrl, accessToken, acc.id);
      await onRefresh();
      onOpenViewer(acc, res.viewerUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuka browser remote.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCheckStatus = async (acc: SocialAccountRow) => {
    setBusyId(acc.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await checkRemoteLoginStatus(workerUrl, accessToken, acc.id);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengecek status login.');
    } finally {
      setBusyId(null);
    }
  };

  const handleImportCookies = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cookieModalAcc) return;
    if (!cookieText.trim()) {
      setCookieError('Tempel cookies Facebook atau pilih file JSON/TXT terlebih dahulu.');
      return;
    }
    setImportingCookies(true);
    setCookieError(null);
    setSuccessMsg(null);
    try {
      const res = await importFacebookCookies(workerUrl, accessToken, cookieModalAcc.id, cookieText);
      await onRefresh();
      setCookieText('');
      setCookieModalAcc(null);
      setSuccessMsg(
        `Akun "${cookieModalAcc.account_name}" berhasil terhubung via cookies (${res.cookieCount} cookies tersimpan persisten).`
      );
    } catch (err) {
      setCookieError(err instanceof Error ? err.message : 'Gagal mengimpor cookies Facebook.');
    } finally {
      setImportingCookies(false);
    }
  };

  const handleClearCookies = async () => {
    if (!cookieModalAcc) return;
    setClearingCookies(true);
    setCookieError(null);
    try {
      await clearFacebookCookies(workerUrl, accessToken, cookieModalAcc.id);
      await onRefresh();
      setCookieModalAcc(null);
      setSuccessMsg(`Cookies untuk "${cookieModalAcc.account_name}" telah dihapus.`);
    } catch (err) {
      setCookieError(err instanceof Error ? err.message : 'Gagal menghapus cookies.');
    } finally {
      setClearingCookies(false);
    }
  };

  const handleCookieFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setCookieText(content);
      setCookieError(null);
    } catch {
      setCookieError('Gagal membaca file cookies.');
    } finally {
      e.target.value = '';
    }
  };

  const handleFormatCookiesToJson = () => {
    const raw = cookieText.trim();
    if (!raw) {
      setCookieError('Tempel data cookies terlebih dahulu untuk dikonversi ke JSON.');
      return;
    }
    try {
      if (raw.startsWith('[') || raw.startsWith('{')) {
        const parsed = JSON.parse(raw);
        setCookieText(JSON.stringify(parsed, null, 2));
        setCookieError(null);
        return;
      }
      const lines = raw.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
      const out: Array<Record<string, unknown>> = [];
      const toEpoch = (exp: string) => {
        if (!exp || /^session$/i.test(exp.trim())) return Math.floor(Date.now() / 1000) + 180 * 86400;
        const num = Number(exp);
        if (Number.isFinite(num) && num > 0) return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
        const ms = Date.parse(exp);
        return Number.isFinite(ms) ? Math.floor(ms / 1000) : Math.floor(Date.now() / 1000) + 180 * 86400;
      };
      const normSameSite = (v: string) => {
        const s = v.trim().toLowerCase();
        if (s === 'strict') return 'Strict';
        if (s === 'lax') return 'Lax';
        return 'None';
      };
      const isDevTools = lines.some((l) => {
        const c = l.split('\t');
        return c.length >= 4 && c[2]?.includes('facebook') && c[3]?.startsWith('/');
      });
      if (isDevTools) {
        for (const l of lines) {
          const c = l.split('\t');
          if (c.length < 4 || !c[0]) continue;
          const sameSite = normSameSite(c[8] || '');
          out.push({
            name: c[0].trim(),
            value: c[1] ?? '',
            domain: (c[2] || '.facebook.com').trim(),
            path: (c[3] || '/').trim() || '/',
            expires: toEpoch(c[4] || ''),
            httpOnly: c[6]?.trim() === '✓' || /^true|1$/i.test(c[6] || ''),
            secure: c[7]?.trim() === '✓' || /^true|1$/i.test(c[7] || '') || sameSite === 'None',
            sameSite,
          });
        }
      } else {
        for (const pair of raw.replace(/^cookie:\s*/i, '').split(/[;\r\n]+/)) {
          const idx = pair.indexOf('=');
          if (idx <= 0) continue;
          const name = pair.slice(0, idx).trim();
          const value = pair.slice(idx + 1).trim();
          if (name) {
            out.push({
              name,
              value,
              domain: '.facebook.com',
              path: '/',
              secure: true,
              httpOnly: ['xs', 'fr', 'datr', 'sb'].includes(name),
              sameSite: 'None',
            });
          }
        }
      }
      if (out.length === 0) {
        setCookieError('Format cookies tidak dikenali untuk dikonversi.');
        return;
      }
      setCookieText(JSON.stringify(out, null, 2));
      setCookieError(null);
    } catch {
      setCookieError('Gagal memformat cookies ke JSON.');
    }
  };

  const openShieldModal = async (acc: SocialAccountRow) => {
    setShieldModalAcc(acc);
    setProxyMode(acc.proxy_mode || 'auto');
    setProxyUrlInput(acc.proxy_url || '');
    setProxyCountry(acc.proxy_country || 'ID');
    setBrowserEngine(acc.browser_engine || 'auto');
    setSafeMode(acc.safe_mode !== false);
    setDailyLimit(acc.daily_publish_limit || 5);
    setProxyTestResult(null);
    setDiscoveredProxies([]);
    setShieldError(null);
    try {
      const status = await getAntiDetectStatus(workerUrl, accessToken);
      setEngineStatus(status);
    } catch {
      // Optional status fetch
    }
  };

  const handleDiscoverProxies = async () => {
    setDiscoveringProxies(true);
    setShieldError(null);
    try {
      const res = await discoverFreeProxies(workerUrl, accessToken, [proxyCountry || 'ID', 'SG', 'MY']);
      setDiscoveredProxies(res.proxies || []);
      if (!res.proxies || res.proxies.length === 0) {
        setShieldError('Belum ada proxy publik aktif yang merespons. Coba lagi atau masukkan proxy manual.');
      }
    } catch (err) {
      setShieldError(err instanceof Error ? err.message : 'Gagal mencari proxy gratis.');
    } finally {
      setDiscoveringProxies(false);
    }
  };

  const handleTestProxy = async () => {
    if (!proxyUrlInput.trim()) {
      setShieldError('Masukkan URL proxy terlebih dahulu untuk diuji.');
      return;
    }
    setTestingProxy(true);
    setShieldError(null);
    setProxyTestResult(null);
    try {
      const res = await testCustomProxy(workerUrl, accessToken, proxyUrlInput.trim());
      setProxyTestResult(res);
      if (res.country) setProxyCountry(res.country);
    } catch (err) {
      setShieldError(err instanceof Error ? err.message : 'Gagal menguji proxy.');
    } finally {
      setTestingProxy(false);
    }
  };

  const handleSaveCloakKey = async () => {
    setSavingCloakKey(true);
    setShieldError(null);
    try {
      const res = await saveCloakBrowserKey(workerUrl, accessToken, cloakKeyInput.trim());
      setEngineStatus(res);
      setCloakKeyInput('');
      setSuccessMsg(
        res.cloakBrowserConfigured
          ? 'CloakBrowser aktif sebagai engine utama.'
          : 'Kunci CloakBrowser dikosongkan.'
      );
    } catch (err) {
      setShieldError(err instanceof Error ? err.message : 'Gagal menyimpan kunci CloakBrowser.');
    } finally {
      setSavingCloakKey(false);
    }
  };

  const handleSaveShield = async (
    e?: React.FormEvent,
    opts?: { resetCooldown?: boolean; regenerateSeed?: boolean; overrideProxyUrl?: string }
  ) => {
    e?.preventDefault();
    if (!shieldModalAcc) return;
    setSavingShield(true);
    setShieldError(null);
    try {
      const finalProxyUrl =
        opts?.overrideProxyUrl !== undefined ? opts.overrideProxyUrl : proxyMode === 'direct' ? '' : proxyUrlInput.trim();
      await saveAccountAntiDetect(workerUrl, accessToken, shieldModalAcc.id, {
        proxyMode,
        proxyUrl: finalProxyUrl,
        proxyCountry,
        browserEngine,
        safeMode,
        dailyPublishLimit: dailyLimit,
        resetCooldown: opts?.resetCooldown,
        regenerateSeed: opts?.regenerateSeed,
      });
      await onRefresh();
      if (!opts?.resetCooldown && !opts?.regenerateSeed) {
        setShieldModalAcc(null);
        setSuccessMsg(`Pengaturan Anti-Blok & Proxy untuk "${shieldModalAcc.account_name}" disimpan.`);
      } else {
        setSuccessMsg(`Sidik jari / jeda akun "${shieldModalAcc.account_name}" diperbarui.`);
      }
    } catch (err) {
      setShieldError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan anti-blok.');
    } finally {
      setSavingShield(false);
    }
  };

  const handleDelete = async (acc: SocialAccountRow) => {
    setBusyId(acc.id);
    setErrorMsg(null);
    try {
      const { error } = await supabase.from('social_accounts').delete().eq('id', acc.id);
      if (error) throw error;
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus akun.');
    } finally {
      setBusyId(null);
    }
  };

  const renderStatus = (acc: SocialAccountRow) => {
    if (acc.session_status === 'active') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Terhubung
        </span>
      );
    }
    if (acc.session_status === 'checkpoint') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
          <ShieldAlert className="h-3.5 w-3.5" />
          Butuh Verifikasi
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
        <LogIn className="h-3.5 w-3.5" />
        Perlu Login
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Akun Facebook</h1>
        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setShowAdd(true);
          }}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Tambah Akun Facebook
        </button>
      </div>

      {/* Pilihan Pertama: Mode Worker Local (Tanpa Secret) vs VPS */}
      <form
        onSubmit={handleSaveAndTestWorker}
        className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xs font-semibold text-slate-900">
              Mode Server Browser Otomasi
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Pilih <strong>Local</strong> untuk jalan langsung tanpa secret/VPS, atau pilih <strong>VPS</strong> untuk server 24 jam.
            </p>
          </div>

          <div className="inline-flex rounded-lg bg-slate-100 p-1 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectWorkerMode('local')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedMode === 'local'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Laptop className="h-3.5 w-3.5" />
              1. Local (Tanpa Secret)
            </button>
            <button
              type="button"
              onClick={() => handleSelectWorkerMode('vps')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedMode === 'vps'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Server className="h-3.5 w-3.5" />
              2. VPS / Cloud
            </button>
          </div>
        </div>

        {selectedMode === 'local' ? (
          <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center">
            <div className="flex-1 min-w-0">
              <label htmlFor="worker-local-url" className="block text-[11px] font-medium text-slate-600">
                Alamat Worker Local (otomatis tanpa secret, jalankan <code className="font-mono text-slate-800">npm run dev</code>)
              </label>
              <input
                id="worker-local-url"
                type="text"
                value={workerUrlDraft}
                onChange={(e) => setWorkerUrlDraft(e.target.value)}
                placeholder="http://127.0.0.1:3000/api/worker"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={testingWorker}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap sm:self-end shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${testingWorker ? 'animate-spin' : ''}`} />
              {testingWorker ? 'Mengecek...' : 'Simpan & Tes Local'}
            </button>
          </div>
        ) : (
          <div className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-[1fr_220px_auto] sm:items-end">
            <div>
              <label htmlFor="worker-vps-url" className="block text-[11px] font-medium text-slate-600">
                URL HTTPS Worker VPS
              </label>
              <input
                id="worker-vps-url"
                type="url"
                value={workerUrlDraft}
                onChange={(e) => setWorkerUrlDraft(e.target.value)}
                placeholder="https://worker.domainanda.com"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="worker-vps-token" className="block text-[11px] font-medium text-slate-600">
                Worker Token (Opsional)
              </label>
              <input
                id="worker-vps-token"
                type="password"
                value={workerTokenDraft}
                onChange={(e) => setWorkerTokenDraft(e.target.value)}
                placeholder="Kosongkan jika tidak diset"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={testingWorker}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${testingWorker ? 'animate-spin' : ''}`} />
              {testingWorker ? 'Mengecek...' : 'Simpan & Tes VPS'}
            </button>
          </div>
        )}

        {workerCheckResult && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs ${
              workerCheckResult.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            {workerCheckResult.message}
          </div>
        )}
      </form>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          {successMsg}
        </div>
      )}

      {accounts.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
          <p className="text-sm font-semibold text-slate-900">Belum ada akun Facebook</p>
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Tambah Akun Pertama
          </button>
        </div>
      ) : (
        <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {accounts.map((acc) => {
            const isBusy = busyId === acc.id;
            return (
              <div
                key={acc.id}
                className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="text-sm font-semibold text-slate-900 truncate">{acc.account_name}</h2>
                    {renderStatus(acc)}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                    <span>{acc.location || 'Lokasi belum diatur'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-slate-700">
                      {acc.proxy_mode === 'direct'
                        ? 'Direct'
                        : acc.proxy_exit_ip
                        ? `Proxy ${acc.proxy_country || 'ID'} (${acc.proxy_exit_ip})`
                        : acc.proxy_url
                        ? `Proxy ${acc.proxy_country || 'ID'}`
                        : 'Auto Proxy'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {acc.browser_engine === 'cloakbrowser'
                        ? 'CloakBrowser'
                        : acc.browser_engine === 'patchright'
                        ? 'Patchright Stealth'
                        : 'Auto Stealth'}
                    </span>
                    {acc.has_saved_cookies && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-700">
                          Cookies tersimpan
                        </span>
                      </>
                    )}
                    {acc.cooldown_until && Date.parse(acc.cooldown_until) > Date.now() && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-amber-700">
                          Jeda s/d {new Date(acc.cooldown_until).toLocaleTimeString('id-ID')}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleOpenBrowserLogin(acc)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Monitor className="h-3.5 w-3.5" />
                    {isBusy ? 'Membuka Browser...' : 'Buka Browser & Login FB'}
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setCookieError(null);
                      setCookieText('');
                      setCookieModalAcc(acc);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Cookie className="h-3.5 w-3.5" />
                    Login via Cookies
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openShieldModal(acc)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Anti-Blok & Proxy
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleCheckStatus(acc)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                    Cek Status
                  </button>

                  {confirmDeleteId === acc.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDelete(acc)}
                        className="rounded-lg bg-red-600 px-2.5 py-2 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
                      >
                        Hapus
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Hapus akun ${acc.account_name}`}
                      onClick={() => setConfirmDeleteId(acc.id)}
                      className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:border-red-200 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showAdd && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCreateAccount}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Tambah Akun Facebook</h2>
              <button
                type="button"
                aria-label="Tutup modal"
                onClick={() => setShowAdd(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label htmlFor="fb-account-name" className="block text-xs font-medium text-slate-700">
                Nama Akun / Toko
              </label>
              <input
                id="fb-account-name"
                type="text"
                required
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                placeholder="Contoh: Toko Laptop Jakarta"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="fb-account-location" className="block text-xs font-medium text-slate-700">
                Kota / Lokasi Default
              </label>
              <input
                id="fb-account-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Contoh: Jakarta Selatan"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Akun'}
              </button>
            </div>
          </form>
        </div>
      )}

      {cookieModalAcc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={handleImportCookies}
            className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">
                Login via Cookies · {cookieModalAcc.account_name}
              </h2>
              <button
                type="button"
                aria-label="Tutup modal cookies"
                onClick={() => setCookieModalAcc(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="fb-cookies-input" className="text-xs font-medium text-slate-700">
                  Data Cookies (JSON / Netscape / DevTools TSV / Header)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleFormatCookiesToJson}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Konversi ke JSON
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5" />
                    Pilih File .json / .txt
                    <input
                      type="file"
                      accept=".json,.txt,application/json,text/plain"
                      onChange={handleCookieFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
              <textarea
                id="fb-cookies-input"
                rows={7}
                value={cookieText}
                onChange={(e) => setCookieText(e.target.value)}
                placeholder='Contoh JSON: [{"name":"c_user","value":"1000...","domain":".facebook.com"}, ...]'
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            {cookieError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {cookieError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div>
                {cookieModalAcc.has_saved_cookies && (
                  <button
                    type="button"
                    disabled={clearingCookies || importingCookies}
                    onClick={handleClearCookies}
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    {clearingCookies ? 'Menghapus...' : 'Hapus Cookies Tersimpan'}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCookieModalAcc(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={importingCookies || clearingCookies}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {importingCookies ? 'Memverifikasi Cookies...' : 'Simpan & Hubungkan'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {shieldModalAcc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 overflow-y-auto">
          <form
            onSubmit={(e) => handleSaveShield(e)}
            className="my-auto w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="h-4 w-4 text-slate-900 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900 truncate">
                  Anti-Blok & Proxy · {shieldModalAcc.account_name}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Tutup pengaturan anti-blok"
                onClick={() => setShieldModalAcc(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="shield-proxy-mode" className="block text-xs font-medium text-slate-700">
                  Mode Jaringan / Proxy
                </label>
                <select
                  id="shield-proxy-mode"
                  value={proxyMode}
                  onChange={(e) => setProxyMode(e.target.value as 'auto' | 'manual' | 'direct')}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                >
                  <option value="direct">Direct (Tanpa Proxy - Disarankan)</option>
                  <option value="manual">Proxy Manual (HTTP/SOCKS5)</option>
                  <option value="auto">Auto Proxy Gratis (ID/SG)</option>
                </select>
              </div>

              <div>
                <label htmlFor="shield-proxy-country" className="block text-xs font-medium text-slate-700">
                  Negara & Zona Waktu
                </label>
                <select
                  id="shield-proxy-country"
                  value={proxyCountry}
                  onChange={(e) => setProxyCountry(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                >
                  <option value="ID">Indonesia (Asia/Jakarta)</option>
                  <option value="SG">Singapura (Asia/Singapore)</option>
                  <option value="MY">Malaysia (Asia/Kuala_Lumpur)</option>
                  <option value="US">Amerika Serikat</option>
                </select>
              </div>

              <div>
                <label htmlFor="shield-engine" className="block text-xs font-medium text-slate-700">
                  Engine Anti-Detect
                </label>
                <select
                  id="shield-engine"
                  value={browserEngine}
                  onChange={(e) => setBrowserEngine(e.target.value as 'auto' | 'cloakbrowser' | 'patchright')}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                >
                  <option value="auto">
                    Auto ({engineStatus?.cloakBrowserConfigured ? 'CloakBrowser' : 'Patchright + CloakHuman'})
                  </option>
                  <option value="cloakbrowser">CloakBrowser (108 Patch C++)</option>
                  <option value="patchright">Patchright + CloakHuman</option>
                </select>
              </div>
            </div>

            {proxyMode !== 'direct' && (
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="shield-proxy-url" className="text-xs font-medium text-slate-700">
                    URL Proxy (SOCKS5 / HTTP)
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={testingProxy || discoveringProxies}
                      onClick={handleTestProxy}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Globe className="h-3.5 w-3.5" />
                      {testingProxy ? 'Menguji...' : 'Tes Proxy'}
                    </button>
                    <button
                      type="button"
                      disabled={discoveringProxies || testingProxy}
                      onClick={handleDiscoverProxies}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Search className="h-3.5 w-3.5" />
                      {discoveringProxies ? 'Mencari & Menguji...' : 'Cari Proxy Gratis'}
                    </button>
                  </div>
                </div>

                <input
                  id="shield-proxy-url"
                  type="text"
                  value={proxyUrlInput}
                  onChange={(e) => setProxyUrlInput(e.target.value)}
                  placeholder="Contoh: socks5://103.76.149.140:1080 atau http://user:pass@host:8080"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />

                {proxyTestResult && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      proxyTestResult.ok && proxyTestResult.fbReachable
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                  >
                    {proxyTestResult.ok ? (
                      <span>
                        IP Keluar: <strong className="font-mono">{proxyTestResult.exitIp || '-'}</strong> ·{' '}
                        {proxyTestResult.country || '-'} · {proxyTestResult.isp || '-'} ·{' '}
                        {proxyTestResult.isResidential ? 'ISP/Residensial' : 'Datacenter'} · FB{' '}
                        {proxyTestResult.fbReachable ? 'OK' : 'Lambat/Terbatas'} · {proxyTestResult.latencyMs}ms
                      </span>
                    ) : (
                      <span>{proxyTestResult.error || 'Proxy gagal terhubung.'}</span>
                    )}
                  </div>
                )}

                {discoveredProxies.length > 0 && (
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                    {discoveredProxies.map((item) => (
                      <div
                        key={item.proxyUrl}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-slate-900 truncate">{item.proxyUrl}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {item.country} · {item.isp} ·{' '}
                            {item.isResidential ? 'ISP/Residensial' : 'Hosting'} ·{' '}
                            {item.fbReachable ? 'FB OK' : 'No FB'} · {item.latencyMs}ms
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setProxyUrlInput(item.proxyUrl);
                            setProxyCountry(item.country);
                            setProxyMode('manual');
                          }}
                          className="shrink-0 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100"
                        >
                          Pakai
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="shield-daily-limit" className="block text-xs font-medium text-slate-700">
                  Batas Upload Aman per Hari
                </label>
                <input
                  id="shield-daily-limit"
                  type="number"
                  min={1}
                  max={50}
                  value={dailyLimit}
                  onChange={(e) => setDailyLimit(Math.max(1, Number(e.target.value) || 5))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="flex items-end">
                <label className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={safeMode}
                    onChange={(e) => setSafeMode(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>Mode Aman Anti-Blok (Warmup & Anti-Polling)</span>
                </label>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700">CloakBrowser License Key (Opsional)</span>
                <span className="text-[11px] text-slate-500">
                  Status: {engineStatus?.cloakBrowserConfigured ? 'Aktif' : 'Mode Patchright + CloakHuman'}
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={cloakKeyInput}
                  onChange={(e) => setCloakKeyInput(e.target.value)}
                  placeholder="cb_..."
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingCloakKey || !cloakKeyInput.trim()}
                  onClick={handleSaveCloakKey}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  {savingCloakKey ? 'Menyimpan...' : 'Aktifkan Key'}
                </button>
              </div>
            </div>

            {shieldError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {shieldError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingShield}
                  onClick={() => handleSaveShield(undefined, { regenerateSeed: true })}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Acak Sidik Jari Baru
                </button>
                {shieldModalAcc.cooldown_until && (
                  <button
                    type="button"
                    disabled={savingShield}
                    onClick={() => handleSaveShield(undefined, { resetCooldown: true })}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                  >
                    Reset Jeda
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShieldModalAcc(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingShield}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingShield ? 'Menyimpan...' : 'Simpan Pengaturan'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
