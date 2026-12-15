import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Eye,
  FileText,
  Globe,
  GraduationCap,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Star,
  Zap,
} from 'lucide-react';
import { apiFetch, getToken } from '../api.js';
import {
  ApplicationLog,
  CvFileRecord,
  formatAgeAndRemaining,
  getStrategyMeta,
  JobRecord,
} from '../types.js';

interface JobsPageProps {
  jobs: JobRecord[];
  newJobs24h: JobRecord[];
  mainJobs: JobRecord[];
  needsAttentionJobs: JobRecord[];
  appliedJobs: JobRecord[];
  cvs: CvFileRecord[];
  retentionDays: number;
  selectedJob: JobRecord | null;
  setSelectedJob: (job: JobRecord | null) => void;
  scanBusy: boolean;
  onScanNow: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onNavigateBrain: () => void;
  onOpenInAssistant?: (jobId: number) => void;
}

type BucketView = 'new24h' | 'main' | 'attention' | 'applied';
type RegionFilter = 'all' | 'intl' | 'tr' | 'intern' | 'auto_ready' | 'starred';

export default function JobsPage({
  jobs,
  newJobs24h,
  mainJobs,
  needsAttentionJobs,
  appliedJobs,
  cvs,
  retentionDays,
  selectedJob,
  setSelectedJob,
  scanBusy,
  onScanNow,
  onRefresh,
  onNavigateBrain,
  onOpenInAssistant,
}: JobsPageProps) {
  const [bucket, setBucket] = useState<BucketView>('new24h');
  const [filter, setFilter] = useState<RegionFilter>('all');
  const [search, setSearch] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [scoringPending, setScoringPending] = useState(false);
  const [pipelineMsg, setPipelineMsg] = useState('');
  const [actionResultMsg, setActionResultMsg] = useState('');
  const [jobApps, setJobApps] = useState<ApplicationLog[]>([]);
  const [copiedCover, setCopiedCover] = useState(false);
  const [qaAnswers, setQaAnswers] = useState<Record<number, string>>({});

  const pendingScoreCount = jobs.filter(
    (j) => j.status === 'discovered' && j.matchScore === 0 && !j.matchSummary
  ).length;

  async function scoreAllPending() {
    setScoringPending(true);
    setPipelineMsg('');
    try {
      const res = await apiFetch<{
        pendingBefore: number;
        scoredCount: number;
        remainingPending: number;
      }>('/api/jobs/score-pending', {
        method: 'POST',
        body: JSON.stringify({ limit: 200 }),
      });
      setPipelineMsg(
        `Scored ${res.scoredCount} pending role(s) (${res.remainingPending} remaining).`
      );
      await onRefresh();
    } catch (err) {
      setPipelineMsg(`Scoring error: ${err instanceof Error ? err.message : String(err)}`);
      await onRefresh();
    } finally {
      setScoringPending(false);
    }
  }

  useEffect(() => {
    setActionResultMsg('');
    setQaAnswers({});
    if (!selectedJob) {
      setJobApps([]);
      return;
    }
    apiFetch<{ applications: ApplicationLog[] }>(`/api/jobs/${selectedJob.id}/applications`)
      .then((d) => setJobApps(d.applications || []))
      .catch(() => setJobApps([]));
  }, [selectedJob?.id, selectedJob?.updatedAt]);

  const rawBucketJobs =
    bucket === 'new24h'
      ? newJobs24h
      : bucket === 'main'
        ? mainJobs
        : bucket === 'attention'
          ? needsAttentionJobs
          : appliedJobs;

  const q = search.trim().toLowerCase();
  const visibleJobs = rawBucketJobs.filter((j) => {
    if (bucket !== 'applied' && !j.starred) {
      if (j.status === 'skipped') return false;
      const isScored = j.matchScore > 0 || Boolean(j.matchSummary);
      if (isScored && j.matchScore < 30) return false;
    }
    if (filter === 'intl' && !j.isInternational) return false;
    if (filter === 'tr' && j.isInternational) return false;
    if (filter === 'intern' && !j.isInternship) return false;
    if (filter === 'auto_ready' && !getStrategyMeta(j.applyStrategy).autoReady) return false;
    if (filter === 'starred' && !j.starred) return false;
    if (
      q &&
      !j.title.toLowerCase().includes(q) &&
      !j.company.toLowerCase().includes(q) &&
      !j.location.toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });

  async function tailorJob(id: number) {
    setBusyAction('tailor');
    setActionResultMsg('');
    try {
      const res = await apiFetch<{ job: JobRecord; usedCvLabel?: string }>(`/api/jobs/${id}/tailor`, {
        method: 'POST',
      });
      setSelectedJob(res.job);
      setActionResultMsg(
        res.usedCvLabel
          ? `Cover letter generated and paired with ${res.usedCvLabel}.`
          : 'Cover letter generated. Upload your static EN/TR CV PDF in Profile & Brain before submitting.'
      );
      await onRefresh();
    } catch (err) {
      setActionResultMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction('');
    }
  }

  async function applyJob(id: number, dryRun: boolean) {
    setBusyAction(dryRun ? 'dry' : 'apply');
    setActionResultMsg('');
    try {
      const res = await apiFetch<{ status: string; notes: string }>(`/api/jobs/${id}/apply`, {
        method: 'POST',
        body: JSON.stringify({ autoSubmit: !dryRun, dryRun }),
      });
      setActionResultMsg(`[${res.status}] ${res.notes}`);
      await onRefresh();
      const apps = await apiFetch<{ applications: ApplicationLog[] }>(`/api/jobs/${id}/applications`);
      setJobApps(apps.applications || []);
    } catch (err) {
      setActionResultMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction('');
    }
  }

  async function answerAndRetry(job: JobRecord) {
    setBusyAction('apply');
    setActionResultMsg('');
    try {
      const answers = (job.missingQuestions || []).map((mq, idx) => ({
        label: mq.label,
        answer: qaAnswers[idx] || '',
      }));
      const res = await apiFetch<{ status: string; notes: string }>(
        `/api/jobs/${job.id}/answer-and-retry`,
        {
          method: 'POST',
          body: JSON.stringify({ answers, autoSubmit: true }),
        }
      );
      setActionResultMsg(`[${res.status}] ${res.notes}`);
      await onRefresh();
    } catch (err) {
      setActionResultMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction('');
    }
  }

  async function updateStatus(id: number, status: string) {
    await apiFetch(`/api/jobs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await onRefresh();
  }

  async function toggleStarJob(job: JobRecord, e?: React.MouseEvent) {
    e?.stopPropagation();
    const res = await apiFetch<{ job: JobRecord }>(`/api/jobs/${job.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ starred: !job.starred }),
    });
    if (selectedJob?.id === job.id) setSelectedJob(res.job);
    await onRefresh();
  }

  async function updateJobCvOverride(job: JobRecord, cvIdRaw: string) {
    const selectedCvId = cvIdRaw ? Number(cvIdRaw) : null;
    const res = await apiFetch<{ job: JobRecord }>(`/api/jobs/${job.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ selectedCvId }),
    });
    setSelectedJob(res.job);
    await onRefresh();
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="jp-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Jobs &amp; Internships Pipeline</h2>
            <p className="text-xs text-zinc-500">
              Inbox holds 24h discoveries · Main retains until Day {retentionDays} · 70%+ archive permanently in Companies.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pendingScoreCount > 0 && (
              <button
                type="button"
                onClick={scoreAllPending}
                disabled={scoringPending || scanBusy}
                className="px-3 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/25 text-xs font-medium text-amber-300 flex items-center gap-1.5 disabled:opacity-50"
              >
                {scoringPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Zap className="w-3.5 h-3.5" />
                )}
                <span className="font-mono tabular-nums">
                  {scoringPending ? 'Scoring...' : `Score Pending (${pendingScoreCount})`}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onScanNow}
              disabled={scanBusy}
              className="jp-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanBusy ? 'animate-spin' : ''}`} />
              {scanBusy ? 'Scanning...' : 'Scan Sources'}
            </button>
          </div>
        </div>

        {pipelineMsg && (
          <div
            className={`p-2.5 rounded-lg border text-xs ${
              pipelineMsg.startsWith('Scoring error:')
                ? 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
            }`}
          >
            {pipelineMsg}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          {/* Bucket Tabs */}
          <div className="flex items-center bg-[#0c0c0e] p-0.5 rounded-lg border border-white/[0.07] overflow-x-auto no-scrollbar max-w-full">
            {(
              [
                ['new24h', 'Inbox 24h', newJobs24h.length],
                ['main', 'Main', mainJobs.length],
                ['attention', 'Triage', needsAttentionJobs.length],
                ['applied', 'Applied', appliedJobs.length],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={() => setBucket(id)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 sm:py-1 rounded-md text-xs font-medium transition whitespace-nowrap shrink-0 ${
                  bucket === id
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>{label}</span>
                <span className="font-mono tabular-nums text-[10px] text-zinc-400">
                  {count}
                </span>
              </button>
            ))}
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar sm:flex-wrap max-w-full pb-0.5 sm:pb-0">
            {(
              [
                ['all', 'All', null],
                ['starred', 'Pinned', Star],
                ['auto_ready', 'Auto-Ready', Zap],
                ['intl', 'EU / Intl', Globe],
                ['intern', 'Internships', GraduationCap],
                ['tr', 'Turkey', null],
              ] as const
            ).map(([id, label, IconComp]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded-md text-[11px] font-medium border transition whitespace-nowrap shrink-0 ${
                  filter === id
                    ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                    : 'bg-[#0c0c0e] border-white/[0.07] text-zinc-400 hover:text-zinc-200 hover:border-white/[0.14]'
                }`}
              >
                {IconComp && <IconComp className="w-3 h-3" />}
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by role title, company, or location..."
            className="w-full jp-input pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
      </div>

      {/* Master-Detail Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 space-y-2">
          {visibleJobs.length === 0 ? (
            <div className="jp-panel p-10 text-center text-xs text-zinc-500">
              No roles match this view. Switch buckets/filters or run a scan.
            </div>
          ) : (
            visibleJobs.map((job) => {
              const timing = formatAgeAndRemaining(job.createdAt, retentionDays);
              const strat = getStrategyMeta(job.applyStrategy);
              const active = selectedJob?.id === job.id;
              const isPending = job.matchScore === 0 && !job.matchSummary;
              return (
                <div
                  key={job.id}
                  onClick={() => setSelectedJob(job)}
                  className={`p-4 rounded-xl border cursor-pointer transition ${
                    active
                      ? 'bg-[#15151a] border-zinc-400/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                      : 'bg-[#111114] border-white/[0.07] hover:border-white/[0.15]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-zinc-900 border border-white/[0.07] text-zinc-300">
                          {job.source}
                        </span>
                        <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${strat.badgeClass}`}>
                          {strat.label}
                        </span>
                        {job.isInternational && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-white/[0.08] text-zinc-300">
                            EU/INTL
                          </span>
                        )}
                        {job.isInternship && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                            INTERN
                          </span>
                        )}
                        {job.erasmusFit && (
                          <span
                            className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded border ${
                              job.erasmusFit === 'high'
                                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                                : job.erasmusFit === 'medium'
                                  ? 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                                  : 'bg-zinc-900 border-white/[0.08] text-zinc-400'
                            }`}
                          >
                            Erasmus: {job.erasmusFit}
                          </span>
                        )}
                        <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#0c0c0e] border border-white/[0.06] text-zinc-500">
                          {job.status}
                        </span>
                      </div>

                      <h3 className="text-sm font-medium text-zinc-100 leading-snug">
                        {job.title}
                      </h3>
                      <p className="text-xs text-zinc-400">
                        {job.company} · {job.location}
                        {job.workMode ? ` · ${job.workMode}` : ''}
                      </p>
                    </div>

                    <div className="text-right shrink-0 space-y-1">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => toggleStarJob(job, e)}
                          title={job.starred ? 'Pinned (never expires)' : 'Pin role'}
                          className={`p-1 rounded hover:bg-white/[0.05] ${
                            job.starred ? 'text-amber-400' : 'text-zinc-600 hover:text-zinc-300'
                          }`}
                        >
                          <Star className={`w-3.5 h-3.5 ${job.starred ? 'fill-amber-400' : ''}`} />
                        </button>
                        <div
                          className={`font-mono tabular-nums font-semibold ${
                            isPending
                              ? 'text-xs px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-amber-300'
                              : job.matchScore >= 75
                                ? 'text-base text-emerald-400'
                                : job.matchScore >= 55
                                  ? 'text-base text-zinc-100'
                                  : 'text-base text-zinc-500'
                          }`}
                        >
                          {isPending ? 'PENDING' : `${job.matchScore}%`}
                        </div>
                      </div>
                      <div className="font-mono tabular-nums text-[10px] text-zinc-500 flex items-center justify-end gap-1">
                        <Clock className="w-2.5 h-2.5" />
                        {job.starred ? 'Pinned' : timing.ageLabel}
                      </div>
                    </div>
                  </div>

                  {job.matchSummary && (
                    <p className="text-xs text-zinc-300 mt-2.5 leading-relaxed">
                      {job.matchSummary}
                    </p>
                  )}
                  {job.erasmusNote && (
                    <p className="text-[11px] text-zinc-400 mt-1.5">
                      <span className="font-mono uppercase text-[10px] text-zinc-500 mr-1.5">
                        Erasmus
                      </span>
                      {job.erasmusNote}
                    </p>
                  )}
                  {job.missingSkills.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2.5">
                      {job.missingSkills.map((sk, idx) => (
                        <span
                          key={idx}
                          className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-amber-300"
                        >
                          Gap: {sk}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Inspector (Full-screen drawer on mobile when selected) */}
        <div
          className={
            selectedJob
              ? 'fixed inset-0 z-50 bg-[#09090b] flex flex-col lg:static lg:inset-auto lg:z-auto lg:bg-transparent lg:block lg:col-span-5'
              : 'hidden lg:block lg:col-span-5'
          }
        >
          {selectedJob && (
            <div className="lg:hidden sticky top-0 z-10 flex items-center justify-between gap-2 px-3 py-2.5 bg-[#0c0c0e]/95 backdrop-blur-md border-b border-white/[0.08] shrink-0">
              <button
                type="button"
                onClick={() => setSelectedJob(null)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200 hover:text-white px-2 py-1 rounded-lg bg-white/[0.06]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Pipeline
              </button>
              <span className="font-mono text-xs font-semibold text-zinc-300">
                {selectedJob.matchScore === 0 && !selectedJob.matchSummary
                  ? 'PENDING'
                  : `${selectedJob.matchScore}% Match`}
              </span>
            </div>
          )}
          <div className="jp-panel rounded-none lg:rounded-xl border-0 lg:border p-4 pb-10 lg:pb-4 space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6.5rem)] overflow-y-auto flex-1">
            {!selectedJob ? (
              <div className="text-center py-14 text-xs text-zinc-500 space-y-2">
                <FileText className="w-5 h-5 text-zinc-600 mx-auto" />
                <p>Select a role from the list to inspect details, prepare cover letters, or execute Auto-Apply.</p>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-zinc-100 leading-snug">
                        {selectedJob.title}
                      </h3>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        {selectedJob.company} · {selectedJob.location}
                      </p>
                    </div>
                    <select
                      value={selectedJob.status}
                      onChange={(e) => updateStatus(selectedJob.id, e.target.value)}
                      className="jp-input px-2 py-1 text-[11px] shrink-0"
                    >
                      <option value="discovered">Discovered</option>
                      <option value="tailoring">Tailoring</option>
                      <option value="queued">Queued</option>
                      <option value="applied">Applied</option>
                      <option value="interviewing">Interviewing</option>
                      <option value="offer">Offer</option>
                      <option value="needs_attention">Needs Triage</option>
                      <option value="skipped">Skipped</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap gap-3 text-xs pt-0.5">
                    <a
                      href={selectedJob.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-zinc-300 hover:text-white underline underline-offset-2"
                    >
                      Original Listing ↗
                    </a>
                    {selectedJob.applyUrl && selectedJob.applyUrl !== selectedJob.url && (
                      <a
                        href={selectedJob.applyUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-emerald-400 hover:text-emerald-300 underline underline-offset-2"
                      >
                        Direct Form ↗
                      </a>
                    )}
                    {selectedJob.applyEmail && (
                      <span className="font-mono text-[11px] text-zinc-400">
                        {selectedJob.applyEmail}
                      </span>
                    )}
                  </div>
                </div>

                {/* Static CV Selector */}
                <div className="jp-well p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="jp-label">Static CV Attachment</span>
                    <button
                      type="button"
                      onClick={onNavigateBrain}
                      className="text-zinc-300 hover:text-white underline underline-offset-2"
                    >
                      Manage CVs →
                    </button>
                  </div>
                  {cvs.length === 0 ? (
                    <p className="text-[11px] text-amber-300">
                      No static CV uploaded yet — upload EN/TR PDFs in Profile &amp; Brain.
                    </p>
                  ) : (
                    <select
                      value={selectedJob.selectedCvId ?? ''}
                      onChange={(e) => updateJobCvOverride(selectedJob, e.target.value)}
                      className="w-full jp-input px-2.5 py-1.5 text-xs"
                    >
                      <option value="">
                        Auto-Match ({selectedJob.language === 'tr' ? 'Turkish CV' : 'English CV'})
                      </option>
                      {cvs.map((c) => (
                        <option key={c.id} value={c.id}>
                          [{c.slot.toUpperCase()}] {c.fileName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Actions */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {onOpenInAssistant && (
                    <button
                      type="button"
                      onClick={() => onOpenInAssistant(selectedJob.id)}
                      className="jp-btn-secondary py-2 px-2 text-xs flex items-center justify-center gap-1"
                      title="Open job in Career Writing Studio (Motivation letters, emails, Q&A)"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Studio
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => tailorJob(selectedJob.id)}
                    className="jp-btn-secondary py-2 px-2 text-xs flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    {busyAction === 'tailor' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    Cover Letter
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => applyJob(selectedJob.id, true)}
                    className="jp-btn-secondary py-2 px-2 text-xs flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    {busyAction === 'dry' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                    Dry Run
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => applyJob(selectedJob.id, false)}
                    className="jp-btn-primary py-2 px-2 text-xs flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    {busyAction === 'apply' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Zap className="w-3.5 h-3.5" />
                    )}
                    Auto-Apply
                  </button>
                </div>

                {actionResultMsg && (
                  <div className="jp-well p-2.5 border-white/[0.12] text-xs text-zinc-200">
                    {actionResultMsg}
                  </div>
                )}

                {selectedJob.missingQuestions && selectedJob.missingQuestions.length > 0 && (
                  <div className="jp-well p-3 border-amber-500/25 space-y-2">
                    <div className="text-xs font-medium text-amber-300">
                      Questions Requiring Input
                    </div>
                    {selectedJob.missingQuestions.map((mq, idx) => (
                      <div key={idx} className="space-y-1">
                        <label className="block text-[11px] text-zinc-300">{mq.label}</label>
                        <input
                          value={qaAnswers[idx] || ''}
                          onChange={(e) =>
                            setQaAnswers((prev) => ({ ...prev, [idx]: e.target.value }))
                          }
                          placeholder="Enter truthful answer..."
                          className="w-full jp-input px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => answerAndRetry(selectedJob)}
                      className="w-full jp-btn-primary py-1.5 text-xs flex items-center justify-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" /> Save &amp; Retry Apply
                    </button>
                  </div>
                )}

                {(selectedJob.tailoredResumePath || selectedJob.tailoredCoverLetter) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {selectedJob.tailoredResumePath ? (
                      <a
                        href={`/files/cvs/${selectedJob.tailoredResumePath.split(/[\\/]/).pop()}?token=${encodeURIComponent(getToken())}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-center py-2 px-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs font-medium hover:bg-emerald-500/15"
                      >
                        Static CV PDF ↗
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={onNavigateBrain}
                        className="text-center py-2 px-2 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-300 text-xs font-medium"
                      >
                        Upload CV →
                      </button>
                    )}
                    {selectedJob.tailoredCoverLetter && (
                      <a
                        href={`/files/pdfs/${`${selectedJob.id}-${selectedJob.company}-${selectedJob.title}`
                          .replace(/[^a-zA-Z0-9_-]/g, '_')
                          .slice(0, 80)}-cover-letter.pdf?token=${encodeURIComponent(getToken())}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-center py-2 px-2 rounded-lg bg-zinc-900 border border-white/[0.1] text-zinc-200 text-xs font-medium hover:border-white/[0.2]"
                      >
                        Cover Letter PDF ↗
                      </a>
                    )}
                  </div>
                )}

                {selectedJob.tailoredCoverLetter && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="jp-label">Cover Letter</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(selectedJob.tailoredCoverLetter);
                          setCopiedCover(true);
                          setTimeout(() => setCopiedCover(false), 1800);
                        }}
                        className="text-[11px] text-zinc-400 hover:text-zinc-100 flex items-center gap-1"
                      >
                        {copiedCover ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedCover ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <div className="jp-well p-3 text-xs text-zinc-300 whitespace-pre-wrap max-h-48 overflow-y-auto leading-relaxed">
                      {selectedJob.tailoredCoverLetter}
                    </div>
                  </div>
                )}

                {selectedJob.description && (
                  <div className="space-y-1.5">
                    <div className="jp-label">Role Description</div>
                    <div className="jp-well p-3 text-[11px] text-zinc-400 whitespace-pre-wrap max-h-44 overflow-y-auto leading-relaxed">
                      {selectedJob.description}
                    </div>
                  </div>
                )}

                {selectedJob.notes && (
                  <div className="jp-well p-2.5 text-xs text-zinc-300">
                    <span className="jp-label mr-1.5">Notes:</span>
                    {selectedJob.notes}
                  </div>
                )}

                {jobApps.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                    <div className="jp-section-kicker">
                      Attempt History ({jobApps.length})
                    </div>
                    {jobApps.map((app) => (
                      <div key={app.id} className="jp-well p-2.5 space-y-2 text-[11px]">
                        <div className="flex items-center justify-between font-mono">
                          <span className="uppercase font-medium text-zinc-200">
                            {app.status} {app.strategy ? `(${app.strategy})` : ''}
                          </span>
                          <span className="text-zinc-500">
                            {Object.keys(app.filledFields || {}).length} fields
                          </span>
                        </div>
                        <p className="text-zinc-400">{app.notes}</p>
                        {app.stepsLog?.length > 0 && (
                          <ul className="space-y-0.5 text-zinc-500 list-disc list-inside font-mono text-[10px]">
                            {app.stepsLog.map((s, idx) => (
                              <li key={idx}>{s}</li>
                            ))}
                          </ul>
                        )}
                        {app.afterScreenshot && (
                          <img
                            src={`/files/screenshots/${app.afterScreenshot}?token=${encodeURIComponent(getToken())}`}
                            alt="Application screenshot"
                            className="rounded-lg border border-white/[0.08] w-full"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
