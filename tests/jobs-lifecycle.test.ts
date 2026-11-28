import { describe, expect, it } from 'vitest';
import {
  deleteAlignedCompany,
  hasSeenJob,
  initDatabase,
  listAlignedCompanies,
  listAlignedCompaniesGrouped,
  listJobs,
  listJobsByAge,
  pruneExpiredJobs,
  recordAlignedCompany,
  updateJob,
  upsertJob,
} from '../src/db/database.js';

function insertTestJob(
  db: ReturnType<typeof initDatabase>,
  overrides: Partial<Parameters<typeof upsertJob>[0]> & { externalId: string; title: string; company: string }
) {
  return upsertJob(
    {
      source: 'linkedin',
      location: 'İstanbul',
      workMode: 'Hybrid',
      language: 'en',
      url: `https://www.linkedin.com/jobs/view/${overrides.externalId}/`,
      description: 'Test job description',
      matchScore: 50,
      matchSummary: 'Fair fit',
      missingSkills: [],
      status: 'discovered',
      tailoredResumePath: '',
      tailoredCoverLetter: '',
      notes: '',
      ...overrides,
    },
    db
  );
}

describe('Jobs 24h Inbox, 3-Day Auto-Delete & Aligned Companies Database', () => {
  it('separates jobs into New Finds (<24h), Main List (1-3d), and Applied', () => {
    const db = initDatabase(':memory:');

    const recent = insertTestJob(db, {
      externalId: 'job-new-1',
      title: 'SOC Analyst Intern',
      company: 'CyberCorp',
    });
    const middle = insertTestJob(db, {
      externalId: 'job-mid-1',
      title: 'Network Intern',
      company: 'NetWorks',
    });
    const applied = insertTestJob(db, {
      externalId: 'job-app-1',
      title: 'Security Engineer Intern',
      company: 'SecureBank',
      status: 'applied',
    });

    db.prepare(`UPDATE jobs SET createdAt = datetime('now', '-30 hours') WHERE id = ?`).run(middle.record.id);
    db.prepare(`UPDATE jobs SET createdAt = datetime('now', '-5 days') WHERE id = ?`).run(applied.record.id);

    const buckets = listJobsByAge(db);
    expect(buckets.newJobs24h.map((j) => j.id)).toEqual([recent.record.id]);
    expect(buckets.mainJobs.map((j) => j.id)).toEqual([middle.record.id]);
    expect(buckets.appliedJobs.map((j) => j.id)).toEqual([applied.record.id]);
  });

  it('prunes unapplied jobs older than 3 days while preserving seen_jobs and applied jobs', () => {
    const db = initDatabase(':memory:');

    const oldUnapplied = insertTestJob(db, {
      externalId: 'old-unapplied-1',
      title: 'Old Intern Role',
      company: 'OldCo',
      matchScore: 45,
    });
    const freshUnapplied = insertTestJob(db, {
      externalId: 'fresh-unapplied-1',
      title: 'Fresh Intern Role',
      company: 'FreshCo',
      matchScore: 55,
    });
    const oldApplied = insertTestJob(db, {
      externalId: 'old-applied-1',
      title: 'Applied Intern Role',
      company: 'KeptCo',
      status: 'applied',
      matchScore: 80,
    });

    db.prepare(`UPDATE jobs SET createdAt = datetime('now', '-4 days') WHERE id = ?`).run(oldUnapplied.record.id);
    db.prepare(`UPDATE jobs SET createdAt = datetime('now', '-5 days') WHERE id = ?`).run(oldApplied.record.id);

    const pruned = pruneExpiredJobs(3, db);
    expect(pruned).toBe(1);

    const remainingIds = listJobs(undefined, db).map((j) => j.id);
    expect(remainingIds).not.toContain(oldUnapplied.record.id);
    expect(remainingIds).toContain(freshUnapplied.record.id);
    expect(remainingIds).toContain(oldApplied.record.id);

    // Deleted job remains recorded in seen_jobs so scans do not re-add it
    expect(hasSeenJob('linkedin', 'old-unapplied-1', db)).toBe(true);
    expect(hasSeenJob('linkedin', 'never-seen-id', db)).toBe(false);
  });

  it('records 70%+ jobs in aligned_companies, preserves them across pruning, and groups by company', () => {
    const db = initDatabase(':memory:');

    const subThreshold = insertTestJob(db, {
      externalId: 'low-1',
      title: 'Support Intern',
      company: 'SubCo',
      matchScore: 0,
      matchSummary: '',
    });
    updateJob(subThreshold.record.id, { matchScore: 65, matchSummary: 'Below 70 threshold' }, db);
    expect(listAlignedCompanies(db)).toHaveLength(0);

    const high1 = insertTestJob(db, {
      externalId: 'high-1',
      title: 'Cybersecurity Intern',
      company: 'TÜHAŞ',
      matchScore: 0,
      matchSummary: '',
    });
    updateJob(
      high1.record.id,
      { matchScore: 75, matchSummary: 'Strong network and security match', missingSkills: ['SIEM'] },
      db
    );

    const high2 = insertTestJob(db, {
      externalId: 'high-2',
      title: 'Network Architecture Intern',
      company: 'TÜHAŞ',
      matchScore: 88,
      matchSummary: 'Excellent infrastructure fit',
    });

    const otherCo = insertTestJob(db, {
      externalId: 'high-3',
      title: 'System Monitoring Intern',
      company: 'Kartaca',
      matchScore: 72,
      matchSummary: 'Linux & monitoring fit',
    });

    // Re-evaluating the same company/role updates matchScore via MAX and increments timesSeen
    const upgraded = recordAlignedCompany(
      {
        company: 'TÜHAŞ',
        title: 'Cybersecurity Intern',
        source: 'linkedin',
        location: 'Ankara',
        url: high1.record.url,
        matchScore: 82,
        matchSummary: 'Updated higher fit',
        missingSkills: [],
      },
      db
    );
    expect(upgraded?.matchScore).toBe(82);
    expect(upgraded?.timesSeen).toBe(2);

    // Prune >3 day jobs and verify aligned_companies records remain intact
    db.prepare(`UPDATE jobs SET createdAt = datetime('now', '-4 days') WHERE id IN (?, ?)`).run(
      high1.record.id,
      otherCo.record.id
    );
    pruneExpiredJobs(3, db);

    const grouped = listAlignedCompaniesGrouped(db);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].company).toBe('TÜHAŞ');
    expect(grouped[0].highestScore).toBe(88);
    expect(grouped[0].roleCount).toBe(2);
    expect(grouped[1].company).toBe('Kartaca');
    expect(grouped[1].highestScore).toBe(72);

    // Deleting a single role entry works cleanly
    const entriesBeforeDelete = listAlignedCompanies(db);
    const kartacaEntry = entriesBeforeDelete.find((e) => e.company === 'Kartaca');
    expect(kartacaEntry).toBeDefined();
    deleteAlignedCompany(kartacaEntry!.id, db);
    expect(listAlignedCompaniesGrouped(db)).toHaveLength(1);
    expect(high2.record.id).toBeGreaterThan(0);
  });
});
