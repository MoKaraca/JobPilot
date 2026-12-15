import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  Send,
  Zap,
} from 'lucide-react';
import { apiFetch, getToken } from '../api.js';
import {
  ApplicationLog,
  AutomationSettings,
  getStrategyMeta,
  HealthPayload,
  JobRecord,
  ScanRunRecord,
  Tab,
} from '../types.js';

interface DashboardPageProps {
  jobs: JobRecord[];
  newJobs24h: JobRecord[];
  needsAttentionJobs: JobRecord[];
  autoApplyReadyJobs: JobRecord[];
  appliedJobs: JobRecord[];
  applications: ApplicationLog[];
  scans: ScanRunRecord[];
  settings: AutomationSettings | null;
  health: HealthPayload | null;
  scanBusy: boolean;
  onRunScan: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onNavigateTab: (tab: Tab) => void;
  onSelectJobInPipeline: (job: JobRecord) => void;
}

export default function DashboardPage({
  jobs,
  newJobs24h,
  needsAttentionJobs,
  autoApplyReadyJobs,
  appliedJobs,
  applications,
  scans,
  settings,
  health,
  scanBusy,
  onRunScan,
  onRefresh,
  onNavigateTab,
  onSelectJobInPipeline,
}: DashboardPageProps) {
  const [queueBusy, setQueueBusy] = useState(false);
  const [scoringPending, setScoringPending] = useState(false);
  const [queueMessage, setQueueMessage] = useState('');
  const [qaDrafts, setQaDrafts] = useState<Record<string, string>>({});
  const [retryingJobId, setRetryingJobId] = useState<number | null>(null);
  const [expandedShotId, setExpandedShotId] = useState<number | null>(null);

  const lastScan = scans[0] || null;
  const intlCount = jobs.filter((j) => j.isInternational).length;
  const domesticCount = jobs.length - intlCount;
  const pendingScoreCount = jobs.filter(
    (j) => j.status === 'discovered' && j.matchScore === 0 && !j.matchSummary
  ).length;

  const activeProviderLabel =
    health?.aiInfo?.provider === 'mistral'
      ? 'Mistral'
      : health?.aiInfo?.provider === 'openai_compatible'
        ? health.aiInfo.fastModel || 'Custom API'
        : health?.aiInfo?.fastModel || 'Gemini';

  const activeScopeLabel = settings?.internationalInternshipsEnabled
    ? settings.searchScope === 'international'
      ? 'EU / Intl Only'
      : 'Turkey + EU'
    : 'Turkey Only';

  async function scoreAllPending() {
    setScoringPending(true);
    setQueueMessage('');
    try {
      const res = await apiFetch<{
        pendingBefore: number;
        scoredCount: number;
        remainingPending: number;
      }>('/api/jobs/score-pending', {
        method: 'POST',
        body: JSON.stringify({ limit: 200 }),
      });
      setQueueMessage(
        `Scored ${res.scoredCount} pending role(s) (${res.remainingPending} remaining).`
      );
      await onRefresh();
    } catch (err) {
      setQueueMessage(`Scoring error: ${err instanceof Error ? err.message : String(err)}`);
      await onRefresh();
    } finally {
      setScoringPending(false);
    }
  }

  async function runQueueNow() {
    setQueueBusy(true);
    setQueueMessage('');
    try {
      const res = await apiFetch<{
        processed: number;
        applied: number;
        preparedPackets?: number;
        needsAttention: number;
        failed: number;
      }>('/api/jobs/apply-queue', { method: 'POST' });
      setQueueMessage(
        `Processed ${res.processed} role(s): ${res.applied} submitted, ${res.preparedPackets || 0} packet(s) prepared, ${res.needsAttention} need triage, ${res.failed} failed.`
      );
      await onRefresh();
    } catch (err) {
      setQueueMessage(`Queue error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setQueueBusy(false);
    }
  }

  async function submitMissingAnswers(job: JobRecord) {
    setRetryingJobId(job.id);
    try {
      const answers = (job.missingQuestions || []).map((q, idx) => ({
        label: q.label,
        answer: qaDrafts[`${job.id}:${idx}`] || '',
      }));
      await apiFetch(`/api/jobs/${job.id}/answer-and-retry`, {
        method: 'POST',
        body: JSON.stringify({ answers, autoSubmit: true }),
      });
      await onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setRetryingJobId(null);
    }
  }

  async function retryJobDirectly(jobId: number) {
    setRetryingJobId(jobId);
    try {
      await apiFetch(`/api/jobs/${jobId}/apply`, {
        method: 'POST',
        body: JSON.stringify({ autoSubmit: true }),
      });
      await onRefresh();
    } finally {
      setRetryingJobId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="jp-panel p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="jp-section-kicker">Active Pipeline</span>
            <span className="font-mono tabular-nums text-[11px] text-emerald-400">
              +{newJobs24h.length} 24h
            </span>
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums tracking-tight text-zinc-100">
            {jobs.length}
          </div>
          <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
            {domesticCount} TR · {intlCount} EU
          </div>
        </div>

        <div className="jp-panel p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="jp-section-kicker">Auto-Apply Ready</span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums tracking-tight text-zinc-100">
            {autoApplyReadyJobs.length}
          </div>
          <div className="text-[11px] text-zinc-500">
            Direct ATS &amp; Easy Apply
          </div>
        </div>

        <div className="jp-panel p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="jp-section-kicker">Submitted</span>
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-400" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums tracking-tight text-zinc-100">
            {appliedJobs.length}
          </div>
          <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
            {applications.filter((a) => a.status === 'success').length} verified logs
          </div>
        </div>

        <div className="jp-panel p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="jp-section-kicker">Needs Triage</span>
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                needsAttentionJobs.length > 0 ? 'bg-amber-400' : 'bg-zinc-600'
              }`}
            />
          </div>
          <div
            className={`text-2xl font-semibold font-mono tabular-nums tracking-tight ${
              needsAttentionJobs.length > 0 ? 'text-amber-300' : 'text-zinc-100'
            }`}
          >
            {needsAttentionJobs.length}
          </div>
          <div className="text-[11px] text-zinc-500">
            Questions or manual review
          </div>
        </div>
      </div>

      {/* Pipeline Command Strip */}
      <div className="jp-panel p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-zinc-100">Pipeline Controls</span>
            <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-zinc-900 border border-white/[0.08] text-zinc-300">
              {activeScopeLabel}
            </span>
            {settings?.internshipOnly && (
              <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                Strict Internships
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400">
            Scoring via <span className="text-zinc-200 font-mono">{activeProviderLabel}</span> · auto-apply threshold{' '}
            <span className="text-zinc-200 font-mono tabular-nums">{settings?.minMatchScore ?? 78}%</span>
          </p>
          {queueMessage && (
            <p className="text-xs text-emerald-300 pt-0.5">{queueMessage}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingScoreCount > 0 && (
            <button
              type="button"
              onClick={scoreAllPending}
              disabled={scoringPending || scanBusy}
              className="px-3 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/25 text-xs font-medium text-amber-300 flex items-center gap-1.5 disabled:opacity-50 transition"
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
            onClick={onRunScan}
            disabled={scanBusy}
            className="jp-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanBusy ? 'animate-spin' : ''}`} />
            {scanBusy ? 'Scanning...' : 'Scan Sources'}
          </button>

          <button
            type="button"
            onClick={runQueueNow}
            disabled={queueBusy || !health?.aiConfigured}
            className="jp-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-50"
          >
            {queueBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            {queueBusy ? 'Running Queue...' : 'Run Auto-Apply'}
          </button>
        </div>
      </div>

      {/* Main Split: Action Required & Scanner Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Triage Queue */}
        <div className="jp-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle
                className={`w-4 h-4 ${
                  needsAttentionJobs.length > 0 ? 'text-amber-400' : 'text-zinc-500'
                }`}
              />
              <h2 className="text-sm font-medium text-zinc-100">
                Action Required{' '}
                <span className="font-mono text-xs text-zinc-500">
                  ({needsAttentionJobs.length})
                </span>
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('jobs')}
              className="text-xs text-zinc-400 hover:text-zinc-100 flex items-center gap-1 transition"
            >
              View Pipeline <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {needsAttentionJobs.length === 0 ? (
            <div className="jp-well p-6 text-center text-xs text-zinc-500">
              Queue is clear. Form prompts requiring new answers surface here for one-time capture.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
              {needsAttentionJobs.map((job) => {
                const meta = getStrategyMeta(job.applyStrategy);
                const busy = retryingJobId === job.id;
                return (
                  <div key={job.id} className="jp-well p-3.5 space-y-2.5 border-amber-500/20">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${meta.badgeClass}`}>
                            {meta.label}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] text-zinc-300">
                            {job.matchScore}%
                          </span>
                        </div>
                        <div className="text-xs font-medium text-zinc-100 mt-1.5 truncate">
                          {job.title}
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate">{job.company}</div>
                        {job.notes && (
                          <p className="text-[11px] text-amber-300/90 mt-1">{job.notes}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSelectJobInPipeline(job)}
                          className="jp-btn-secondary px-2 py-1 text-[11px]"
                        >
                          Inspect
                        </button>
                        <a
                          href={job.applyUrl || job.url}
                          target="_blank"
                          rel="noreferrer"
                          className="jp-btn-secondary p-1.5"
                          title="Open Application Page"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>

                    {job.missingQuestions && job.missingQuestions.length > 0 ? (
                      <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                        <div className="text-[11px] text-zinc-400">
                          Save response to Brain memory and retry:
                        </div>
                        {job.missingQuestions.map((mq, idx) => (
                          <div key={idx} className="space-y-1">
                            <label className="block text-[11px] text-zinc-300">
                              {mq.label}
                              {mq.reason && (
                                <span className="text-zinc-500 ml-1">({mq.reason})</span>
                              )}
                            </label>
                            <input
                              value={qaDrafts[`${job.id}:${idx}`] || ''}
                              onChange={(e) =>
                                setQaDrafts((prev) => ({
                                  ...prev,
                                  [`${job.id}:${idx}`]: e.target.value,
                                }))
                              }
                              placeholder="Enter factual answer..."
                              className="w-full jp-input px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        ))}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => submitMissingAnswers(job)}
                          className="w-full jp-btn-primary py-1.5 text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          {busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          Save Answers &amp; Retry
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => retryJobDirectly(job.id)}
                        className="w-full jp-btn-secondary py-1.5 text-xs flex items-center justify-center gap-1.5"
                      >
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        Retry Auto-Apply
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Scanner Telemetry */}
        <div className="jp-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-zinc-100">Scanner Telemetry</h2>
            {lastScan && (
              <span className="font-mono tabular-nums text-[11px] text-zinc-500">
                {lastScan.totalDiscovered} found · {lastScan.newJobsAdded} added ·{' '}
                {lastScan.scoredCount} scored
              </span>
            )}
          </div>

          {lastScan && lastScan.errors && lastScan.errors.length > 0 && (
            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300 space-y-0.5">
              {lastScan.errors.map((errMsg, idx) => (
                <div key={idx}>{errMsg}</div>
              ))}
            </div>
          )}

          {!lastScan ? (
            <div className="jp-well p-6 text-center text-xs text-zinc-500 space-y-2.5">
              <p>No scan runs recorded yet.</p>
              <button
                type="button"
                onClick={onRunScan}
                disabled={scanBusy}
                className="jp-btn-primary px-3 py-1.5 text-xs"
              >
                Run Initial Scan
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] text-left text-xs">
                <thead>
                  <tr className="jp-section-kicker border-b border-white/[0.06]">
                    <th className="py-2 pr-2 font-medium">Source</th>
                    <th className="py-2 px-2 text-right font-medium" title="Raw postings retrieved from source">
                      Raw
                    </th>
                    <th
                      className="py-2 px-2 text-right font-medium"
                      title="Discarded by filters: i=non-intern, q=off-query, x=excluded/noise, l=location"
                    >
                      Filtered
                    </th>
                    <th className="py-2 px-2 text-right font-medium" title="Duplicate / already-seen listings">
                      Dup
                    </th>
                    <th className="py-2 px-2 text-right font-medium">Added</th>
                    <th className="py-2 px-2 text-right font-medium">Time</th>
                    <th className="py-2 pl-2 font-medium">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {lastScan.sourceStats.map((st) => {
                    const rawCount = st.fetchedRaw ?? st.discovered;
                    const filterParts: string[] = [];
                    if (st.droppedNonIntern) filterParts.push(`${st.droppedNonIntern}i`);
                    if (st.droppedQuery) filterParts.push(`${st.droppedQuery}q`);
                    if (st.droppedNoise) filterParts.push(`${st.droppedNoise}x`);
                    if (st.droppedLocation) filterParts.push(`${st.droppedLocation}l`);
                    const totalFiltered =
                      (st.droppedNonIntern || 0) +
                      (st.droppedQuery || 0) +
                      (st.droppedNoise || 0) +
                      (st.droppedLocation || 0);
                    return (
                      <tr
                        key={st.boardId}
                        className="hover:bg-white/[0.02]"
                        title={st.statusNote || st.error || st.name}
                      >
                        <td className="py-2 pr-2 text-zinc-200 truncate max-w-[170px]" title={st.name}>
                          {st.name}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-zinc-400">
                          {rawCount}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-zinc-500 text-[11px]">
                          {totalFiltered > 0 ? filterParts.join('/') : '—'}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-zinc-500 text-[11px]">
                          {st.droppedSeen ? st.droppedSeen : '—'}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums font-medium text-emerald-400">
                          {st.added}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-zinc-500">
                          {(st.durationMs / 1000).toFixed(1)}s
                        </td>
                        <td className="py-2 pl-2">
                          {st.error ? (
                            <span
                              className="inline-flex items-center gap-1 font-mono text-[10px] text-rose-400"
                              title={st.error}
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                              FAIL
                            </span>
                          ) : st.rateLimited ? (
                            <span
                              className="inline-flex items-center gap-1 font-mono text-[10px] text-amber-400"
                              title={st.statusNote || 'Rate-limited (HTTP 429)'}
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                              429
                            </span>
                          ) : rawCount === 0 ? (
                            <span
                              className="inline-flex items-center gap-1 font-mono text-[10px] text-zinc-500"
                              title="Source returned 0 raw results"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
                              EMPTY
                            </span>
                          ) : st.discovered === 0 && totalFiltered > 0 ? (
                            <span
                              className="inline-flex items-center gap-1 font-mono text-[10px] text-amber-300"
                              title={st.statusNote || 'All raw results filtered out'}
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />
                              FILT
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400"
                              title={st.statusNote || 'OK'}
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              OK
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="pt-2 text-[10px] text-zinc-500 font-mono">
                Filtered legend: <span className="text-zinc-400">i</span>=non-intern ·{' '}
                <span className="text-zinc-400">q</span>=off-query ·{' '}
                <span className="text-zinc-400">x</span>=excluded/noise ·{' '}
                <span className="text-zinc-400">l</span>=out-of-scope
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Application Execution Audit */}
      <div className="jp-panel p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-zinc-100">Execution Log</h2>
          <span className="font-mono text-[11px] text-zinc-500">
            Last {Math.min(8, applications.length)} attempt(s)
          </span>
        </div>

        {applications.length === 0 ? (
          <p className="text-xs text-zinc-500 py-2">
            No submission attempts logged yet. Use Dry Run or Auto-Apply from the Pipeline view.
          </p>
        ) : (
          <div className="space-y-2">
            {applications.slice(0, 8).map((app) => (
              <div key={app.id} className="jp-well p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                    <span
                      className={`font-mono px-1.5 py-0.5 rounded text-[10px] uppercase border ${
                        app.status === 'success'
                          ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                          : app.status === 'needs_attention'
                            ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                            : app.status === 'draft'
                              ? 'bg-zinc-800 text-zinc-200 border-white/10'
                              : 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                      }`}
                    >
                      {app.status}
                    </span>
                    {app.strategy && (
                      <span className="font-mono px-1.5 py-0.5 rounded bg-zinc-900 border border-white/[0.06] text-[10px] text-zinc-400 uppercase">
                        {app.strategy}
                      </span>
                    )}
                    <a
                      href={app.targetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-zinc-300 hover:text-white hover:underline truncate max-w-md font-mono text-[11px]"
                    >
                      {app.targetUrl}
                    </a>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-zinc-500 font-mono">
                    <span>{Object.keys(app.filledFields || {}).length} fields</span>
                    {(app.beforeScreenshot || app.afterScreenshot) && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedShotId(expandedShotId === app.id ? null : app.id)
                        }
                        className="jp-btn-secondary px-2 py-0.5 text-[11px] font-sans"
                      >
                        {expandedShotId === app.id ? 'Hide Shots' : 'View Shots'}
                      </button>
                    )}
                  </div>
                </div>
                {app.notes && <p className="text-xs text-zinc-400">{app.notes}</p>}
                {app.stepsLog && app.stepsLog.length > 0 && (
                  <div className="text-[11px] text-zinc-400 flex flex-wrap gap-1">
                    {app.stepsLog.map((s, idx) => (
                      <span
                        key={idx}
                        className="font-mono px-1.5 py-0.5 rounded bg-[#111114] border border-white/[0.06]"
                      >
                        {idx + 1}. {s}
                      </span>
                    ))}
                  </div>
                )}
                {expandedShotId === app.id && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                    {app.beforeScreenshot && (
                      <div>
                        <div className="jp-label mb-1">Before</div>
                        <img
                          src={`/files/screenshots/${app.beforeScreenshot}?token=${encodeURIComponent(getToken())}`}
                          alt="Before"
                          className="rounded-lg border border-white/[0.08] w-full"
                        />
                      </div>
                    )}
                    {app.afterScreenshot && (
                      <div>
                        <div className="jp-label mb-1">After</div>
                        <img
                          src={`/files/screenshots/${app.afterScreenshot}?token=${encodeURIComponent(getToken())}`}
                          alt="After"
                          className="rounded-lg border border-white/[0.08] w-full"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
