import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import {
  cleanUnnaturalAiTics,
  generateAssistantDocument,
  getAssistantContextPreview,
  saveAndOptionallyAttachDocument,
} from '../src/brain/assistant.js';
import { syncObsidianBrain } from '../src/brain/obsidian-sync.js';
import {
  buildStructuredFactualContext,
  buildWritingStyleProfile,
  formatFactualKnowledgeBlock,
  formatStyleSystemBlock,
} from '../src/brain/style-profile.js';
import {
  addMemory,
  addVoiceSample,
  BUSINESS_ADMIN_EXCLUDED_KEYWORDS_PRESET,
  DEFAULT_BUSINESS_SEARCH_QUERIES,
  DEFAULT_ENABLED_BOARDS,
  deleteAssistantDocument,
  getAutomationSettings,
  getJob,
  getProfile,
  initDatabase,
  listAssistantDocuments,
  listMemories,
  updateAutomationSettings,
  updateProfile,
  upsertJob,
} from '../src/db/database.js';
import { applyDealbreakerGate } from '../src/brain/tailor.js';
import { atsBoardsScanner } from '../src/scanners/ats-boards.js';
import { extractDeterministicCareerPageJobs } from '../src/scanners/custom-url.js';
import { buildScanContext } from '../src/scanners/index.js';
import { kariyerScanner, parseKariyerHtml } from '../src/scanners/kariyer.js';
import { buildBilingualQueryPlan } from '../src/scanners/query-planner.js';
import { createScanDiagnostics, ScanContext } from '../src/scanners/types.js';
import {
  hasGenericInternshipTitleOnly,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  matchesAnyQuery,
} from '../src/scanners/utils.js';

describe('Generalization, Turkish Internship Discovery & Career-Writing Assistant', () => {
  const originalFetch = globalThis.fetch;
  const originalEnvBrainDir = process.env.OBSIDIAN_BRAIN_DIR;
  const originalConfigBrainDir = config.obsidianBrainDir;

  beforeEach(() => {
    delete process.env.OBSIDIAN_BRAIN_DIR;
    config.obsidianBrainDir = '';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalEnvBrainDir !== undefined) {
      process.env.OBSIDIAN_BRAIN_DIR = originalEnvBrainDir;
    } else {
      delete process.env.OBSIDIAN_BRAIN_DIR;
    }
    config.obsidianBrainDir = originalConfigBrainDir;
    vi.restoreAllMocks();
  });

  it('initializes a completely clean, user-neutral database and empty Brain when unconfigured', async () => {
    const db = initDatabase(':memory:');
    const profile = getProfile(db);
    const settings = getAutomationSettings(db);

    expect(profile.fullName).toBe('');
    expect(profile.university).toBe('');
    expect(profile.nationality).toBe('');
    expect(profile.erasmusEligible).toBe(false);
    expect(profile.linkedinUrl).toBe('');
    expect(profile.githubUrl).toBe('');
    expect(settings.excludedKeywords).toEqual(BUSINESS_ADMIN_EXCLUDED_KEYWORDS_PRESET);

    const status = await syncObsidianBrain({
      brainDir: '',
      database: db,
      force: true,
    });
    expect(status.available).toBe(false);
    expect(status.holdGuardrails).toEqual([]);
    expect(listMemories(db)).toEqual([]);
    db.close();
  });

  it('keeps fresh file-backed databases seeded with Business Admin exclusions without engineering-only blocklist', () => {
    const tmpDbPath = path.join(os.tmpdir(), `jobpilot-fresh-neutral-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
    try {
      const db = initDatabase(tmpDbPath);
      const settings = getAutomationSettings(db);
      expect(settings.excludedKeywords).toEqual(BUSINESS_ADMIN_EXCLUDED_KEYWORDS_PRESET);
      expect(settings.excludedKeywords).not.toContain('finans');
      expect(settings.excludedKeywords).not.toContain('pazarlama');
      db.close();
    } finally {
      for (const suffix of ['', '-wal', '-shm']) {
        fs.rmSync(`${tmpDbPath}${suffix}`, { force: true });
      }
    }
  });

  it('supports non-tech career paths and full-time international roles when internshipOnly is false', async () => {
    const plan = buildBilingualQueryPlan(
      ['Digital Marketing'],
      ['Marketing Specialist'],
      false
    );
    expect(plan.enQueries).toContain('Marketing Specialist');
    expect(plan.trQueries).toContain('Pazarlama Uzmanı');
    expect(isNoiseOrOffTargetPosting('Senior Marketing Specialist', '', [])).toBe(false);
    expect(matchesAnyQuery('Dijital Pazarlama Uzmanı', plan.allQueries, false)).toBe(true);

    // Full-time international ATS scan must NOT reject Senior roles when internshipOnly=false
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: 777,
              title: 'Senior Security Engineer',
              absolute_url: 'https://boards.greenhouse.io/acme/jobs/777',
              location: { name: 'Berlin, Germany' },
              content: '<p>5+ years cloud security experience in Berlin.</p>',
            },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const fullTimeIntlCtx: ScanContext = {
      queries: ['Security Engineer'],
      locations: [],
      internationalEnabled: true,
      searchScope: 'international',
      internshipOnly: false,
      targetCountries: ['Germany'],
      atsCompanySlugs: ['greenhouse:acme'],
      linkedinEasyApplyOnly: false,
    };

    const diag = createScanDiagnostics();
    const found = await atsBoardsScanner.scan(fullTimeIntlCtx, diag);
    expect(found).toHaveLength(1);
    expect(found[0].title).toBe('Senior Security Engineer');
    expect(found[0].isInternship).toBe(false);
    expect(diag.fetchedRaw).toBe(1);
    expect(diag.droppedNonIntern).toBe(0);
  });

  it('syncs recursive Brain v2 (core/, projects/, private/) dynamically and strips <!-- WORKSPACE --> logs', async () => {
    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-v2-generic-'));
    fs.mkdirSync(path.join(tmpVault, 'core'));
    fs.mkdirSync(path.join(tmpVault, 'projects'));
    fs.mkdirSync(path.join(tmpVault, 'private'));

    fs.writeFileSync(
      path.join(tmpVault, 'private', 'identity.md'),
      '---\nprivacy: strictly-private\n---\n# Private Identity\nConfidential family and address details.'
    );
    fs.writeFileSync(
      path.join(tmpVault, 'core', 'academics.md'),
      '---\ntype: core\nprivacy: internal\ntags: [academics]\n---\n# Academic Summary\n## 1. University Summary\n### Middle East Technical University\n- CGPA: 3.42 / 4.00\n- B.Sc. Industrial Engineering'
    );
    fs.writeFileSync(
      path.join(tmpVault, 'core', 'ai-rules.md'),
      '---\ntype: core\nprivacy: internal\ntags: [voice, ai-rules]\n---\n# Writing Rules\n- Communication Style: Keep sentences concise, warm, and direct without buzzwords.'
    );
    fs.writeFileSync(
      path.join(tmpVault, 'projects', 'supply-optimizer.md'),
      '---\ntype: project\nstatus: completed\npublishable: true\ntags: [python, optimization]\n---\n# Supply Chain Optimizer\n## AI Brief\nBuilt a linear-programming inventory optimizer in Python reducing stockouts by 18%.\n<!-- WORKSPACE -->\n## Workspace & Decision Log\nINTERNAL SCRATCH NOTES DO NOT LEAK'
    );
    fs.writeFileSync(
      path.join(tmpVault, 'projects', 'unbuilt-idea.md'),
      '---\ntype: project\nstatus: planned\npublishable: false\n---\n# Draft Demand Forecaster\n## AI Brief\nEarly design spec only; zero code written yet.'
    );

    const db = initDatabase(':memory:');
    const status = await syncObsidianBrain({
      brainDir: tmpVault,
      database: db,
      force: true,
      embedMemories: false,
    });

    expect(status.available).toBe(true);
    expect(status.blockedPrivateNotes).toContain('private/identity.md');
    expect(status.styleRules.length).toBeGreaterThan(0);
    expect(status.holdGuardrails.some((g) => g.includes('Draft Demand Forecaster'))).toBe(true);

    const memories = listMemories(db);
    expect(memories.some((m) => m.content.includes('Confidential family'))).toBe(false);
    expect(memories.some((m) => m.content.includes('INTERNAL SCRATCH NOTES'))).toBe(false);
    expect(
      memories.some(
        (m) => m.category === 'project' && m.title === 'Supply Chain Optimizer'
      )
    ).toBe(true);
    expect(getProfile(db).gpa).toContain('3.42');

    db.close();
    fs.rmSync(tmpVault, { recursive: true, force: true });
  });

  it('recognizes Turkish/ASCII internship variants, inspects generic Kariyer detail pages, and records funnel diagnostics', async () => {
    // Turkish & English internship terminology coverage
    expect(isInternshipPosting('Kısa Dönem Yazılım Stajyeri')).toBe(true);
    expect(isInternshipPosting('Kisa Donem Siber Guvenlik Stajyeri')).toBe(true);
    expect(isInternshipPosting('Dönem İçi Zorunlu Stajyer')).toBe(true);
    expect(isInternshipPosting('Aday Muhendis - Ag Sistemleri')).toBe(true);
    expect(isInternshipPosting('Yarı Zamanlı Öğrenci - Veri Analitiği')).toBe(true);
    expect(isInternshipPosting('Part-Time Working Student (Backend)')).toBe(true);
    expect(isInternshipPosting('Genç Yetenek Programı 2027')).toBe(true);
    expect(hasGenericInternshipTitleOnly('Uzun Dönem Stajyer')).toBe(true);
    expect(hasGenericInternshipTitleOnly('Siber Güvenlik Stajyeri')).toBe(false);

    // ASCII-folded Turkish query matching
    expect(
      matchesAnyQuery('Siber Guvenlik Aday Muhendis', ['Siber Güvenlik Stajyeri'], true)
    ).toBe(true);
    expect(
      matchesAnyQuery('Yazilim Gelistirme Stajyeri', ['Yazılım Stajyeri'], true)
    ).toBe(true);

    // Kariyer generic-title detail-page inspection + ScanDiagnostics
    globalThis.fetch = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('kariyer.net/is-ilanlari/stajyer') && !u.includes('cp=')) {
        return new Response(
          `
          <a href="https://www.kariyer.net/is-ilani/generic-uzun-donem-stajyer-9001">
            <div>Uzun Dönem Stajyer</div>
            <div>Teknoloji A.Ş.</div>
            <div>İstanbul(Asya)</div>
          </a>
          <a href="https://www.kariyer.net/is-ilani/generic-uzun-donem-stajyer-9002">
            <div>Uzun Dönem Stajyer</div>
            <div>Perakende A.Ş.</div>
            <div>İstanbul(Avr.)</div>
          </a>
          <a href="https://www.kariyer.net/is-ilani/kidemli-uzman-9003">
            <div>Kıdemli Ağ Uzmanı</div>
            <div>Telekom A.Ş.</div>
            <div>İstanbul(Avr.)</div>
          </a>
          `,
          { status: 200 }
        );
      }
      if (u.endsWith('9001')) {
        return new Response(
          `<script type="application/ld+json">${JSON.stringify({
            '@type': 'JobPosting',
            description:
              '<p>Üniversitelerin Bilgisayar Mühendisliği bölümünde okuyan, Linux ve Siber Güvenlik alanına ilgili uzun dönem stajyer arıyoruz.</p>',
          })}</script>`,
          { status: 200 }
        );
      }
      if (u.endsWith('9002')) {
        return new Response(
          `<script type="application/ld+json">${JSON.stringify({
            '@type': 'JobPosting',
            description: '<p>Mağaza görsel düzenleme ve tekstil operasyonu stajyeri.</p>',
          })}</script>`,
          { status: 200 }
        );
      }
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;

    const diag = createScanDiagnostics();
    const trCtx: ScanContext = {
      queries: ['Siber Güvenlik Stajyeri', 'Cybersecurity Intern'],
      trQueries: ['Siber Güvenlik Stajyeri'],
      enQueries: ['Cybersecurity Intern'],
      allowBrowser: false,
      locations: ['İstanbul'],
      internationalEnabled: false,
      searchScope: 'domestic',
      internshipOnly: true,
      targetCountries: [],
      atsCompanySlugs: [],
      linkedinEasyApplyOnly: false,
    };

    const discovered = await kariyerScanner.scan(trCtx, diag);
    expect(discovered).toHaveLength(1);
    expect(discovered[0].externalId).toBe('9001');
    expect(discovered[0].description).toContain('Siber Güvenlik');
    expect(diag.fetchedRaw).toBe(3);
    expect(diag.droppedNonIntern).toBe(1);
    expect(diag.droppedQuery).toBe(1);

    // University career-center / technopark deterministic HTML extraction
    const uniHtml = `
      <html><body>
        <a href="/duyuru/siber-guvenlik-uzun-donem-staj-ilani-42">Siber Güvenlik Uzun Dönem Staj İlanı</a>
        <a href="/hakkimizda">Hakkımızda</a>
      </body></html>
    `;
    const uniJobs = extractDeterministicCareerPageJobs(
      uniHtml,
      'https://kariyer.yildizteknopark.com.tr/ilanlar'
    );
    expect(uniJobs).toHaveLength(1);
    expect(uniJobs[0].url).toBe(
      'https://kariyer.yildizteknopark.com.tr/duyuru/siber-guvenlik-uzun-donem-staj-ilani-42'
    );
  });

  it('separates factual knowledge from writing style, generates all 6 document types, flags missing facts, and saves/attaches PDFs', async () => {
    const tmpDbPath = path.join(os.tmpdir(), `assistant-suite-${Date.now()}.db`);
    const db = initDatabase(tmpDbPath);

    updateAutomationSettings(
      {
        aiProvider: 'openai_compatible',
        customApiBaseUrl: 'https://api.example-llm.local/v1',
        customApiKey: 'sk-test-key',
        customFastModel: 'fast-v1',
        customSmartModel: 'smart-v1',
      },
      db
    );

    updateProfile(
      {
        fullName: 'Deniz Kaya',
        email: 'deniz@example.com',
        city: 'Ankara',
        country: 'Turkey',
        university: 'Middle East Technical University',
        studyLevel: "Bachelor's 3rd Year",
        targetRoles: ['Cybersecurity Intern'],
        toneRules: 'Direct, concise, natural first-person tone.',
      },
      db
    );

    addMemory(
      {
        category: 'project',
        title: 'Packet Capture Analyzer',
        content: 'Wrote a Rust and Linux eBPF packet telemetry daemon.',
        tags: ['rust', 'linux', 'networking'],
        embedding: null,
        source: 'obsidian_brain',
      },
      db
    );

    addVoiceSample(
      'English Application Note',
      'Hi team,\nI am a 3rd-year student working on Linux packet tooling. Your detection engineering stack caught my eye because I enjoy low-level debugging.',
      db
    );
    addVoiceSample(
      'Turkish Staj Başvurusu',
      'Merhaba,\nODTÜ 3. sınıf öğrencisiyim. Linux ağ izleme araçları üzerine çalışıyorum ve zorunlu yaz stajımı ekibinizde yapmak istiyorum.',
      db
    );

    // 1. Verify strict separation between Factual Knowledge Block and Style Block
    const style = buildWritingStyleProfile({
      toneRules: getProfile(db).toneRules,
      voiceSamples: [
        {
          id: 1,
          context: 'EN',
          sampleText: 'I build Linux tools and prefer short sentences.',
          createdAt: '',
        },
        {
          id: 2,
          context: 'TR',
          sampleText: 'Merhaba, Linux sistemleri üzerine çalışıyorum ve staj arıyorum.',
          createdAt: '',
        },
      ],
    });
    expect(style.englishSamples).toHaveLength(1);
    expect(style.turkishSamples).toHaveLength(1);

    const styleBlock = formatStyleSystemBlock(style, 'tr');
    const facts = buildStructuredFactualContext(getProfile(db), listMemories(db), [
      'Unfinished Cloud Scanner [planned] (DO NOT claim as completed)',
    ]);
    const factBlock = formatFactualKnowledgeBlock(getProfile(db), facts);

    expect(styleBlock).toContain('WRITING-STYLE PROFILE');
    expect(styleBlock).toContain('ANTI-AI-SLOP RULES');
    expect(styleBlock).not.toContain('Packet Capture Analyzer');
    expect(factBlock).toContain('Packet Capture Analyzer');
    expect(factBlock).toContain('Unfinished Cloud Scanner');
    expect(factBlock).not.toContain('ANTI-AI-SLOP RULES');

    // 2. Insert a pipeline job with a missing skill to verify missing-fact honesty
    const job = upsertJob(
      {
        source: 'ashby',
        externalId: 'alan-sec-1',
        title: 'Security Engineering Intern',
        company: 'Alan',
        location: 'Paris, France',
        workMode: 'Hybrid',
        language: 'en',
        url: 'https://jobs.ashbyhq.com/alan/123',
        description: 'Work on detection engineering, Linux infrastructure, and Terraform.',
        matchScore: 86,
        matchSummary: 'Strong Linux & packet telemetry fit.',
        missingSkills: ['Terraform'],
        status: 'discovered',
        tailoredResumePath: '',
        tailoredCoverLetter: '',
        notes: '',
        isInternational: true,
        isInternship: true,
      },
      db
    ).record;

    const preview = await getAssistantContextPreview({ jobId: job.id, database: db });
    expect(preview.matchedMemories.some((m) => m.title === 'Packet Capture Analyzer')).toBe(true);
    expect(preview.missingSignals.some((s) => s.includes('Terraform'))).toBe(true);

    // 3. Generate across all 6 capabilities with mocked OpenAI-compatible endpoint
    globalThis.fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const reqBody = JSON.parse(String(init?.body || '{}'));
      const userPrompt = String(reqBody.messages?.[1]?.content || '');
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  draft: `Tailored output for (${userPrompt.slice(0, 38)}) — grounded in Packet Capture Analyzer.`,
                  usedFacts: ['Packet Capture Analyzer', 'Middle East Technical University'],
                  missingFacts: ['No prior healthcare compliance experience in Brain'],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 60 },
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const sixTypes = [
      'internship_motivation',
      'cover_letter',
      'application_email',
      'company_intro',
      'question_answer',
      'cv_summary',
    ] as const;

    for (const dt of sixTypes) {
      const generated = await generateAssistantDocument({
        docType: dt,
        jobId: job.id,
        applicationQuestions:
          dt === 'question_answer' ? 'Why would you excel in this role at Alan?' : undefined,
        database: db,
      });
      expect(generated.docType).toBe(dt);
      expect(generated.content).toContain('Packet Capture Analyzer');
      // Em-dash AI tic should be cleaned
      expect(generated.content.includes('—')).toBe(false);
      // Both LLM missingFacts and job.missingSkills are reported honestly
      expect(generated.missingFacts.some((m) => m.includes('Terraform'))).toBe(true);
    }

    expect(cleanUnnaturalAiTics('I built tools — fast and reliable')).toBe(
      'I built tools, fast and reliable'
    );

    // 4. Save document and attach PDF to job
    const savedRes = await saveAndOptionallyAttachDocument(
      {
        jobId: job.id,
        docType: 'internship_motivation',
        title: 'Internship Motivation — Alan',
        company: 'Alan',
        roleTitle: 'Security Engineering Intern',
        language: 'en',
        content: 'Hi Alan security team,\n\nI built an eBPF packet telemetry daemon in Rust.',
        attachToJob: true,
      },
      db
    );

    expect(savedRes.document.id).toBeGreaterThan(0);
    expect(savedRes.attachedPdfFileName).toContain('cover-letter.pdf');
    expect(getJob(job.id, db)?.tailoredCoverLetter).toContain('eBPF packet telemetry');
    expect(listAssistantDocuments(job.id, db)).toHaveLength(1);

    deleteAssistantDocument(savedRes.document.id, db);
    expect(listAssistantDocuments(job.id, db)).toHaveLength(0);

    db.close();
    fs.rmSync(tmpDbPath, { force: true });
  });

  it('pre-configures Business Administration defaults and bilingual query expansions cleanly', () => {
    const tmpDbPath = path.join(os.tmpdir(), `jobpilot-biz-defaults-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
    try {
      const db = initDatabase(tmpDbPath);
      const settings = getAutomationSettings(db);
      expect(settings.searchQueries).toEqual(DEFAULT_BUSINESS_SEARCH_QUERIES);
      expect(settings.enabledBoards).toEqual(DEFAULT_ENABLED_BOARDS);
      expect(settings.enabledBoards).not.toContain('vizyoner_genc');
      expect(settings.excludedKeywords).toEqual(BUSINESS_ADMIN_EXCLUDED_KEYWORDS_PRESET);
      db.close();
    } finally {
      for (const suffix of ['', '-wal', '-shm']) {
        fs.rmSync(`${tmpDbPath}${suffix}`, { force: true });
      }
    }

    const hrPlan = buildBilingualQueryPlan(['Human Resources'], ['HR Intern'], true);
    expect(hrPlan.enQueries).toContain('HR Intern');
    expect(hrPlan.enQueries).toContain('People & Culture Intern');
    expect(hrPlan.trQueries).toContain('İnsan Kaynakları Stajyeri');

    const opsPlan = buildBilingualQueryPlan(['Supply Chain & Operations'], [], true);
    expect(opsPlan.enQueries).toContain('Operations Intern');
    expect(opsPlan.enQueries).toContain('Supply Chain Intern');
    expect(opsPlan.trQueries).toContain('Operasyon Stajyeri');
    expect(opsPlan.trQueries).toContain('Tedarik Zinciri Stajyeri');

    const consultingPlan = buildBilingualQueryPlan(['Management Consulting & Strategy'], [], true);
    expect(consultingPlan.enQueries).toContain('Business Analyst Intern');
    expect(consultingPlan.enQueries).toContain('Strategy Intern');
    expect(consultingPlan.trQueries).toContain('İş Analisti Stajyeri');

    const bizDevPlan = buildBilingualQueryPlan(['Business Development'], [], true);
    expect(bizDevPlan.enQueries).toContain('Business Development Intern');
    expect(bizDevPlan.trQueries).toContain('İş Geliştirme Stajyeri');

    const auditPlan = buildBilingualQueryPlan(['Accounting & Audit'], [], true);
    expect(auditPlan.enQueries).toContain('Accounting Intern');
    expect(auditPlan.enQueries).toContain('Audit Intern');
    expect(auditPlan.trQueries).toContain('Muhasebe Stajyeri');
    expect(auditPlan.trQueries).toContain('Denetim Stajyeri');

    const mtPlan = buildBilingualQueryPlan(['Business Administration'], ['Management Trainee'], true);
    expect(mtPlan.enQueries).toContain('Management Trainee');
    expect(mtPlan.enQueries).toContain('Business Administration Intern');
    expect(mtPlan.trQueries).toContain('İşletme Stajyeri');
    expect(mtPlan.trQueries).toContain('Yönetici Adayı');

    const fallbackPlan = buildBilingualQueryPlan([], [], false);
    expect(fallbackPlan.enQueries).toContain('Business Specialist');
  });

  it('prevents Social Media cyber false positives, auto-skips <30% jobs, respects international scope, excludes ATS noise, and parses Kariyer cards without shifting', async () => {
    // 1. Query planner word boundaries ("Social Media" must NOT match "soc")
    const smPlan = buildBilingualQueryPlan(['Social Media Manager'], ['Brand Marketing'], false);
    const joinedSm = smPlan.allQueries.join(' | ');
    expect(joinedSm).not.toMatch(/\b(cyber|security|soc|siber|bilgi güvenliği|bilgi işlem)\b/i);

    // 2. Low-alignment (< 30%) auto-skip gate
    const baseJob = {
      id: 1,
      source: 'linkedin',
      externalId: 'low-1',
      title: 'Senior Software Engineer',
      company: 'Acme',
      location: 'Istanbul',
      workMode: 'Hybrid',
      language: 'en' as const,
      url: 'https://example.com/1',
      applyUrl: '',
      applyStrategy: 'generic',
      applyEmail: '',
      description: '',
      matchScore: 0,
      matchSummary: '',
      missingSkills: [],
      status: 'discovered' as const,
      tailoredResumePath: '',
      tailoredCoverLetter: '',
      notes: '',
      isInternational: false,
      isInternship: false,
      starred: false,
      erasmusFit: '' as const,
      erasmusNote: '',
      createdAt: '',
      updatedAt: '',
    };
    const lowEval = {
      matchScore: 18,
      matchSummary: 'Unrelated engineering role.',
      missingSkills: ['TypeScript'],
      dealbreakerTriggered: false,
      language: 'en' as const,
      erasmusFit: '' as const,
      erasmusNote: '',
    };
    expect(applyDealbreakerGate(baseJob, lowEval).statusPatch).toBe('skipped');
    expect(applyDealbreakerGate({ ...baseJob, starred: true }, lowEval).statusPatch).toBeUndefined();
    expect(applyDealbreakerGate(baseJob, { ...lowEval, matchScore: 35 }).statusPatch).toBeUndefined();

    // 3. ATS board filtering respects excludedKeywords before saving
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: 101,
              title: 'Senior Software Engineer',
              absolute_url: 'https://boards.greenhouse.io/acme/jobs/101',
              location: { name: 'Istanbul, Türkiye' },
              content: '<p>Build backend systems.</p>',
            },
            {
              id: 102,
              title: 'IT Manager',
              absolute_url: 'https://boards.greenhouse.io/acme/jobs/102',
              location: { name: 'Istanbul, Türkiye' },
              content: '<p>Manage IT infra.</p>',
            },
            {
              id: 103,
              title: 'Marketing Manager',
              absolute_url: 'https://boards.greenhouse.io/acme/jobs/103',
              location: { name: 'Istanbul, Türkiye' },
              content: '<p>Lead brand and marketing campaigns.</p>',
            },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const atsCtx: ScanContext = {
      queries: ['Marketing', 'Manager'],
      enQueries: ['Marketing', 'Manager'],
      trQueries: ['Pazarlama'],
      excludedKeywords: ['software engineer', 'it manager'],
      allowBrowser: false,
      locations: [],
      internationalEnabled: false,
      searchScope: 'domestic',
      internshipOnly: false,
      targetCountries: ['Germany'],
      atsCompanySlugs: ['greenhouse:acme'],
    };
    const atsJobs = await atsBoardsScanner.scan(atsCtx, createScanDiagnostics());
    expect(atsJobs.map((j) => j.title)).toEqual(['Marketing Manager']);

    // 4. International scanning stays enabled for searchScope !== 'domestic' when internshipOnly=false
    const scopeDb = initDatabase(':memory:');
    updateAutomationSettings(
      {
        internshipOnly: false,
        internationalInternshipsEnabled: false,
        searchScope: 'both',
      },
      scopeDb
    );
    const builtCtx = buildScanContext({ allowBrowser: false, database: scopeDb });
    expect(builtCtx.internationalEnabled).toBe(true);
    expect(builtCtx.searchScope).toBe('both');
    scopeDb.close();

    // 5. Kariyer.net card parser resists leading logo initial ("T") and targets explicit selectors
    const kariyerFixture = `
      <a href="/is-ilani/kurumsal-iletisim-uzman-yardimcisi-4613519">
        <div class="ad-card-logo"><span>T</span></div>
        <h3 class="k-ad-card-title">Kurumsal İletişim Uzman Yardımcısı</h3>
        <div class="subtitle">TÜRKİYE LİMAN İŞLETMECİLERİ DERNEĞİ İKTİSADİ İŞLETMESİ</div>
        <span class="location">İstanbul (Avr.)</span>
      </a>
      <a href="/is-ilani/marka-yoneticisi-4613520">
        <span>M</span>
        <span>Marka Yöneticisi</span>
        <span>Örnek Holding A.Ş.</span>
        <span>Ankara</span>
      </a>
    `;
    const parsedKariyer = parseKariyerHtml(kariyerFixture);
    expect(parsedKariyer).toHaveLength(2);
    expect(parsedKariyer[0]).toMatchObject({
      id: '4613519',
      title: 'Kurumsal İletişim Uzman Yardımcısı',
      company: 'TÜRKİYE LİMAN İŞLETMECİLERİ DERNEĞİ İKTİSADİ İŞLETMESİ',
      location: 'İstanbul (Avr.)',
    });
    expect(parsedKariyer[1]).toMatchObject({
      id: '4613520',
      title: 'Marka Yöneticisi',
      company: 'Örnek Holding A.Ş.',
      location: 'Ankara',
    });
  });
});
