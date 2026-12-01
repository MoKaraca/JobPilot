import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectApplyStrategy, isAutoApplyReady } from '../src/automation/ats-detector.js';
import {
  findJobByCompanyAndTitle,
  getAutomationSettings,
  getProfile,
  initDatabase,
  recordScanRun,
  listScanRuns,
  upsertJob,
} from '../src/db/database.js';
import { arbeitnowScanner } from '../src/scanners/arbeitnow.js';
import { atsBoardsScanner } from '../src/scanners/ats-boards.js';
import {
  parseLinkedInDetailHtml,
  parseLinkedInGuestCards,
} from '../src/scanners/linkedin.js';
import { ScanContext } from '../src/scanners/types.js';
import {
  extractEmailFromText,
  isEuropeanOrRemoteLocation,
  isInternshipPosting,
  isSeniorExclusion,
  matchesAnyQuery,
} from '../src/scanners/utils.js';

describe('ATS Strategy Detector & Scanners', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('detects all ATS strategies and resolves Lever/Ashby direct apply URLs', () => {
    expect(
      detectApplyStrategy('https://boards.greenhouse.io/cloudflare/jobs/12345')
    ).toEqual({
      strategy: 'greenhouse',
      resolvedApplyUrl: 'https://boards.greenhouse.io/cloudflare/jobs/12345',
    });

    expect(
      detectApplyStrategy('https://stripe.com/jobs/listing/backend-intern/123?gh_jid=9988')
    ).toMatchObject({ strategy: 'greenhouse' });

    expect(detectApplyStrategy('https://jobs.lever.co/palantir/abc-123')).toEqual({
      strategy: 'lever',
      resolvedApplyUrl: 'https://jobs.lever.co/palantir/abc-123/apply',
    });

    expect(detectApplyStrategy('https://jobs.eu.lever.co/company/xyz/apply')).toEqual({
      strategy: 'lever',
      resolvedApplyUrl: 'https://jobs.eu.lever.co/company/xyz/apply',
    });

    expect(detectApplyStrategy('https://jobs.ashbyhq.com/n8n/1111-2222')).toEqual({
      strategy: 'ashby',
      resolvedApplyUrl: 'https://jobs.ashbyhq.com/n8n/1111-2222/application',
    });

    expect(
      detectApplyStrategy('https://jobs.smartrecruiters.com/BoschGroup/7440001')
    ).toMatchObject({ strategy: 'smartrecruiters' });

    expect(
      detectApplyStrategy('https://apply.workable.com/company/j/ABCD123/')
    ).toMatchObject({ strategy: 'workable' });

    expect(
      detectApplyStrategy(
        'https://www.linkedin.com/jobs/view/4123456789/',
        'https://jobs.ashbyhq.com/alan/abc-123'
      )
    ).toEqual({
      strategy: 'ashby',
      resolvedApplyUrl: 'https://jobs.ashbyhq.com/alan/abc-123/application',
    });

    expect(
      detectApplyStrategy(
        'https://www.arbeitnow.com/jobs/dev-intern-123',
        undefined,
        'careers@berlin-startup.de',
        'arbeitnow'
      )
    ).toEqual({
      strategy: 'email',
      resolvedApplyUrl: 'mailto:careers@berlin-startup.de',
    });

    expect(isAutoApplyReady('greenhouse')).toBe(true);
    expect(isAutoApplyReady('lever')).toBe(true);
    expect(isAutoApplyReady('ashby')).toBe(true);
    expect(isAutoApplyReady('linkedin_easy_apply')).toBe(true);
    expect(isAutoApplyReady('generic_form')).toBe(false);
  });

  it('classifies internships, excludes senior titles, extracts recruiting emails, and matches queries', () => {
    expect(isInternshipPosting('Software Engineering Intern (Summer)')).toBe(true);
    expect(isInternshipPosting('Werkstudent Backend Development (m/w/d)')).toBe(true);
    expect(isInternshipPosting('Uzun Dönem Yazılım Stajyeri')).toBe(true);
    expect(isInternshipPosting('Senior Backend Engineer')).toBe(false);

    expect(isSeniorExclusion('Senior Software Engineer')).toBe(true);
    expect(isSeniorExclusion('Lead Security Architect')).toBe(true);
    expect(isSeniorExclusion('Software Engineer Intern')).toBe(false);

    expect(
      matchesAnyQuery('Backend Engineering Intern - Node.js', ['Backend Developer'], true)
    ).toBe(true);
    expect(
      matchesAnyQuery('Account Executive DACH', ['Software Engineer'], true)
    ).toBe(false);

    expect(
      extractEmailFromText('Contact privacy@co.com or send CV to careers@techstartup.eu')
    ).toBe('careers@techstartup.eu');

    expect(isEuropeanOrRemoteLocation('Berlin, Germany', ['Germany'])).toBe(true);
    expect(isEuropeanOrRemoteLocation('San Francisco, California, United States', ['Germany'])).toBe(
      false
    );
  });

  it('parses LinkedIn guest search cards and external ATS apply URLs from detail HTML', () => {
    const searchHtml = `
      <ul>
        <li>
          <div class="base-card">
            <a class="base-card__full-link" href="https://www.linkedin.com/jobs/view/software-intern-at-acme-4099887766?trk=public"></a>
            <h3 class="base-search-card__title">Software Engineer Intern</h3>
            <h4 class="base-search-card__subtitle"><a>Acme Berlin</a></h4>
            <span class="job-search-card__location">Berlin, Germany</span>
            <time datetime="2026-11-20"></time>
          </div>
        </li>
      </ul>
    `;
    const cards = parseLinkedInGuestCards(searchHtml);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      id: '4099887766',
      title: 'Software Engineer Intern',
      company: 'Acme Berlin',
      location: 'Berlin, Germany',
    });

    const detailHtml = `
      <code id="applyUrl" style="display:none"><!--"https://www.linkedin.com/redir/redirect?url=https%3A%2F%2Fboards.greenhouse.io%2Facme%2Fjobs%2F555"--></code>
      <div class="show-more-less-html__markup">Build distributed Go & TypeScript systems as an Erasmus intern.</div>
    `;
    const detail = parseLinkedInDetailHtml(detailHtml);
    expect(detail.closed).toBe(false);
    expect(detail.externalApplyUrl).toBe('https://boards.greenhouse.io/acme/jobs/555');
    expect(detail.description).toContain('Erasmus intern');
  });

  it('filters EU ATS and Arbeitnow postings cleanly based on internationalInternshipsEnabled', async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (String(url).includes('boards-api.greenhouse.io/v1/boards/stripe/jobs')) {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 101,
                title: 'Software Engineering Intern (Dublin)',
                absolute_url: 'https://stripe.com/jobs/search?gh_jid=101',
                location: { name: 'Dublin, Ireland' },
                content: '<p>Join our engineering team in Dublin for a 4-month internship.</p>',
              },
              {
                id: 102,
                title: 'Senior Staff Security Architect',
                absolute_url: 'https://stripe.com/jobs/search?gh_jid=102',
                location: { name: 'Dublin, Ireland' },
                content: '<p>10+ years required.</p>',
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (String(url).includes('arbeitnow.com/api/job-board-api')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                slug: 'berlin-backend-intern-1',
                company_name: 'BerlinCloud',
                title: 'Backend Developer Intern (m/f/d)',
                description: '<p>Node.js internship in Berlin. Apply via jobs@berlincloud.de</p>',
                remote: false,
                url: 'https://www.arbeitnow.com/jobs/berlin-backend-intern-1',
                tags: ['Internship', 'Node.js'],
                location: 'Berlin, Germany',
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const domesticCtx: ScanContext = {
      queries: ['Software Engineer', 'Backend Developer'],
      locations: ['İstanbul'],
      internationalEnabled: false,
      searchScope: 'domestic',
      internshipOnly: true,
      targetCountries: ['Germany', 'Ireland'],
      atsCompanySlugs: ['greenhouse:stripe'],
      linkedinEasyApplyOnly: false,
    };

    expect(await arbeitnowScanner.scan(domesticCtx)).toHaveLength(0);
    expect(await atsBoardsScanner.scan(domesticCtx)).toHaveLength(0);

    const intlCtx: ScanContext = {
      ...domesticCtx,
      internationalEnabled: true,
      searchScope: 'international',
    };

    const ghJobs = await atsBoardsScanner.scan(intlCtx);
    expect(ghJobs).toHaveLength(1);
    expect(ghJobs[0]).toMatchObject({
      title: 'Software Engineering Intern (Dublin)',
      applyStrategy: 'greenhouse',
      isInternational: true,
      isInternship: true,
    });

    const arbJobs = await arbeitnowScanner.scan(intlCtx);
    expect(arbJobs).toHaveLength(1);
    expect(arbJobs[0]).toMatchObject({
      company: 'BerlinCloud',
      applyStrategy: 'email',
      applyEmail: 'jobs@berlincloud.de',
      isInternational: true,
      isInternship: true,
    });
  });

  it('persists profile mobility fields, cross-source dedup, and scan_runs in SQLite', () => {
    const db = initDatabase(':memory:');
    const profile = getProfile(db);
    expect(profile.erasmusEligible).toBe(false);
    expect(profile.nationality).toBe('');
    expect(profile.targetCountries.length).toBeGreaterThan(3);

    const settings = getAutomationSettings(db);
    expect(settings.aiProvider).toBe('mistral');
    expect(settings.internationalInternshipsEnabled).toBe(false);

    upsertJob(
      {
        source: 'greenhouse',
        externalId: 'gh-1',
        title: 'Backend Intern',
        company: 'CloudTech GmbH',
        location: 'Berlin',
        workMode: 'Hybrid',
        language: 'en',
        url: 'https://boards.greenhouse.io/cloudtech/jobs/1',
        description: 'Desc',
        matchScore: 84,
        matchSummary: 'Great fit',
        missingSkills: [],
        status: 'discovered',
        tailoredResumePath: '',
        tailoredCoverLetter: '',
        notes: '',
        applyStrategy: 'greenhouse',
        isInternational: true,
        isInternship: true,
      },
      db
    );

    const dup = findJobByCompanyAndTitle('CloudTech GmbH!', 'Backend Intern', db);
    expect(dup).not.toBeNull();
    expect(dup?.applyStrategy).toBe('greenhouse');

    recordScanRun(
      {
        startedAt: '2026-11-21T20:00:00Z',
        finishedAt: '2026-11-21T20:00:05Z',
        internationalMode: true,
        totalDiscovered: 12,
        newJobsAdded: 4,
        scoredCount: 4,
        sourceStats: [{ boardId: 'ats_boards', name: 'ATS', discovered: 12, added: 4, durationMs: 900 }],
        errors: [],
      },
      db
    );
    expect(listScanRuns(5, db)).toHaveLength(1);
  });
});
