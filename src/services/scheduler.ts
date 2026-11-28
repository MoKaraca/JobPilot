import cron, { ScheduledTask } from 'node-cron';
import { closePersistentBrowser } from '../automation/browser.js';
import { processAutoApplyQueue } from '../automation/applier.js';
import { getAutomationSettings, pruneExpiredJobs } from '../db/database.js';
import { runJobScan } from '../scanners/index.js';
import { sendAlert } from './notifier.js';

let activeHttpTask: ScheduledTask | null = null;
let activeDomTask: ScheduledTask | null = null;
let isRunning = false;

export async function runFullAutonomousCycle(options?: {
  allowBrowser?: boolean;
}): Promise<{
  scannedCount: number;
  newJobsCount: number;
  applied: number;
  preparedPackets: number;
  needsAttention: number;
}> {
  if (isRunning) {
    return {
      scannedCount: 0,
      newJobsCount: 0,
      applied: 0,
      preparedPackets: 0,
      needsAttention: 0,
    };
  }
  isRunning = true;
  const allowBrowser = options?.allowBrowser ?? false;

  try {
    const settings = getAutomationSettings();
    const retention = Math.max(1, settings.jobRetentionDays || 7);
    pruneExpiredJobs(retention, undefined, {
      highMatchRetentionDays: Math.max(retention, settings.highMatchRetentionDays || 30),
    });

    const scanRes = await runJobScan({ allowBrowser });
    const applyRes = await processAutoApplyQueue(false);

    if (scanRes.newJobs.length > 0 || applyRes.applied > 0 || applyRes.preparedPackets > 0) {
      await sendAlert({
        type: 'info',
        title: `Autonomous Cycle (${allowBrowser ? 'Full HTTP + Browser' : 'Fast HTTP'}): +${scanRes.newJobs.length} job(s)`,
        message: `Scanned ${scanRes.scannedCount} listings, added ${scanRes.newJobs.length} new job(s), auto-submitted ${applyRes.applied}, prepared ${applyRes.preparedPackets} assisted packet(s), ${applyRes.needsAttention} need attention.`,
      });
    }

    return {
      scannedCount: scanRes.scannedCount,
      newJobsCount: scanRes.newJobs.length,
      applied: applyRes.applied,
      preparedPackets: applyRes.preparedPackets,
      needsAttention: applyRes.needsAttention,
    };
  } finally {
    isRunning = false;
    // Proactively release Chromium memory on TrueNAS if no apply pages remain active
    if (allowBrowser) {
      closePersistentBrowser().catch(() => {});
    }
  }
}

export function refreshScheduler(): void {
  if (activeHttpTask) {
    activeHttpTask.stop();
    activeHttpTask = null;
  }
  if (activeDomTask) {
    activeDomTask.stop();
    activeDomTask = null;
  }

  const settings = getAutomationSettings();
  if (!settings.scanEnabled) return;

  // Tier 1: Fast zero-Chromium HTTP/JSON discovery on staggered minute (default 17 */4 * * *)
  const httpExpr = cron.validate(settings.scanCron) ? settings.scanCron : '17 */4 * * *';
  activeHttpTask = cron.schedule(httpExpr, () => {
    runFullAutonomousCycle({ allowBrowser: false }).catch((err) => {
      console.error('Scheduled HTTP cycle error:', err);
    });
  });

  // Tier 2: Twice-daily Playwright DOM scrape fallback (default 35 8,19 * * *) with immediate browser reap
  const domExpr = cron.validate(settings.domScanCron) ? settings.domScanCron : '35 8,19 * * *';
  activeDomTask = cron.schedule(domExpr, () => {
    runFullAutonomousCycle({ allowBrowser: true }).catch((err) => {
      console.error('Scheduled DOM cycle error:', err);
    });
  });
}
