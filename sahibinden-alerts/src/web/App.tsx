import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Chrome,
  Clock,
  Cookie,
  ExternalLink,
  Flame,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  TrendingDown,
  Trash2,
} from 'lucide-react';
import {
  AlertLogEntry,
  api,
  AppSettings,
  FavoriteSearch,
  getStoredToken,
  ListingRecord,
  setStoredToken,
  StatusPayload,
} from './api.js';

type TabKey = 'searches' | 'feed' | 'telegram' | 'session';

function formatPriceTL(val: number | null | undefined, currency = 'TL'): string {
  if (val == null) return '';
  return `${new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 }).format(val)} ${currency}`;
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatAttributes(attrs: Record<string, string> | string[]): string {
  if (!attrs) return '';
  if (Array.isArray(attrs)) return attrs.filter(Boolean).join(' • ');
  return Object.entries(attrs)
    .map(([k, v]) => (k.startsWith('attr_') ? v : `${k}: ${v}`))
    .filter(Boolean)
    .join(' • ');
}

interface SearchFormState {
  id: number | null;
  name: string;
  url: string;
  category: string;
  targetPrice: string;
  minPrice: string;
  maxPrice: string;
  excludeKeywords: string;
  includeKeywords: string;
}

const EMPTY_FORM: SearchFormState = {
  id: null,
  name: '',
  url: '',
  category: '',
  targetPrice: '',
  minPrice: '',
  maxPrice: '',
  excludeKeywords: '',
  includeKeywords: '',
};

export default function App() {
  const [authNeeded, setAuthNeeded] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');

  const [tab, setTab] = useState<TabKey>('searches');
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [searches, setSearches] = useState<FavoriteSearch[]>([]);
  const [listings, setListings] = useState<ListingRecord[]>([]);
  const [alerts, setAlerts] = useState<AlertLogEntry[]>([]);

  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<SearchFormState>(EMPTY_FORM);

  const [feedSearchId, setFeedSearchId] = useState<number | 'all'>('all');
  const [feedOnlyDeals, setFeedOnlyDeals] = useState(false);
  const [feedOnlyDrops, setFeedOnlyDrops] = useState(false);

  const [settingsDraft, setSettingsDraft] = useState<AppSettings | null>(null);
  const [telegramTestPreview, setTelegramTestPreview] = useState<string | null>(null);

  const [cookiesText, setCookiesText] = useState('');

  const showMsg = (type: 'ok' | 'err', text: string) => {
    setBanner({ type, text });
  };

  const loadAll = useCallback(async () => {
    try {
      const [statusRes, searchRes, alertRes] = await Promise.all([
        api.status(),
        api.listSearches(),
        api.listAlerts(),
      ]);
      setStatus(statusRes);
      setSearches(searchRes.searches);
      setAlerts(alertRes.alerts);
      setSettingsDraft((prev) => prev ?? statusRes.settings);
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 401) {
        setAuthNeeded(true);
        setAuthenticated(false);
      }
    }
  }, []);

  const loadListings = useCallback(async () => {
    try {
      const res = await api.listListings({
        searchId: feedSearchId === 'all' ? undefined : feedSearchId,
        onlyDeals: feedOnlyDeals,
        onlyPriceDrops: feedOnlyDrops,
      });
      setListings(res.listings);
    } catch {
      // ignore
    }
  }, [feedSearchId, feedOnlyDeals, feedOnlyDrops]);

  useEffect(() => {
    api.health().then((h) => {
      if (!h.authRequired || getStoredToken()) {
        setAuthenticated(true);
        void loadAll();
      } else {
        setAuthNeeded(true);
      }
    });
  }, [loadAll]);

  useEffect(() => {
    if (authenticated) {
      void loadListings();
    }
  }, [authenticated, loadListings]);

  useEffect(() => {
    if (!authenticated) return;
    const timer = setInterval(() => {
      void loadAll();
      void loadListings();
    }, 20_000);
    return () => clearInterval(timer);
  }, [authenticated, loadAll, loadListings]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    try {
      const res = await api.login(loginPass);
      setStoredToken(res.token);
      setAuthenticated(true);
      setAuthNeeded(false);
      await loadAll();
      await loadListings();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Sign-in failed');
    }
  };

  const openCreateForm = () => {
    setForm(EMPTY_FORM);
    setShowForm(true);
  };

  const openEditForm = (s: FavoriteSearch) => {
    setForm({
      id: s.id,
      name: s.name,
      url: s.url,
      category: s.category,
      targetPrice: s.targetPrice != null ? String(s.targetPrice) : '',
      minPrice: s.minPrice != null ? String(s.minPrice) : '',
      maxPrice: s.maxPrice != null ? String(s.maxPrice) : '',
      excludeKeywords: s.excludeKeywords.join(', '),
      includeKeywords: s.includeKeywords.join(', '),
    });
    setShowForm(true);
  };

  const handleSaveSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('save-search');
    try {
      const parseNum = (v: string) => {
        const cleaned = v.replace(/\./g, '').replace(/,/g, '.').trim();
        if (!cleaned) return null;
        const n = Number(cleaned);
        return Number.isFinite(n) && n > 0 ? n : null;
      };
      const splitList = (v: string) =>
        v
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);

      const payload = {
        name: form.name.trim(),
        url: form.url.trim(),
        category: form.category.trim(),
        targetPrice: parseNum(form.targetPrice),
        minPrice: parseNum(form.minPrice),
        maxPrice: parseNum(form.maxPrice),
        excludeKeywords: splitList(form.excludeKeywords),
        includeKeywords: splitList(form.includeKeywords),
      };

      if (form.id != null) {
        await api.updateSearch(form.id, payload);
        showMsg('ok', `Updated search "${payload.name}".`);
      } else {
        await api.createSearch(payload);
        showMsg('ok', `Added "${payload.name}" to tracking.`);
      }
      setShowForm(false);
      await loadAll();
    } catch (err) {
      showMsg('err', err instanceof Error ? err.message : 'Failed to save search');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncFavorites = async () => {
    setBusyAction('sync');
    try {
      const res = await api.syncFavorites();
      showMsg(res.ok ? 'ok' : 'err', res.message);
      await loadAll();
    } catch (err) {
      showMsg('err', err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanAll = async () => {
    setBusyAction('scan-all');
    try {
      const res = await api.scanAll();
      showMsg(res.ok ? 'ok' : 'err', res.summary);
      await loadAll();
      await loadListings();
    } catch (err) {
      showMsg('err', err instanceof Error ? err.message : 'Scan failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanOne = async (s: FavoriteSearch) => {
    setBusyAction(`scan-${s.id}`);
    try {
      const res = await api.scanSearch(s.id);
      showMsg(res.ok ? 'ok' : 'err', res.message);
      await loadAll();
      await loadListings();
    } catch (err) {
      showMsg('err', err instanceof Error ? err.message : 'Scan failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePause = async () => {
    if (!status) return;
    setBusyAction('pause');
    try {
      const res = await api.updateSettings({ paused: !status.settings.paused });
      setSettingsDraft(res.settings);
      await loadAll();
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsDraft) return;
    setBusyAction('save-settings');
    try {
      const res = await api.updateSettings(settingsDraft);
      setSettingsDraft(res.settings);
      showMsg('ok', 'Telegram and schedule settings saved.');
      await loadAll();
    } catch (err) {
      showMsg('err', err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestTelegram = async () => {
    if (!settingsDraft) return;
    setBusyAction('test-tg');
    try {
      await api.updateSettings({
        telegramBotToken: settingsDraft.telegramBotToken,
        telegramChatId: settingsDraft.telegramChatId,
        telegramEnabled: settingsDraft.telegramEnabled,
      });
      const res = await api.testTelegram({
        botToken: settingsDraft.telegramBotToken,
        chatId: settingsDraft.telegramChatId,
        sampleSearchName: searches[0]?.name,
      });
      setTelegramTestPreview(res.previewHtml);
      showMsg('ok', `Test Telegram alert sent! Header: "${res.headerTitle}"`);
    } catch (err) {
      showMsg('err', err instanceof Error ? err.message : 'Telegram test failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportCookies = async () => {
    if (!cookiesText.trim()) return;
    setBusyAction('cookies');
    try {
      const res = await api.importCookies(cookiesText);
      showMsg('ok', `Imported ${res.importedCount} Sahibinden cookies into the browser profile.`);
      setCookiesText('');
      await loadAll();
    } catch (err) {
      showMsg('err', err instanceof Error ? err.message : 'Failed to import cookies');
    } finally {
      setBusyAction(null);
    }
  };

  if (authNeeded && !authenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl space-y-4"
        >
          <div className="flex items-center gap-2 text-amber-400">
            <Bell className="w-6 h-6" />
            <h1 className="text-lg font-bold text-slate-100">Sahibinden Live Alerts</h1>
          </div>
          <p className="text-sm text-slate-400">Enter your APP_PASSWORD to continue.</p>
          <input
            type="password"
            value={loginPass}
            onChange={(e) => setLoginPass(e.target.value)}
            placeholder="Password..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
          />
          {loginError && <p className="text-xs text-rose-400">{loginError}</p>}
          <button
            type="submit"
            className="w-full rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 transition"
          >
            Sign In
          </button>
        </form>
      </div>
    );
  }

  const sessionStatus = status?.settings.sessionStatus || 'unknown';
  const userscriptUrl = `${window.location.origin}/api/userscript.user.js`;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-20">
        <div className="mx-auto max-w-6xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 text-slate-950 shadow">
              <Bell className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">
                Sahibinden Live Alerts
              </h1>
              <p className="text-xs text-slate-400">
                Real-Time Telegram Alerts for Saved Favorite Searches (Port 3001)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border ${
                sessionStatus === 'ok'
                  ? 'border-emerald-700/60 bg-emerald-950/60 text-emerald-300'
                  : sessionStatus === 'captcha_blocked' || sessionStatus === 'login_required'
                    ? 'border-rose-700/60 bg-rose-950/60 text-rose-300'
                    : 'border-slate-700 bg-slate-800 text-slate-300'
              }`}
            >
              {sessionStatus === 'ok' ? (
                <ShieldCheck className="h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              {sessionStatus === 'ok'
                ? 'Session Active'
                : sessionStatus === 'captcha_blocked'
                  ? 'CAPTCHA / Verification'
                  : sessionStatus === 'login_required'
                    ? 'Login Required'
                    : 'Session Pending'}
            </span>

            <a
              href={`http://${window.location.hostname}:3002/vnc.html?autoconnect=true&resize=scale`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 transition"
            >
              <Chrome className="h-3.5 w-3.5" />
              Open 24/7 GUI Chrome
            </a>

            <button
              onClick={handleTogglePause}
              disabled={busyAction !== null}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                status?.settings.paused
                  ? 'border-emerald-600 bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              {status?.settings.paused ? (
                <>
                  <Play className="h-3.5 w-3.5" /> Resume
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5" /> Pause
                </>
              )}
            </button>

            <button
              onClick={handleSyncFavorites}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50 transition"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${busyAction === 'sync' ? 'animate-spin' : ''}`}
              />
              Sync Favorites
            </button>

            <button
              onClick={handleScanAll}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition"
            >
              <Search
                className={`h-3.5 w-3.5 ${busyAction === 'scan-all' ? 'animate-pulse' : ''}`}
              />
              Scan All Now
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 space-y-6">
        {/* Stats Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="text-xs text-slate-400">Active Searches</div>
            <div className="mt-1 text-2xl font-bold text-white">
              {status?.counts.activeSearches ?? 0}
              <span className="text-sm font-normal text-slate-500">
                {' '}
                / {status?.counts.totalSearches ?? 0}
              </span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="text-xs text-slate-400">Tracked Listings</div>
            <div className="mt-1 text-2xl font-bold text-white">
              {status?.counts.totalListings ?? 0}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="text-xs text-slate-400 flex items-center gap-1">
              <Flame className="h-3.5 w-3.5 text-amber-400" /> Deal Matches
            </div>
            <div className="mt-1 text-2xl font-bold text-amber-400">
              {status?.counts.totalDeals ?? 0}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="text-xs text-slate-400 flex items-center gap-1">
              <TrendingDown className="h-3.5 w-3.5 text-emerald-400" /> Price Drops
            </div>
            <div className="mt-1 text-2xl font-bold text-emerald-400">
              {status?.counts.totalPriceDrops ?? 0}
            </div>
          </div>
        </div>

        {/* Status / Feedback Banner */}
        {banner && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              banner.type === 'ok'
                ? 'border-emerald-700/60 bg-emerald-950/50 text-emerald-200'
                : 'border-rose-700/60 bg-rose-950/50 text-rose-200'
            }`}
          >
            <span>{banner.text}</span>
            <button
              onClick={() => setBanner(null)}
              className="text-xs opacity-70 hover:opacity-100"
            >
              Close
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
          {(
            [
              ['searches', 'Favorite Searches', Search],
              ['feed', 'Live Listings & Price Drops', Flame],
              ['telegram', 'Telegram & Automation', Send],
              ['session', 'Session & Browser Bridge', Chrome],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                tab === key
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>

        {/* TAB 1: FAVORITE SEARCHES */}
        {tab === 'searches' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">Favorite Searches</h2>
                <p className="text-xs text-slate-400">
                  Every alert uses the <strong>Search Name</strong> as the bold Telegram header
                  so you immediately know which filter matched instead of seeing a raw URL. Only
                  Sahibinden searches with alerts turned ON are synced.
                </p>
              </div>
              <button
                onClick={openCreateForm}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition"
              >
                <Plus className="h-4 w-4" /> Add Search
              </button>
            </div>

            {searches.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/50 p-8 text-center space-y-3">
                <p className="text-sm text-slate-300">No favorite searches tracked yet.</p>
                <p className="text-xs text-slate-400 max-w-lg mx-auto">
                  Go to the <strong>Session &amp; Browser Bridge</strong> tab to install the Chrome
                  Tampermonkey Userscript or import cookies, or click <strong>Add Search</strong>{' '}
                  to add a filtered Sahibinden URL manually.
                </p>
              </div>
            ) : (
              <div className="grid gap-3">
                {searches.map((s) => (
                  <div
                    key={s.id}
                    className={`rounded-xl border p-4 transition ${
                      s.enabled
                        ? 'border-slate-800 bg-slate-900'
                        : 'border-slate-800/50 bg-slate-900/40 opacity-70'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${
                              s.enabled ? 'bg-emerald-400' : 'bg-slate-600'
                            }`}
                          />
                          <h3 className="text-base font-bold text-white">{s.name}</h3>
                          <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                            {s.isSeeded ? 'Live Tracking' : 'Awaiting Initial Seed'}
                          </span>
                          {s.targetPrice != null && (
                            <span className="rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                              🎯 Target: ≤ {formatPriceTL(s.targetPrice)}
                            </span>
                          )}
                          {s.excludeKeywords.length > 0 && (
                            <span className="rounded-md bg-rose-500/10 border border-rose-500/30 px-2 py-0.5 text-[11px] text-rose-300">
                              Exclude: {s.excludeKeywords.join(', ')}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                          <span>Listings: {s.totalFound}</span>
                          <span>Last Check: {formatTime(s.lastCheckedAt)}</span>
                          <span>Last Match: {formatTime(s.lastMatchAt)}</span>
                          <a
                            href={s.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-amber-400 hover:underline"
                          >
                            Open on Sahibinden <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          onClick={() => handleScanOne(s)}
                          disabled={busyAction !== null}
                          title="Scan this search now"
                          className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                        >
                          {busyAction === `scan-${s.id}` ? 'Scanning...' : 'Scan'}
                        </button>
                        <button
                          onClick={async () => {
                            await api.updateSearch(s.id, { enabled: !s.enabled });
                            await loadAll();
                          }}
                          className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                        >
                          {s.enabled ? 'Pause' : 'Enable'}
                        </button>
                        <button
                          onClick={() => openEditForm(s)}
                          title="Edit"
                          className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={async () => {
                            await api.resetSearch(s.id);
                            showMsg('ok', `Reset baseline listings for "${s.name}".`);
                            await loadAll();
                            await loadListings();
                          }}
                          title="Reset baseline"
                          className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={async () => {
                            if (!confirm(`Delete search "${s.name}"?`)) return;
                            await api.deleteSearch(s.id);
                            await loadAll();
                            await loadListings();
                          }}
                          title="Delete"
                          className="rounded-lg bg-rose-950/60 p-1.5 text-rose-300 hover:bg-rose-900/60"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 2: LIVE LISTINGS & PRICE DROPS */}
        {tab === 'feed' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={feedSearchId}
                  onChange={(e) =>
                    setFeedSearchId(e.target.value === 'all' ? 'all' : Number(e.target.value))
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
                >
                  <option value="all">All Favorite Searches</option>
                  {searches.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={feedOnlyDeals}
                    onChange={(e) => setFeedOnlyDeals(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Deals Only
                </label>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={feedOnlyDrops}
                    onChange={(e) => setFeedOnlyDrops(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  Price Drops Only
                </label>
              </div>

              <span className="text-xs text-slate-400">Showing {listings.length} listings</span>
            </div>

            {listings.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-8 text-center text-sm text-slate-400">
                No listings match the selected filters yet.
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {listings.map((item) => (
                  <div
                    key={`${item.searchId}-${item.id}`}
                    className="rounded-xl border border-slate-800 bg-slate-900 p-4 flex gap-3"
                  >
                    {item.imageUrl && (
                      <img
                        src={item.imageUrl}
                        alt=""
                        className="h-24 w-28 rounded-lg object-cover bg-slate-800 shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-amber-500/20 border border-amber-500/30 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                          {item.searchName}
                        </span>
                        {item.isDeal && (
                          <span className="rounded-md bg-orange-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-orange-300">
                            🔥 Deal
                          </span>
                        )}
                        {item.priceDropped && (
                          <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                            📉 Price Drop
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-semibold text-white line-clamp-2">
                        {item.title}
                      </h3>

                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="text-base font-bold text-amber-400">
                          {item.priceText || 'No Price'}
                        </span>
                        {item.priceDropped && item.previousPriceNumeric != null && (
                          <span className="text-xs line-through text-slate-500">
                            {formatPriceTL(item.previousPriceNumeric, item.currency)}
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-400 space-y-0.5">
                        {item.location && <div>📍 {item.location}</div>}
                        {formatAttributes(item.attributes) && (
                          <div className="truncate">📋 {formatAttributes(item.attributes)}</div>
                        )}
                        <div className="flex items-center justify-between pt-1">
                          <span>
                            {item.dateText || 'New'} • #{item.id}
                          </span>
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-amber-400 hover:underline font-medium"
                          >
                            Open Listing <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Recent Alert Logs */}
            {alerts.length > 0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-2">
                <h3 className="text-sm font-semibold text-slate-200">Recent Alerts Log</h3>
                <div className="divide-y divide-slate-800 max-h-64 overflow-y-auto">
                  {alerts.slice(0, 20).map((a) => (
                    <div key={a.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold text-amber-300">{a.title}</span>
                        <span className="text-slate-400"> — {a.message}</span>
                      </div>
                      <div className="shrink-0 flex items-center gap-2 text-slate-500">
                        <span>{a.telegramSent ? '✅ TG' : '📝 Log'}</span>
                        <span>{formatTime(a.createdAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 3: TELEGRAM & AUTOMATION */}
        {tab === 'telegram' && settingsDraft && (
          <section className="grid gap-6 lg:grid-cols-2">
            <form
              onSubmit={handleSaveSettings}
              className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4"
            >
              <h2 className="text-base font-semibold text-white">Telegram Alert Settings</h2>

              <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300 space-y-1">
                <p className="font-semibold text-amber-300">Quick Setup:</p>
                <p>
                  1. Paste your <code>Bot Token</code> from <strong>@BotFather</strong> below.
                </p>
                <p>
                  2. Send <code>/start</code> to your bot in Telegram — your <code>Chat ID</code>{' '}
                  auto-pairs automatically.
                </p>
              </div>

              <label className="flex items-center gap-2 text-sm font-medium text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settingsDraft.telegramEnabled}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, telegramEnabled: e.target.checked })
                  }
                  className="accent-amber-500"
                />
                Enable Live Telegram Alerts
              </label>

              <div className="space-y-1">
                <label className="text-xs text-slate-400">Telegram Bot Token</label>
                <input
                  type="password"
                  value={settingsDraft.telegramBotToken}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, telegramBotToken: e.target.value })
                  }
                  placeholder="123456789:AAH..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs text-slate-400">Telegram Chat ID</label>
                <input
                  type="text"
                  value={settingsDraft.telegramChatId}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, telegramChatId: e.target.value })
                  }
                  placeholder="987654321"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 text-xs text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsDraft.notifyOnNew}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, notifyOnNew: e.target.checked })
                    }
                    className="accent-amber-500"
                  />
                  Notify on new listings
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsDraft.notifyOnPriceDrop}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, notifyOnPriceDrop: e.target.checked })
                    }
                    className="accent-amber-500"
                  />
                  Notify on price drops
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsDraft.includePhoto}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, includePhoto: e.target.checked })
                    }
                    className="accent-amber-500"
                  />
                  Include listing photo
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsDraft.seedSummaryAlert}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, seedSummaryAlert: e.target.checked })
                    }
                    className="accent-amber-500"
                  />
                  Send initial baseline summary
                </label>
              </div>

              <hr className="border-slate-800" />

              <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-amber-400" /> Scan Schedule &amp; Quiet Hours
              </h3>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-400">Poll Interval (minutes)</label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={settingsDraft.pollIntervalMinutes}
                    onChange={(e) =>
                      setSettingsDraft({
                        ...settingsDraft,
                        pollIntervalMinutes: Number(e.target.value) || 5,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Random Jitter (seconds)</label>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={settingsDraft.randomJitterSeconds}
                    onChange={(e) =>
                      setSettingsDraft({
                        ...settingsDraft,
                        randomJitterSeconds: Number(e.target.value) || 0,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settingsDraft.quietHoursEnabled}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, quietHoursEnabled: e.target.checked })
                    }
                    className="accent-amber-500"
                  />
                  Pause Auto-Scanning During Quiet Hours
                </label>
                {settingsDraft.quietHoursEnabled && (
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="time"
                      value={settingsDraft.quietHoursStart}
                      onChange={(e) =>
                        setSettingsDraft({ ...settingsDraft, quietHoursStart: e.target.value })
                      }
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
                    />
                    <input
                      type="time"
                      value={settingsDraft.quietHoursEnd}
                      onChange={(e) =>
                        setSettingsDraft({ ...settingsDraft, quietHoursEnd: e.target.value })
                      }
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition"
                >
                  Save Settings
                </button>
                <button
                  type="button"
                  onClick={handleTestTelegram}
                  disabled={busyAction !== null}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700 transition"
                >
                  Send Test Telegram Message
                </button>
              </div>
            </form>

            {/* Right column: Telegram preview + Bot Commands */}
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-3">
                <h3 className="text-base font-semibold text-white">
                  Telegram Alert Preview (Search Name Header)
                </h3>
                <p className="text-xs text-slate-400">
                  The bold title shows your chosen <strong>Search Name</strong> instead of a raw
                  listing link; buttons at the bottom open the listing or search directly.
                </p>
                <div className="rounded-xl border border-slate-700 bg-slate-950 p-4 text-xs leading-relaxed text-slate-200 space-y-2">
                  <div className="font-bold text-amber-300 text-sm">
                    🔔 {searches[0]?.name || 'Civic 1.5 VTEC Clean'}
                  </div>
                  <div>📌 <strong>Listing:</strong> 2021 Honda Civic 1.5 VTEC Elegance Automatic</div>
                  <div>💰 <strong>Price:</strong> <strong>1.295.000 TL</strong> 🎯 <em>Below target price!</em></div>
                  <div>📍 <strong>Location:</strong> İstanbul / Kadıköy</div>
                  <div>📋 <strong>Details:</strong> 2021 • 42.000 km • White</div>
                  <div>🕒 <strong>Date:</strong> Just now • <code>#1234567890</code></div>
                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <span className="rounded-md bg-slate-800 py-1.5 text-center font-medium text-sky-300">
                      🔗 Open Listing
                    </span>
                    <span className="rounded-md bg-slate-800 py-1.5 text-center font-medium text-sky-300">
                      🔍 Open Search
                    </span>
                  </div>
                </div>
                {telegramTestPreview && (
                  <div className="text-[11px] text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Test message delivered successfully.
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-2">
                <h3 className="text-sm font-semibold text-white">2-Way Telegram Bot Commands</h3>
                <p className="text-xs text-slate-400">
                  Send these commands directly to your bot from your paired Chat ID:
                </p>
                <ul className="space-y-1.5 text-xs text-slate-300 pt-1">
                  <li><code>/status</code> — System and session health</li>
                  <li><code>/list</code> — List all tracked Favorite Searches</li>
                  <li><code>/scan</code> — Scan all active searches immediately</li>
                  <li><code>/sync</code> — Sync Favorite Searches from Sahibinden</li>
                  <li><code>/pause</code> / <code>/resume</code> — Pause or resume auto-scanning</li>
                </ul>
              </div>
            </div>
          </section>
        )}

        {/* TAB 4: SESSION & BROWSER BRIDGE */}
        {tab === 'session' && (
          <section className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Cookie className="h-5 w-5 text-amber-400" />
                <h2 className="text-base font-semibold text-white">
                  Method 1: Import Sahibinden Cookies
                </h2>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                To let TrueNAS Playwright read{' '}
                <code>banaozel.sahibinden.com/favori-aramalarim</code>, sign in to Sahibinden in
                Chrome, export cookies as JSON via <strong>Cookie-Editor</strong>, and paste them
                below. (Note: if Cloudflare Turnstile blocks the headless Linux IP, use Method 2.)
              </p>

              {status?.settings.sessionMessage && (
                <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
                  <strong>Current Session Note:</strong> {status.settings.sessionMessage}
                </div>
              )}

              <textarea
                rows={7}
                value={cookiesText}
                onChange={(e) => setCookiesText(e.target.value)}
                placeholder='[{"name":"...","value":"...","domain":".sahibinden.com"}]'
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-200 focus:border-amber-400 focus:outline-none"
              />

              <button
                onClick={handleImportCookies}
                disabled={busyAction !== null || !cookiesText.trim()}
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition"
              >
                Import Cookies
              </button>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Chrome className="h-5 w-5 text-sky-400" />
                <h2 className="text-base font-semibold text-white">
                  Method 2: Chrome Userscript Bridge (Cloudflare-Friendly)
                </h2>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Runs directly inside your signed-in Chrome browser so Cloudflare never blocks it.
                Syncs only Favorite Searches with alerts turned ON, and scans all tracked searches in
                the background straight to TrueNAS → Telegram.
              </p>

              <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-300">
                <li>
                  Install the <strong>Tampermonkey</strong> extension in Chrome (with Developer
                  Mode / Allow User Scripts enabled in <code>chrome://extensions</code>).
                </li>
                <li>Click the button below to install or update the bridge userscript.</li>
                <li>
                  Open any <code>sahibinden.com</code> tab and click{' '}
                  <strong>Auto-Scan All Favorite Searches</strong> or{' '}
                  <strong>Sync Active Favorite Searches</strong> in the bottom-right box.
                </li>
              </ol>

              <div className="flex flex-wrap gap-2 pt-1">
                <a
                  href={userscriptUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 transition"
                >
                  <Chrome className="h-4 w-4" /> Install / Update Userscript
                </a>
              </div>
              <p className="text-[11px] text-slate-500 break-all">
                Script URL: <code>{userscriptUrl}</code>
              </p>
            </div>
          </section>
        )}
      </main>

      {/* Add / Edit Search Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleSaveSearch}
            className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl space-y-4"
          >
            <h2 className="text-base font-bold text-white">
              {form.id ? 'Edit Favorite Search' : 'Add Favorite Search'}
            </h2>

            <div className="space-y-1">
              <label className="text-xs text-slate-400">
                Search Name * (Displayed as the bold header in Telegram alerts)
              </label>
              <input
                required
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Kadıköy 2+1 Apartment"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-400">
                Filtered Sahibinden Search URL * (Automatically sorted newest-first)
              </label>
              <input
                required
                type="url"
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder="https://www.sahibinden.com/..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-xs text-slate-400">Deal Target (TL)</label>
                <input
                  type="text"
                  value={form.targetPrice}
                  onChange={(e) => setForm({ ...form, targetPrice: e.target.value })}
                  placeholder="1300000"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Min Price (TL)</label>
                <input
                  type="text"
                  value={form.minPrice}
                  onChange={(e) => setForm({ ...form, minPrice: e.target.value })}
                  placeholder="Optional"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Max Price (TL)</label>
                <input
                  type="text"
                  value={form.maxPrice}
                  onChange={(e) => setForm({ ...form, maxPrice: e.target.value })}
                  placeholder="Optional"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-400">
                Exclude Keywords (comma-separated)
              </label>
              <input
                type="text"
                value={form.excludeKeywords}
                onChange={(e) => setForm({ ...form, excludeKeywords: e.target.value })}
                placeholder="hasarlı, pert, arızalı"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-400">
                Required Keywords (optional, comma-separated)
              </label>
              <input
                type="text"
                value={form.includeKeywords}
                onChange={(e) => setForm({ ...form, includeKeywords: e.target.value })}
                placeholder="hatasız, boyasız"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction !== null}
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
