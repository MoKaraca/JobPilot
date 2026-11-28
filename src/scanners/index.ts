import { detectApplyStrategy, isAutoApplyReady } from '../automation/ats-detector.js';
import {
  AiAuthOrConfigError,
  isAuthOrConfigError,
  QuotaExceededError,
} from '../brain/ai.js';
import { syncObsidianBrain } from '../brain/obsidian-sync.js';
import { detectEmployerLanguage } from '../brain/persona.js';
import { evaluateJobsBatch } from '../brain/tailor.js';
import {
  findJobByCompanyAndTitle,
  getAutomationSettings,
  getJob,
  getProfile,
  hasSeenJob,
  JobRecord,
  listJobs,
  pruneExpiredJobs,
  recordScanRun,
  ScanRunRecord,
  ScanSourceStat,
  upsertJob,
} from '../db/database.js';
import { sendAlert } from '../services/notifier.js';
import { arbeitnowScanner } from './arbeitnow.js';
import { atsBoardsScanner } from './ats-boards.js';
import { erasmusCareersScanner, scanCustomCareerUrl } from './custom-url.js';
import { indeedTrScanner } from './indeed-tr.js';
import { kariyerScanner } from './kariyer.js';
import { linkedinScanner } from './linkedin.js';
import { buildBilingualQueryPlan } from './query-planner.js';
import { remoteApisScanner } from './remote-apis.js';
import {
  secretcvScanner,
  toptalentScanner,
  yenibirisScanner,
  youthallScanner,
} from './turkish-boards.js';
import { DiscoveredJob, JobScanner, ScanContext } from './types.js';
import {
  isEuropeanOrRemoteLocation,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  isSeniorExclusion,
  isTurkeyLocation,
} from './utils.js';
import { vizyonerGencScanner } from './vizyoner-genc.js';

const SCANNERS: Record<string, JobScanner> = {
  ats_boards: atsBoardsScanner,
  vizyoner_genc: vizyonerGencScanner,
  linkedin: linkedinScanner,
  kariyer: kariyerScanner,
  toptalent: toptalentScanner,
  youthall: youthallScanner,
  arbeitnow: arbeitnowScanner,
  remote_apis: remoteApisScanner,
  erasmus_careers: erasmusCareersScanner,
  // Legacy opt-in boards
  indeed_tr: indeedTrScanner,
  yenibiris: yenibirisScanner,
  secretcv: secretcvScanner,
};

export function buildScanContext(options?: { allowBrowser?: boolean }): ScanContext {
  const settings = getAutomationSettings();
  const profile = getProfile();

  const plan = buildBilingualQueryPlan(
    settings.searchQueries,
    profile.targetRoles,
    settings.internshipOnly
  );

  const locations =
    profile.targetLocations.length > 0 ? profile.targetLocations : ['İstanbul', 'Remote'];

  const targetCountries =
    settings.targetCountries.length > 0
      ? settings.targetCountries
      : profile.targetCountries;

  return {
    queries: plan.allQueries,
    enQueries: plan.enQueries,
    trQueries: plan.trQueries,
    allowBrowser: options?.allowBrowser ?? true,
    locations,
    internationalEnabled: settings.internationalInternshipsEnabled,
    searchScope: settings.internationalInternshipsEnabled ? settings.searchScope : 'domestic',
    internshipOnly: settings.internshipOnly,
    targetCountries,
    atsCompanySlugs: settings.atsCompanySlugs,
    linkedinEasyApplyOnly: settings.linkedinEasyApplyOnly,
  };
}

function getPendingDiscoveredJobs(): JobRecord[] {
  const internshipOnly = getAutomationSettings().internshipOnly;
  return listJobs('discovered', undefined, internshipOnly)
    .filter((j) => j.matchScore === 0 && !j.matchSummary)
    .sort((a, b) => {
      const aReady = isAutoApplyReady(a.applyStrategy) ? 0 : 1;
      const bReady = isAutoApplyReady(b.applyStrategy) ? 0 : 1;
      if (aReady !== bReady) return aReady - bReady;
      return b.id - a.id;
    });
}

export async function scorePendingJobs(limit = 200): Promise<{
  pendingBefore: number;
  scoredCount: number;
  remainingPending: number;
  error?: string;
}> {
  const pending = getPendingDiscoveredJobs();
  if (pending.length === 0) {
    return { pendingBefore: 0, scoredCount: 0, remainingPending: 0 };
  }

  const batch = pending.slice(0, Math.max(1, limit));
  let scoredCount = 0;

  try {
    const evaluated = await evaluateJobsBatch(batch);
    scoredCount = evaluated.size;
    return {
      pendingBefore: pending.length,
      scoredCount,
      remainingPending: getPendingDiscoveredJobs().length,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof QuotaExceededError) {
      await sendAlert({
        type: 'warning',
        title: 'Mistral API Rate / Quota Limit Reached — Scoring Paused',
        message: `Scored ${scoredCount} pending job(s) before hitting the rate/quota limit. ${getPendingDiscoveredJobs().length} job(s) remain pending.`,
        sendEmail: false,
      });
    } else if (err instanceof AiAuthOrConfigError || isAuthOrConfigError(err)) {
      await sendAlert({
        type: 'error',
        title: 'AI Scoring Failed — Check Mistral API Key',
        message: `Could not score ${pending.length} pending job(s): ${msg}. Open Settings & Mistral to paste a valid API key.`,
        sendEmail: false,
      });
    } else {
      await sendAlert({
        type: 'error',
        title: 'AI Scoring Error',
        message: `Batch scoring stopped early: ${msg}`,
        sendEmail: false,
      });
    }
    return {
      pendingBefore: pending.length,
      scoredCount,
      remainingPending: getPendingDiscoveredJobs().length,
      error: msg,
    };
  }
}

export async function runJobScan(options?: { allowBrowser?: boolean }): Promise<{
  scannedCount: number;
  newJobs: JobRecord[];
  errors: string[];
  sourceStats: ScanSourceStat[];
  scanRun: ScanRunRecord;
}> {
  const startedAt = new Date().toISOString();
  // Incrementally sync Obsidian Brain notes if any changed via Syncthing
  await syncObsidianBrain({ force: false, embedMemories: false }).catch(() => {});

  const settings = getAutomationSettings();
  const retention = Math.max(1, settings.jobRetentionDays || 7);
  pruneExpiredJobs(retention, undefined, {
    highMatchRetentionDays: Math.max(retention, settings.highMatchRetentionDays || 30),
  });
  const ctx = buildScanContext(options);

  const discovered: DiscoveredJob[] = [];
  const errors: string[] = [];
  const sourceStats: ScanSourceStat[] = [];
  const statMap = new Map<string, ScanSourceStat>();

  const boardsToRun = [...settings.enabledBoards];
  if (ctx.internationalEnabled && ctx.searchScope !== 'domestic') {
    for (const intlBoard of ['ats_boards', 'arbeitnow', 'remote_apis']) {
      if (!boardsToRun.includes(intlBoard)) {
        boardsToRun.push(intlBoard);
      }
    }
  }

  for (const boardId of boardsToRun) {
    const scanner = SCANNERS[boardId];
    if (!scanner) continue;
    const t0 = Date.now();
    const stat: ScanSourceStat = {
      boardId,
      name: scanner.name,
      discovered: 0,
      added: 0,
      durationMs: 0,
      fetchedRaw: 0,
      droppedSeen: 0,
      droppedNoise: 0,
    };
    statMap.set(boardId, stat);
    sourceStats.push(stat);

    try {
      const jobs = await scanner.scan(ctx);
      stat.discovered = jobs.length;
      stat.fetchedRaw = jobs.length;
      discovered.push(...jobs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stat.error = msg;
      errors.push(`${scanner.name}: ${msg}`);
    } finally {
      stat.durationMs = Date.now() - t0;
    }
  }

  for (const customUrl of settings.customCareerUrls) {
    const t0 = Date.now();
    const stat: ScanSourceStat = {
      boardId: `custom:${customUrl}`,
      name: `Custom URL (${customUrl})`,
      discovered: 0,
      added: 0,
      durationMs: 0,
      fetchedRaw: 0,
      droppedSeen: 0,
      droppedNoise: 0,
    };
    statMap.set(stat.boardId, stat);
    sourceStats.push(stat);
    try {
      const jobs = await scanCustomCareerUrl(customUrl, ctx);
      stat.discovered = jobs.length;
      stat.fetchedRaw = jobs.length;
      discovered.push(...jobs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stat.error = msg;
      errors.push(`Custom URL (${customUrl}): ${msg}`);
    } finally {
      stat.durationMs = Date.now() - t0;
    }
  }

  const resolveStatForSource = (source: string): ScanSourceStat | undefined =>
    statMap.get(source) ||
    statMap.get(
      ['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable'].includes(source)
        ? 'ats_boards'
        : ''
    );

  const newJobs: JobRecord[] = [];
  const seenInBatch = new Set<string>();

  for (const item of discovered) {
    const stat = resolveStatForSource(item.source);

    if (isNoiseOrOffTargetPosting(item.title, item.description)) {
      if (stat) stat.droppedNoise = (stat.droppedNoise || 0) + 1;
      continue;
    }

    if (hasSeenJob(item.source, item.externalId)) {
      if (stat) stat.droppedSeen = (stat.droppedSeen || 0) + 1;
      continue;
    }

    const normComp = item.company.toLowerCase().replace(/[^a-z0-9]/g, '');
    const isPlaceholderComp = /employer$|host$/.test(item.company.trim().toLowerCase());
    const dedupKey = isPlaceholderComp
      ? `${item.source}::${item.externalId}`
      : `${normComp}::${item.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`;

    if (seenInBatch.has(dedupKey)) {
      if (stat) stat.droppedSeen = (stat.droppedSeen || 0) + 1;
      continue;
    }
    if (!isPlaceholderComp && findJobByCompanyAndTitle(item.company, item.title)) {
      if (stat) stat.droppedSeen = (stat.droppedSeen || 0) + 1;
      continue;
    }
    seenInBatch.add(dedupKey);

    const detected = detectApplyStrategy(item.url, item.applyUrl, item.applyEmail, item.source);
    const isIntl =
      item.isInternational ?? !isTurkeyLocation(`${item.location} ${item.title}`);
    const isIntern = isSeniorExclusion(item.title)
      ? false
      : isInternshipPosting(item.title, item.description);
    if (ctx.internshipOnly && !isIntern) {
      if (stat) stat.droppedNoise = (stat.droppedNoise || 0) + 1;
      continue;
    }
    const language = detectEmployerLanguage(`${item.title} ${item.description}`, isIntl);

    const { record, inserted } = upsertJob({
      source: item.source,
      externalId: item.externalId,
      title: item.title,
      company: item.company,
      location: item.location,
      workMode: item.workMode,
      language,
      url: item.url,
      description: item.description,
      matchScore: 0,
      matchSummary: '',
      missingSkills: [],
      status: 'discovered',
      tailoredResumePath: '',
      tailoredCoverLetter: '',
      notes: '',
      applyUrl: detected.resolvedApplyUrl,
      applyStrategy: item.applyStrategy || detected.strategy,
      applyEmail: item.applyEmail || '',
      isInternational: isIntl,
      isInternship: isIntern,
    });

    if (inserted) {
      newJobs.push(record);
      if (stat) stat.added++;
    } else if (stat) {
      stat.droppedSeen = (stat.droppedSeen || 0) + 1;
    }
  }

  // Prioritize ATS & Auto-Apply Ready jobs when scoring in batches
  const toScore = getPendingDiscoveredJobs().slice(0, 40);

  let scoredCount = 0;
  let quotaPaused = false;
  let scoringFailed = false;

  if (toScore.length > 0) {
    try {
      const evaluated = await evaluateJobsBatch(toScore);
      scoredCount = evaluated.size;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof QuotaExceededError) {
        quotaPaused = true;
        errors.push(`AI scoring paused (rate/quota): ${msg}`);
        await sendAlert({
          type: 'warning',
          title: 'Mistral API Rate / Quota Limit Reached — Scoring Paused',
          message: `Saved ${newJobs.length} newly discovered job(s) to your database. AI scoring paused cleanly and will resume automatically on the next cycle.`,
        });
      } else if (err instanceof AiAuthOrConfigError || isAuthOrConfigError(err)) {
        scoringFailed = true;
        errors.push(`AI scoring failed: ${msg}`);
        await sendAlert({
          type: 'error',
          title: 'AI Scoring Failed — Check Mistral API Key',
          message: `Saved ${newJobs.length} newly discovered job(s), but AI scoring failed (${msg}). Update your Mistral API key in Settings & Mistral.`,
        });
      } else {
        scoringFailed = true;
        errors.push(`AI scoring failed: ${msg}`);
        await sendAlert({
          type: 'error',
          title: 'AI Scoring Error',
          message: `Saved ${newJobs.length} newly discovered job(s), but AI scoring failed: ${msg}`,
        });
      }
    }
  }

  const refreshedNewJobs = newJobs.map((j) => getJob(j.id) ?? j);

  if (refreshedNewJobs.length > 0 && !quotaPaused && !scoringFailed) {
    const top = [...refreshedNewJobs].sort((a, b) => b.matchScore - a.matchScore)[0];
    await sendAlert({
      type: 'info',
      title: `Scan complete: ${refreshedNewJobs.length} new job(s) found`,
      message: `Top match: ${top.title} @ ${top.company} (${top.matchScore}% match, ${top.applyStrategy}).`,
      sendEmail: false,
    });
  }

  const scanRun = recordScanRun({
    startedAt,
    finishedAt: new Date().toISOString(),
    internationalMode: ctx.internationalEnabled,
    totalDiscovered: discovered.length,
    newJobsAdded: refreshedNewJobs.length,
    scoredCount,
    sourceStats,
    errors,
  });

  return {
    scannedCount: discovered.length,
    newJobs: refreshedNewJobs,
    errors,
    sourceStats,
    scanRun,
  };
}
