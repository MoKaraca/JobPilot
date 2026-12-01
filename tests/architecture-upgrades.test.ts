import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiAuthOrConfigError } from '../src/brain/ai.js';
import {
  isStrictlyPrivateNote,
  syncObsidianBrain,
} from '../src/brain/obsidian-sync.js';
import { writeCoverLetterPdf } from '../src/brain/pdf-writer.js';
import { buildEmployerOutputSystemPrompt } from '../src/brain/persona.js';
import { evaluateJobsBatch } from '../src/brain/tailor.js';
import { config } from '../src/config.js';
import {
  addMemory,
  ENGINEERING_EXCLUDED_KEYWORDS_PRESET,
  findJobByCompanyAndTitle,
  getDb,
  getProfile,
  initDatabase,
  listJobs,
  listJobsByAge,
  listMemories,
  listNotifications,
  pruneExpiredJobs,
  resolveCvFileForJob,
  saveCvSlotFile,
  updateAutomationSettings,
  upsertJob,
} from '../src/db/database.js';
import { scorePendingJobs } from '../src/scanners/index.js';
import { parseKariyerHtml } from '../src/scanners/kariyer.js';
import { buildBilingualQueryPlan } from '../src/scanners/query-planner.js';
import {
  canonicalExternalId,
  isEuropeanOrRemoteLocation,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  isSeniorExclusion,
  isTurkeyLocation,
  matchesAnyQuery,
} from '../src/scanners/utils.js';
import {
  parseSavunmaKariyerApiPayload,
  parseVizyonerGencHtml,
} from '../src/scanners/vizyoner-genc.js';

describe('Architecture v2.5 Upgrades — SHA-256 IDs, Bilingual Planner, Brain Privacy, Static CVs', () => {
  it('computes collision-free SHA-256 canonical externalIds and strips tracking params', () => {
    const youthall1 = canonicalExternalId('https://www.youthall.com/tr/jobs/cybersecurity-intern-101?utm_source=ig');
    const youthall2 = canonicalExternalId('https://www.youthall.com/tr/jobs/network-intern-202');
    const youthall1Same = canonicalExternalId('https://www.youthall.com/tr/jobs/cybersecurity-intern-101/');

    expect(youthall1).not.toBe(youthall2);
    expect(youthall1).toBe(youthall1Same);
    expect(youthall1).toHaveLength(24);
  });

  it('builds clean bilingual TR/EN query plans without leaking Turkish terms into EU queries', () => {
    const plan = buildBilingualQueryPlan(
      ['Siber Güvenlik Stajyeri', 'Zorunlu Staj Bilgisayar Mühendisliği'],
      [
        'Cybersecurity Intern (Zorunlu Staj)',
        'SOC Analyst Intern',
        'Network Engineering Intern',
        'DevOps / Cloud Intern',
      ],
      true
    );

    // Parenthetical "(Zorunlu Staj)" must be stripped and EU queries must be purely English
    expect(plan.enQueries.some((q) => q.includes('Zorunlu'))).toBe(false);
    expect(plan.enQueries.some((q) => q.includes('Siber'))).toBe(false);
    expect(plan.enQueries).toEqual(
      expect.arrayContaining([
        'Cybersecurity Intern',
        'SOC Analyst Intern',
        'Network Engineering Intern',
        'DevOps Intern',
        'Cloud Intern',
      ])
    );
    expect(plan.trQueries).toEqual(
      expect.arrayContaining(['Siber Güvenlik Stajyeri', 'Ağ ve Sistem Stajyeri', 'DevOps Stajyeri'])
    );

    // Bilingual synonym matching works across TR <-> EN
    expect(matchesAnyQuery('Bilgi Güvenliği Stajyeri', ['Cybersecurity Intern'], true)).toBe(true);
    expect(matchesAnyQuery('Ağ ve Sistem Yöneticisi Stajyeri', ['Network Engineering Intern'], true)).toBe(true);
    expect(matchesAnyQuery('Bulut Altyapı Stajyeri', ['Cloud Intern'], true)).toBe(true);
  });

  it('blocks universal guard spam unconditionally and applies configurable excludedKeywords', () => {
    expect(isNoiseOrOffTargetPosting('Özel Güvenlik Görevlisi (Silahlı)')).toBe(true);
    expect(isNoiseOrOffTargetPosting('Güvenlik Personeli', '5188 sayılı kanun kapsamında ÖGG kimlik kartı')).toBe(true);
    expect(
      isNoiseOrOffTargetPosting('Talent Acquisition Intern', '', ENGINEERING_EXCLUDED_KEYWORDS_PRESET)
    ).toBe(true);
    expect(
      isNoiseOrOffTargetPosting('Uzun Dönem İnsan Kaynakları Stajyeri', '', ENGINEERING_EXCLUDED_KEYWORDS_PRESET)
    ).toBe(true);

    // Non-tech career paths work cleanly when excludedKeywords is empty
    expect(isNoiseOrOffTargetPosting('Talent Acquisition Intern', '', [])).toBe(false);
    expect(isNoiseOrOffTargetPosting('Marketing Intern', '', [])).toBe(false);
    expect(isNoiseOrOffTargetPosting('Siber Güvenlik Stajyeri', '', ENGINEERING_EXCLUDED_KEYWORDS_PRESET)).toBe(false);
    expect(isNoiseOrOffTargetPosting('Security Operations (SOC) Intern', '', ENGINEERING_EXCLUDED_KEYWORDS_PRESET)).toBe(false);
  });

  it('parses Vizyoner Genç defense internship cards cleanly', () => {
    const html = `
      <div>
        <a href="/ilan/siber-guvenlik-aday-muhendis-1001">
          <h3>Siber Güvenlik Aday Mühendis</h3>
          <span>ASELSAN</span>
          <span>Ankara</span>
        </a>
        <a href="/ilan/ag-ve-sistem-stajyeri-1002">
          <h3>Ağ ve Sistem Stajyeri</h3>
          <span>HAVELSAN</span>
          <span>İstanbul</span>
        </a>
      </div>
    `;
    const cards = parseVizyonerGencHtml(html);
    expect(cards).toHaveLength(2);
    expect(cards[0].company).toBe('ASELSAN');
    expect(cards[1].company).toBe('HAVELSAN');
    expect(cards[0].id).not.toBe(cards[1].id);
  });

  it('hard-blocks privacy: strictly-private Brain notes, enforces Hold-Vault exclusions, and syncs generic vault notes', async () => {
    const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-test-'));
    fs.writeFileSync(
      path.join(tmpBrain, '01-Identity-Timeline-and-Private-Context.md'),
      '---\nprivacy: strictly-private\n---\n# Secret Private Note\nSensitive private info.'
    );
    fs.writeFileSync(
      path.join(tmpBrain, '09-Job-Twin-Active-Pipeline-Log.md'),
      '---\nprivacy: strictly-private\n---\n# Pipeline Log'
    );
    fs.writeFileSync(
      path.join(tmpBrain, '07-Projects-Hold-Vault-In-Progress.md'),
      '---\nprivacy: internal\n---\n# Hold Vault\n## 1. Prototype Analytics Engine\n- **Stage:** Scrapped for fresh rebuild.\n## 2. Draft Storage Provisioner\n- **Stage:** Design spec only.'
    );
    fs.writeFileSync(
      path.join(tmpBrain, '06-Shipped-Project.md'),
      '---\nprivacy: internal\ntype: project\npublishable: true\ntags: [linux, telemetry]\n---\n# Distributed Telemetry Collector\nBuilt a C++ and Python telemetry pipeline for autonomous sensors.'
    );

    expect(isStrictlyPrivateNote('01-Identity-Timeline-and-Private-Context.md')).toBe(true);
    expect(
      isStrictlyPrivateNote('custom-note.md', '---\nprivacy: strictly-private\n---\nBody')
    ).toBe(true);
    expect(isStrictlyPrivateNote('06-Projects-Active-and-Shipped.md', '---\nprivacy: internal\n---\nBody')).toBe(
      false
    );

    const db = initDatabase(':memory:');
    // Stale obsidian_brain memory not present in vault must be pruned on sync
    addMemory(
      {
        category: 'project',
        title: 'Removed Legacy Note',
        content: 'Old removed note from previous vault sync.',
        tags: [],
        embedding: null,
        source: 'obsidian_brain',
      },
      db
    );

    const status = await syncObsidianBrain({
      brainDir: tmpBrain,
      database: db,
      force: true,
      embedMemories: false,
    });

    expect(status.blockedPrivateNotes).toEqual([
      '01-Identity-Timeline-and-Private-Context.md',
      '09-Job-Twin-Active-Pipeline-Log.md',
    ]);
    expect(status.syncedNotes).toEqual([
      '06-Shipped-Project.md',
      '07-Projects-Hold-Vault-In-Progress.md',
    ]);

    const mems = listMemories(db);
    expect(mems.some((m) => m.title === 'Removed Legacy Note')).toBe(false);
    expect(mems.some((m) => m.title.includes('Distributed Telemetry Collector'))).toBe(true);

    const profile = getProfile(db);
    const sysPrompt = buildEmployerOutputSystemPrompt({
      profile,
      memories: mems,
      voiceSamples: [],
      targetLanguage: 'tr',
    });
    expect(sysPrompt).toContain('STRICT HOLD-VAULT EXCLUSIONS');
    expect(sysPrompt).toContain('Prototype Analytics Engine');

    fs.rmSync(tmpBrain, { recursive: true, force: true });
  });

  it('resolves language-matched static CV slots, skips placeholder employer collisions, keeps starred/high-match jobs, and writes zero-Chromium PDFs', async () => {
    const db = initDatabase(':memory:');

    // Placeholder employers must not block distinct postings with identical titles
    upsertJob(
      {
        source: 'youthall',
        externalId: 'yh-1',
        title: 'Siber Güvenlik Stajyeri',
        company: 'Youthall Employer',
        location: 'İstanbul',
        workMode: 'Hybrid',
        language: 'tr',
        url: 'https://www.youthall.com/tr/jobs/1',
        description: 'Desc 1',
        matchScore: 80,
        matchSummary: 'Great fit',
        missingSkills: [],
        status: 'discovered',
        tailoredResumePath: '',
        tailoredCoverLetter: '',
        notes: '',
        starred: true,
      },
      db
    );
    expect(findJobByCompanyAndTitle('Youthall Employer', 'Siber Güvenlik Stajyeri', db)).toBeNull();

    // Starred job and 70%+ job survive 7-day base prune when highMatchRetentionDays=30
    db.prepare(`UPDATE jobs SET createdAt = datetime('now', '-12 days')`).run();
    expect(pruneExpiredJobs(7, db, { highMatchRetentionDays: 30 })).toBe(0);

    // Static EN & TR CV slot resolution
    const enStored = `test-en-${Date.now()}.pdf`;
    const trStored = `test-tr-${Date.now()}.pdf`;
    const enFull = path.join(config.cvsDir, enStored);
    const trFull = path.join(config.cvsDir, trStored);
    fs.writeFileSync(enFull, '%PDF-1.4 dummy en');
    fs.writeFileSync(trFull, '%PDF-1.4 dummy tr');

    saveCvSlotFile(
      {
        slot: 'en',
        label: 'English CV',
        fileName: 'Muhammed_CV_EN.pdf',
        storedName: enStored,
        fileSize: 18,
        isDefault: true,
      },
      db
    );
    const trRec = saveCvSlotFile(
      {
        slot: 'tr',
        label: 'Turkish CV',
        fileName: 'Muhammed_CV_TR.pdf',
        storedName: trStored,
        fileSize: 18,
      },
      db
    );

    expect(resolveCvFileForJob('en', null, db)?.fileName).toBe('Muhammed_CV_EN.pdf');
    expect(resolveCvFileForJob('tr', null, db)?.fileName).toBe('Muhammed_CV_TR.pdf');
    expect(resolveCvFileForJob('en', trRec.id, db)?.fileName).toBe('Muhammed_CV_TR.pdf');

    // Zero-Chromium Turkish cover letter PDF generation
    const outPdf = path.join(os.tmpdir(), `cover-test-${Date.now()}.pdf`);
    await writeCoverLetterPdf({
      profile: getProfile(db),
      job: { title: 'Siber Güvenlik Stajyeri', company: 'ASELSAN' },
      coverLetter:
        'Yıldız Teknik Üniversitesi Bilgisayar Mühendisliği öğrencisi olarak zorunlu staj başvurumu iletiyorum.\n\nROS 2 ve C++ tabanlı uçuş kontrol yazılımları geliştirdim.',
      outputPath: outPdf,
    });
    expect(fs.existsSync(outPdf)).toBe(true);
    expect(fs.statSync(outPdf).size).toBeGreaterThan(400);

    fs.unlinkSync(enFull);
    fs.unlinkSync(trFull);
    fs.unlinkSync(outPdf);
  });

  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('fails fast on Mistral HTTP 401 without single-job retry storm and surfaces error alert in scorePendingJobs', async () => {
    // Initialize singleton DB to a temporary file so scorePendingJobs/listNotifications read it cleanly
    const tmpDbPath = path.join(os.tmpdir(), `fail-fast-401-${Date.now()}.db`);
    const db = initDatabase(tmpDbPath);
    updateAutomationSettings({ aiProvider: 'mistral', mistralApiKey: 'mst-invalid-test-key' }, db);

    const job1 = upsertJob(
      {
        source: 'greenhouse',
        externalId: 'gh-401-1',
        title: 'Security Intern',
        company: 'Cloudflare',
        location: 'Remote EU',
        workMode: 'Remote',
        language: 'en',
        url: 'https://boards.greenhouse.io/cloudflare/jobs/4011',
        description: 'Security internship',
        matchScore: 0,
        matchSummary: '',
        missingSkills: [],
        status: 'discovered',
        tailoredResumePath: '',
        tailoredCoverLetter: '',
        notes: '',
        isInternship: true,
      },
      db
    ).record;

    const job2 = upsertJob(
      {
        source: 'greenhouse',
        externalId: 'gh-401-2',
        title: 'Network Intern',
        company: 'Cloudflare',
        location: 'Remote EU',
        workMode: 'Remote',
        language: 'en',
        url: 'https://boards.greenhouse.io/cloudflare/jobs/4012',
        description: 'Network internship',
        matchScore: 0,
        matchSummary: '',
        missingSkills: [],
        status: 'discovered',
        tailoredResumePath: '',
        tailoredCoverLetter: '',
        notes: '',
        isInternship: true,
      },
      db
    ).record;

    let fetchCalls = 0;
    globalThis.fetch = vi.fn(async () => {
      fetchCalls++;
      return new Response(JSON.stringify({ detail: 'Invalid API Key' }), { status: 401 });
    }) as unknown as typeof fetch;

    await expect(evaluateJobsBatch([job1, job2])).rejects.toBeInstanceOf(AiAuthOrConfigError);
    // 1 embeddings lookup (which catches non-quota errors and returns null) + 1 chat completion 401 = 2 calls max, NO per-job retry loop
    expect(fetchCalls).toBeLessThanOrEqual(2);

    const beforeCalls = fetchCalls;
    const scoreRes = await scorePendingJobs(50);
    expect(scoreRes.scoredCount).toBe(0);
    expect(scoreRes.pendingBefore).toBe(2);
    expect(scoreRes.remainingPending).toBe(2);
    expect(scoreRes.error).toContain('401');
    expect(fetchCalls - beforeCalls).toBeLessThanOrEqual(2);

    const notifs = listNotifications(getDb());
    expect(notifs.some((n) => n.type === 'error' && n.title.includes('Check Mistral API Key'))).toBe(true);

    try {
      db.close();
    } catch {
      // Ignore close error
    }
    fs.rmSync(tmpDbPath, { force: true });
  });

  it('strictly rejects Uzman/experienced roles under internshipOnly while preserving both modes in DB queries', () => {
    // Experienced Turkish & English roles must be excluded from internships
    expect(isSeniorExclusion('Yazılım Geliştirme Uzmanı - DevOps & CI/CD')).toBe(true);
    expect(isSeniorExclusion('Kurumsal Network Uzmanı')).toBe(true);
    expect(isSeniorExclusion('Bilgi Sistemleri Uzman Yardımcısı')).toBe(true);
    expect(isSeniorExclusion('Sistem ve Ağ Sorumlusu')).toBe(true);
    expect(isSeniorExclusion('Kıdemli Siber Güvenlik Mühendisi')).toBe(true);
    expect(isSeniorExclusion('Middle DevOps Engineer')).toBe(true);

    expect(isInternshipPosting('Yazılım Geliştirme Uzmanı - DevOps & CI/CD', 'Zorunlu stajyerlere mentorluk')).toBe(false);
    expect(isInternshipPosting('Kurumsal Network Uzmanı', '3+ yıl deneyim')).toBe(false);
    expect(isInternshipPosting('SOC L1 Analyst', 'Full-time SOC analyst with 2+ years experience')).toBe(false);
    expect(isInternshipPosting('Middle DevOps Engineer', 'AWS Kubernetes CI/CD')).toBe(false);

    // Legitimate TR & EU internships / student roles must be accepted
    expect(isInternshipPosting('Siber Güvenlik Stajyeri')).toBe(true);
    expect(isInternshipPosting('Aday Mühendis - Savunma Sistemleri')).toBe(true);
    expect(isInternshipPosting('Afstudeerstage SOC')).toBe(true);
    expect(isInternshipPosting('IT Systems & DevOps - Prácticas remuneradas')).toBe(true);
    expect(isInternshipPosting('#BECA AHE - Cybersecurity')).toBe(true);
    expect(isInternshipPosting('Student - Software Engineer')).toBe(true);
    expect(isSeniorExclusion('Siber Güvenlik Stajyeri')).toBe(false);
    expect(isSeniorExclusion('Student - Software Engineer')).toBe(false);

    // DB queries: internshipOnly=true hides non-internships; internshipOnly=false shows both
    const db = initDatabase(':memory:');
    upsertJob(
      {
        source: 'linkedin',
        externalId: 'intern-1',
        title: 'Cybersecurity Intern',
        company: 'Acme',
        location: 'İstanbul',
        workMode: 'Hybrid',
        language: 'en',
        url: 'https://linkedin.com/jobs/view/1',
        description: 'Summer internship',
        matchScore: 80,
        matchSummary: 'Great fit',
        missingSkills: [],
        status: 'discovered',
        tailoredResumePath: '',
        tailoredCoverLetter: '',
        notes: '',
        isInternship: true,
      },
      db
    );
    upsertJob(
      {
        source: 'linkedin',
        externalId: 'uzman-1',
        title: 'Kurumsal Network Uzmanı',
        company: 'Corp',
        location: 'İstanbul',
        workMode: 'On-site',
        language: 'tr',
        url: 'https://linkedin.com/jobs/view/2',
        description: '3+ yıl deneyim',
        matchScore: 85,
        matchSummary: 'Full-time specialist',
        missingSkills: [],
        status: 'discovered',
        tailoredResumePath: '',
        tailoredCoverLetter: '',
        notes: '',
        isInternship: false,
      },
      db
    );

    const strictList = listJobs(undefined, db, true);
    expect(strictList.map((j) => j.externalId)).toEqual(['intern-1']);
    const strictBuckets = listJobsByAge(db, true);
    expect(strictBuckets.newJobs24h.map((j) => j.externalId)).toEqual(['intern-1']);

    const allList = listJobs(undefined, db, false);
    expect(allList.length).toBe(2);
    const allBuckets = listJobsByAge(db, false);
    expect(allBuckets.newJobs24h.length).toBe(2);

    db.close();
  });

  it('parses Kariyer Sponsorlu badge shift, SavunmaKariyer jobTitle/jobDescription schema, and İME internships', () => {
    const kariyerHtml = `
      <a href="https://www.kariyer.net/is-ilani/acme-yazilim-stajyeri-4123456">
        <div>Sponsorlu İlan</div>
        <div>Yazılım Stajyeri</div>
        <div>Acme Teknoloji</div>
        <div>İstanbul(Avr.)</div>
      </a>
    `;
    const kariyerParsed = parseKariyerHtml(kariyerHtml);
    expect(kariyerParsed).toHaveLength(1);
    expect(kariyerParsed[0]).toMatchObject({
      id: '4123456',
      title: 'Yazılım Stajyeri',
      company: 'Acme Teknoloji',
      location: 'İstanbul(Avr.)',
    });

    const skPayload = {
      data: {
        content: [
          {
            id: '6b0692d544f9ad3bf057680b',
            deleted: false,
            visible: true,
            jobTitle: 'İŞLETMEDE MESLEKİ EĞİTİM (7+1 MODELİ)',
            jobDescription: '<p>Bilgisayar Mühendisliği veya Yazılım öğrencileri için zorunlu staj.</p>',
            companyName: 'Aselsan Sivas',
            jobType: 'FULL_TIME',
          },
          {
            id: 'deleted-item',
            deleted: true,
            visible: true,
            jobTitle: 'Hidden',
          },
        ],
      },
    };
    const skParsed = parseSavunmaKariyerApiPayload(skPayload);
    expect(skParsed).toHaveLength(1);
    expect(skParsed[0]).toMatchObject({
      id: 'savunma-6b0692d544f9ad3bf057680b',
      title: 'İŞLETMEDE MESLEKİ EĞİTİM (7+1 MODELİ)',
      company: 'Aselsan Sivas',
      url: 'https://savunmakariyer.com/ilanlar?selectedJob=6b0692d544f9ad3bf057680b',
    });
    expect(skParsed[0].description).toContain('Bilgisayar Mühendisliği');

    expect(isInternshipPosting('İŞLETMEDE MESLEKİ EĞİTİM (7+1 MODELİ)')).toBe(true);
    expect(isInternshipPosting('(İme) Zorunlu İşletmede Mesleki Eğitim Stajyeri')).toBe(true);
    expect(isSeniorExclusion('İŞLETMEDE MESLEKİ EĞİTİM (7+1 MODELİ)')).toBe(false);
  });

  it('prevents generic Uzun Dönem wildcard matches, blocks HR/Finance/PM noise, and fixes TR/EU ISO location checks', () => {
    const queries = ['Siber Güvenlik Stajyeri', 'Uzun Dönem Stajyer', 'Yazılım Stajyeri', 'IT Intern'];
    expect(matchesAnyQuery('Uzun Dönem Stajyer (Finans)', queries, true)).toBe(false);
    expect(matchesAnyQuery('Uzun Donem Insan Kaynaklari Stajyeri', queries, true)).toBe(false);
    expect(matchesAnyQuery('Uzun Dönem Yazılım Stajyeri', queries, true)).toBe(true);
    expect(matchesAnyQuery('System and Service Monitoring Intern', queries, true)).toBe(true);

    expect(
      isNoiseOrOffTargetPosting(
        'Uzun Dönem İnsan Kaynakları Stajyeri',
        '',
        ENGINEERING_EXCLUDED_KEYWORDS_PRESET
      )
    ).toBe(true);
    expect(
      isNoiseOrOffTargetPosting(
        'Uzun Donem Insan Kaynaklari Stajyeri',
        '',
        ENGINEERING_EXCLUDED_KEYWORDS_PRESET
      )
    ).toBe(true);
    expect(
      isNoiseOrOffTargetPosting('Accounting Intern', '', ENGINEERING_EXCLUDED_KEYWORDS_PRESET)
    ).toBe(true);
    expect(isNoiseOrOffTargetPosting('Bayan Stajyer Bilgisayar Şirketine')).toBe(true);
    expect(
      isNoiseOrOffTargetPosting('Siber Güvenlik Stajyeri', '', ENGINEERING_EXCLUDED_KEYWORDS_PRESET)
    ).toBe(false);

    expect(isTurkeyLocation('Gebze, tr')).toBe(true);
    expect(isEuropeanOrRemoteLocation('Braga, pt')).toBe(true);
    expect(isInternshipPosting('Software Engineering Smart Start')).toBe(true);
  });
});
