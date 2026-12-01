import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { apiFetch, getToken, setToken } from './api.js';
import Layout from './components/Layout.js';
import ChatPage from './pages/ChatPage.js';
import CompaniesPage from './pages/CompaniesPage.js';
import DashboardPage from './pages/DashboardPage.js';
import FormFillerPage from './pages/FormFillerPage.js';
import JobsPage from './pages/JobsPage.js';
import ProfileBrainPage from './pages/ProfileBrainPage.js';
import SettingsPage from './pages/SettingsPage.js';
import {
  AlignedCompanyRecord,
  ApplicationLog,
  AutomationSettings,
  CvFileRecord,
  GroupedAlignedCompany,
  HealthPayload,
  JobRecord,
  JobsApiResponse,
  MemoryItem,
  NotificationItem,
  ObsidianSyncStatus,
  Profile,
  ScanRunRecord,
  Tab,
  VoiceSample,
} from './types.js';

export default function App() {
  const [authRequired, setAuthRequired] = useState(false);
  const [authed, setAuthed] = useState(Boolean(getToken()));
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [health, setHealth] = useState<HealthPayload | null>(null);

  const [tab, setTab] = useState<Tab>('dashboard');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [messages, setMessages] = useState<
    Array<{ id: number; role: string; content: string; mode: string }>
  >([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [samples, setSamples] = useState<VoiceSample[]>([]);
  const [cvs, setCvs] = useState<CvFileRecord[]>([]);

  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [newJobs24h, setNewJobs24h] = useState<JobRecord[]>([]);
  const [mainJobs, setMainJobs] = useState<JobRecord[]>([]);
  const [needsAttentionJobs, setNeedsAttentionJobs] = useState<JobRecord[]>([]);
  const [autoApplyReadyJobs, setAutoApplyReadyJobs] = useState<JobRecord[]>([]);
  const [appliedJobs, setAppliedJobs] = useState<JobRecord[]>([]);
  const [selectedJob, setSelectedJob] = useState<JobRecord | null>(null);
  const [assistantJobId, setAssistantJobId] = useState<number | null>(null);

  const [alignedEntries, setAlignedEntries] = useState<AlignedCompanyRecord[]>([]);
  const [alignedGrouped, setAlignedGrouped] = useState<GroupedAlignedCompany[]>([]);
  const [applications, setApplications] = useState<ApplicationLog[]>([]);
  const [scans, setScans] = useState<ScanRunRecord[]>([]);
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  const [scanBusy, setScanBusy] = useState(false);

  async function refreshHealth() {
    try {
      const res = await fetch('/api/health');
      const d = (await res.json()) as HealthPayload;
      setHealth(d);
      setAuthRequired(d.authRequired);
      return d;
    } catch {
      return null;
    }
  }

  useEffect(() => {
    refreshHealth().then((d) => {
      if (d && (!d.authRequired || getToken())) {
        setAuthed(true);
        loadAll();
      }
    });
  }, []);

  function applyJobsPayload(j: JobsApiResponse) {
    setJobs(j.jobs);
    setNewJobs24h(j.newJobs24h ?? []);
    setMainJobs(j.mainJobs ?? []);
    setAppliedJobs(j.appliedJobs ?? []);
    setNeedsAttentionJobs(j.needsAttentionJobs ?? []);
    setAutoApplyReadyJobs(j.autoApplyReadyJobs ?? []);
    setSelectedJob((prev) => (prev ? j.jobs.find((x) => x.id === prev.id) ?? null : null));
  }

  async function refreshJobsAndTelemetry() {
    const [j, ac, apps, sc, n] = await Promise.all([
      apiFetch<JobsApiResponse>('/api/jobs'),
      apiFetch<{ entries: AlignedCompanyRecord[]; grouped: GroupedAlignedCompany[] }>(
        '/api/aligned-companies'
      ),
      apiFetch<{ applications: ApplicationLog[] }>('/api/applications'),
      apiFetch<{ scans: ScanRunRecord[] }>('/api/scans'),
      apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
    ]);
    applyJobsPayload(j);
    setAlignedEntries(ac.entries);
    setAlignedGrouped(ac.grouped);
    setApplications(apps.applications);
    setScans(sc.scans);
    setNotifications(n.notifications);
    await refreshHealth();
  }

  async function loadAll() {
    try {
      const [c, p, m, s, cvRes, j, ac, st, n, apps, sc] = await Promise.all([
        apiFetch<{ messages: typeof messages }>('/api/chat'),
        apiFetch<{ profile: Profile }>('/api/profile'),
        apiFetch<{ memories: MemoryItem[] }>('/api/memories'),
        apiFetch<{ samples: VoiceSample[] }>('/api/voice-samples'),
        apiFetch<{ cvs: CvFileRecord[] }>('/api/cvs'),
        apiFetch<JobsApiResponse>('/api/jobs'),
        apiFetch<{ entries: AlignedCompanyRecord[]; grouped: GroupedAlignedCompany[] }>(
          '/api/aligned-companies'
        ),
        apiFetch<{ settings: AutomationSettings }>('/api/settings'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
        apiFetch<{ applications: ApplicationLog[] }>('/api/applications'),
        apiFetch<{ scans: ScanRunRecord[] }>('/api/scans'),
      ]);
      setMessages(c.messages);
      setProfile(p.profile);
      setMemories(m.memories);
      setSamples(s.samples);
      setCvs(cvRes.cvs || []);
      applyJobsPayload(j);
      setAlignedEntries(ac.entries);
      setAlignedGrouped(ac.grouped);
      setSettings(st.settings);
      setNotifications(n.notifications);
      setApplications(apps.applications);
      setScans(sc.scans);
    } catch (err) {
      if (err instanceof Error && err.message === 'UNAUTHORIZED') {
        setAuthed(false);
      }
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');
      setToken(data.token);
      setAuthed(true);
      loadAll();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    }
  }

  async function handleToggleInternational(
    enabled: boolean,
    searchScope?: 'domestic' | 'international' | 'both',
    internshipOnly?: boolean
  ) {
    const res = await apiFetch<{ settings: AutomationSettings }>(
      '/api/settings/toggle-international',
      {
        method: 'POST',
        body: JSON.stringify({ enabled, searchScope, internshipOnly }),
      }
    );
    setSettings(res.settings);
    try {
      const j = await apiFetch<JobsApiResponse>('/api/jobs');
      applyJobsPayload(j);
    } catch {
      // Ignore transient refresh error
    }
  }

  async function handleRunScan() {
    if (scanBusy) return;
    setScanBusy(true);
    try {
      await apiFetch('/api/jobs/scan', { method: 'POST' });
      await refreshJobsAndTelemetry();
    } finally {
      setScanBusy(false);
    }
  }

  if (authRequired && !authed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#09090b] p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm jp-panel p-6 space-y-5 shadow-2xl"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-zinc-100 text-zinc-950 flex items-center justify-center">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="5" height="5" rx="1" fill="currentColor" />
                <rect x="9" y="2" width="5" height="5" rx="1" fill="currentColor" fillOpacity="0.4" />
                <rect x="2" y="9" width="5" height="5" rx="1" fill="currentColor" fillOpacity="0.4" />
                <rect x="9" y="9" width="5" height="5" rx="1" fill="currentColor" />
              </svg>
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-zinc-100">JobPilot</h1>
              <p className="text-[11px] text-zinc-500">Private Workspace</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block jp-label">Access Password</label>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter dashboard password"
                className="w-full jp-input pl-9 pr-3 py-2 text-xs"
              />
            </div>
            {authError && <p className="text-[11px] text-rose-400">{authError}</p>}
          </div>

          <button
            type="submit"
            className="w-full jp-btn-primary py-2 text-xs"
          >
            Unlock Workspace
          </button>
        </form>
      </div>
    );
  }

  return (
    <Layout
      tab={tab}
      setTab={setTab}
      health={health}
      settings={settings}
      notifications={notifications}
      onMarkNotificationsRead={() => {
        apiFetch('/api/notifications/read', { method: 'POST' }).then(() =>
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
        );
      }}
      onToggleInternational={handleToggleInternational}
      onQuickScan={handleRunScan}
      scanBusy={scanBusy}
      badges={{
        new24h: newJobs24h.length,
        needsAttention: needsAttentionJobs.length,
        companies: alignedGrouped.length,
      }}
    >
      {tab === 'dashboard' && (
        <DashboardPage
          jobs={jobs}
          newJobs24h={newJobs24h}
          needsAttentionJobs={needsAttentionJobs}
          autoApplyReadyJobs={autoApplyReadyJobs}
          appliedJobs={appliedJobs}
          applications={applications}
          scans={scans}
          settings={settings}
          health={health}
          scanBusy={scanBusy}
          onRunScan={handleRunScan}
          onRefresh={refreshJobsAndTelemetry}
          onNavigateTab={setTab}
          onSelectJobInPipeline={(job) => {
            setSelectedJob(job);
            setTab('jobs');
          }}
        />
      )}

      {tab === 'jobs' && (
        <JobsPage
          jobs={jobs}
          newJobs24h={newJobs24h}
          mainJobs={mainJobs}
          needsAttentionJobs={needsAttentionJobs}
          appliedJobs={appliedJobs}
          cvs={cvs}
          retentionDays={settings?.jobRetentionDays || 7}
          selectedJob={selectedJob}
          setSelectedJob={setSelectedJob}
          scanBusy={scanBusy}
          onScanNow={handleRunScan}
          onRefresh={refreshJobsAndTelemetry}
          onNavigateBrain={() => setTab('brain')}
          onOpenInAssistant={(jobId) => {
            setAssistantJobId(jobId);
            setTab('chat');
          }}
        />
      )}

      {tab === 'companies' && (
        <CompaniesPage
          alignedEntries={alignedEntries}
          alignedGrouped={alignedGrouped}
          onRefresh={refreshJobsAndTelemetry}
        />
      )}

      {tab === 'brain' && (
        <ProfileBrainPage
          profile={profile}
          setProfile={setProfile}
          memories={memories}
          setMemories={setMemories}
          samples={samples}
          setSamples={setSamples}
          cvs={cvs}
          setCvs={setCvs}
          obsidianBrain={health?.obsidianBrain || null}
          onBrainSynced={async (res: {
            status: ObsidianSyncStatus;
            profile: Profile;
            memories: MemoryItem[];
          }) => {
            setProfile(res.profile);
            setMemories(res.memories);
            await refreshHealth();
          }}
        />
      )}

      {tab === 'chat' && (
        <ChatPage
          messages={messages}
          setMessages={setMessages}
          memories={memories}
          jobs={jobs}
          initialJobId={assistantJobId ?? selectedJob?.id ?? null}
          onMemoriesUpdated={async () => {
            const m = await apiFetch<{ memories: MemoryItem[] }>('/api/memories');
            setMemories(m.memories);
          }}
          onJobUpdated={refreshJobsAndTelemetry}
        />
      )}

      {tab === 'fill' && <FormFillerPage />}

      {tab === 'settings' && (
        <SettingsPage
          settings={settings}
          setSettings={setSettings}
          health={health}
          onRefreshHealth={async () => {
            await Promise.all([refreshHealth(), refreshJobsAndTelemetry()]);
          }}
        />
      )}
    </Layout>
  );
}
