import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';
import { config } from '../config.js';

export type DatabaseSyncInstance = DatabaseSync;

export const DEFAULT_TARGET_COUNTRIES = [
  'Germany',
  'Netherlands',
  'Poland',
  'Spain',
  'Czechia',
  'Austria',
  'Italy',
  'Belgium',
  'France',
  'Remote EU',
];

export const DEFAULT_ATS_COMPANY_SLUGS = [
  'greenhouse:stripe',
  'greenhouse:celonis',
  'greenhouse:adyen',
  'greenhouse:wolt',
  'greenhouse:sumup',
  'greenhouse:n26',
  'greenhouse:wise',
  'greenhouse:hellofresh',
  'greenhouse:deliveroo',
  'ashby:alan',
  'ashby:qonto',
  'ashby:pennylane',
  'ashby:notion',
  'lever:trendyol',
  'lever:dreamgames',
  'lever:useinsider',
  'lever:getir',
  'lever:getmidas',
  'lever:spotify',
  'lever:blablacar',
  'smartrecruiters:BoschGroup',
  'smartrecruiters:BSH',
  'smartrecruiters:NielsenIQ',
];

export const DEFAULT_BUSINESS_SEARCH_QUERIES = [
  'Business Administration Intern',
  'İşletme Stajyeri',
  'Finance Intern',
  'Finans Stajyeri',
  'Marketing Intern',
  'Pazarlama Stajyeri',
  'Human Resources Intern',
  'İnsan Kaynakları Stajyeri',
  'Operations Intern',
  'Supply Chain Intern',
  'Business Analyst Intern',
  'Management Trainee',
];

export const BUSINESS_ADMIN_EXCLUDED_KEYWORDS_PRESET = [
  'software engineer',
  'software developer',
  'yazılım mühendisi',
  'backend',
  'frontend',
  'full stack',
  'devops',
  'siber güvenlik',
  'cybersecurity',
  'embedded',
  'gömülü sistem',
  'it specialist',
  'it manager',
  'data engineer',
  'makine mühendisi',
  'elektrik mühendisi',
  'inşaat mühendisi',
  'mekanik',
];

export const ENGINEERING_EXCLUDED_KEYWORDS_PRESET = [
  'sales representative',
  'satış uzman',
  'pazarlama uzman',
  'muhasebe',
  'accounting',
  'recruiter',
  'talent acquisition',
  'insan kaynakları',
  'legal counsel',
  'avukat',
  'customer support',
  'müşteri temsilcisi',
  'mağaza müdür',
  'kasiyer',
];

export const DEFAULT_ENABLED_BOARDS = [
  'kariyer',
  'youthall',
  'toptalent',
  'linkedin',
  'ats_boards',
  'arbeitnow',
  'remote_apis',
];

export interface UserProfile {
  id: number;
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  city: string;
  district: string;
  country: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  languages: string;
  militaryStatus: string;
  driverLicense: string;
  noticePeriod: string;
  salaryExpectation: string;
  targetRoles: string[];
  targetLocations: string[];
  workModes: string[];
  dealbreakers: string[];
  bio: string;
  toneRules: string;
  // Erasmus+ Staj & Academic fields
  university: string;
  studyLevel: string;
  expectedGraduation: string;
  gpa: string;
  nationality: string;
  euWorkAuthorization: string;
  erasmusEligible: boolean;
  erasmusGrantInfo: string;
  internshipDuration: string;
  availableStartDate: string;
  targetCountries: string[];
  updatedAt: string;
}

export interface MemoryItem {
  id: number;
  category:
    | 'experience'
    | 'project'
    | 'education'
    | 'skill'
    | 'achievement'
    | 'preference'
    | 'qa_answer'
    | 'personal';
  title: string;
  content: string;
  tags: string[];
  embedding: number[] | null;
  source: string;
  createdAt: string;
}

export interface VoiceSample {
  id: number;
  context: string;
  sampleText: string;
  createdAt: string;
}

export type JobStatus =
  | 'discovered'
  | 'tailoring'
  | 'queued'
  | 'applying'
  | 'applied'
  | 'interviewing'
  | 'offer'
  | 'needs_attention'
  | 'skipped'
  | 'failed';

export type ApplyStrategy =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'smartrecruiters'
  | 'workable'
  | 'linkedin_easy_apply'
  | 'email'
  | 'generic_form'
  | 'external_manual';

export interface MissingQuestion {
  label: string;
  reason: string;
}

export interface CvFileRecord {
  id: number;
  slot: 'en' | 'tr' | 'custom';
  label: string;
  fileName: string;
  storedName: string;
  fileSize: number;
  isDefault: boolean;
  createdAt: string;
}

export interface JobRecord {
  id: number;
  source: string;
  externalId: string;
  title: string;
  company: string;
  location: string;
  workMode: string;
  language: 'tr' | 'en';
  url: string;
  description: string;
  matchScore: number;
  matchSummary: string;
  missingSkills: string[];
  status: JobStatus;
  tailoredResumePath: string;
  tailoredCoverLetter: string;
  notes: string;
  applyUrl: string;
  applyStrategy: ApplyStrategy;
  applyEmail: string;
  isInternational: boolean;
  isInternship: boolean;
  erasmusFit: '' | 'high' | 'medium' | 'low';
  erasmusNote: string;
  missingQuestions: MissingQuestion[];
  starred: boolean;
  selectedCvId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertJobInput {
  source: string;
  externalId: string;
  title: string;
  company: string;
  location: string;
  workMode: string;
  language: 'tr' | 'en';
  url: string;
  description: string;
  matchScore: number;
  matchSummary: string;
  missingSkills: string[];
  status: JobStatus;
  tailoredResumePath: string;
  tailoredCoverLetter: string;
  notes: string;
  applyUrl?: string;
  applyStrategy?: ApplyStrategy;
  applyEmail?: string;
  isInternational?: boolean;
  isInternship?: boolean;
  erasmusFit?: '' | 'high' | 'medium' | 'low';
  erasmusNote?: string;
  missingQuestions?: MissingQuestion[];
  starred?: boolean;
  selectedCvId?: number | null;
}

export interface AlignedCompanyRecord {
  id: number;
  company: string;
  roleTitle: string;
  source: string;
  location: string;
  url: string;
  matchScore: number;
  matchSummary: string;
  missingSkills: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  timesSeen: number;
}

export interface GroupedAlignedCompany {
  company: string;
  highestScore: number;
  roleCount: number;
  lastSeenAt: string;
  roles: AlignedCompanyRecord[];
}

export interface ApplicationLog {
  id: number;
  jobId: number | null;
  targetUrl: string;
  status: 'success' | 'needs_attention' | 'draft' | 'failed';
  filledFields: Record<string, string>;
  beforeScreenshot: string;
  afterScreenshot: string;
  notes: string;
  strategy: string;
  stepsLog: string[];
  createdAt: string;
}

export interface AddApplicationLogInput {
  jobId: number | null;
  targetUrl: string;
  status: 'success' | 'needs_attention' | 'draft' | 'failed';
  filledFields: Record<string, string>;
  beforeScreenshot: string;
  afterScreenshot: string;
  notes: string;
  strategy?: string;
  stepsLog?: string[];
}

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  mode: 'chat' | 'interview';
  createdAt: string;
}

export interface NotificationItem {
  id: number;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface AutomationSettings {
  scanEnabled: boolean;
  scanCron: string;
  autoApplyEnabled: boolean;
  minMatchScore: number;
  maxDailyApplies: number;
  enabledBoards: string[];
  searchQueries: string[];
  excludedKeywords: string[];
  customCareerUrls: string[];
  obsidianBrainDir: string;
  emailEnabled: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  notifyEmail: string;
  // AI Provider & Universal API config
  aiProvider: 'mistral' | 'gemini' | 'openai_compatible';
  mistralApiKey: string;
  mistralFastModel: string;
  mistralSmartModel: string;
  mistralEmbedModel: string;
  customApiBaseUrl: string;
  customApiKey: string;
  customFastModel: string;
  customSmartModel: string;
  customEmbedModel: string;
  geminiApiKey: string;
  geminiModel: string;
  // International Internships / Erasmus+ Staj mode
  internationalInternshipsEnabled: boolean;
  searchScope: 'domestic' | 'international' | 'both';
  internshipOnly: boolean;
  targetCountries: string[];
  atsCompanySlugs: string[];
  linkedinEasyApplyOnly: boolean;
  emailAutoApplyEnabled: boolean;
  autoApplyMode: 'ats_only' | 'all';
  frictionlessAutoApplyOnly: boolean;
  jobRetentionDays: number;
  highMatchRetentionDays: number;
  domScanCron: string;
}

export interface ScanSourceStat {
  boardId: string;
  name: string;
  discovered: number;
  added: number;
  durationMs: number;
  error?: string;
  fetchedRaw?: number;
  droppedSeen?: number;
  droppedNoise?: number;
  droppedQuery?: number;
  droppedLocation?: number;
  droppedNonIntern?: number;
  rateLimited?: boolean;
  statusNote?: string;
}

export type AssistantDocType =
  | 'internship_motivation'
  | 'cover_letter'
  | 'application_email'
  | 'company_intro'
  | 'question_answer'
  | 'cv_summary'
  | 'freeform';

export interface SavedAssistantDocument {
  id: number;
  jobId: number | null;
  docType: AssistantDocType;
  title: string;
  company: string;
  roleTitle: string;
  language: 'tr' | 'en';
  content: string;
  promptContext: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScanRunRecord {
  id: number;
  startedAt: string;
  finishedAt: string;
  internationalMode: boolean;
  totalDiscovered: number;
  newJobsAdded: number;
  scoredCount: number;
  sourceStats: ScanSourceStat[];
  errors: string[];
}

export interface AiUsageDay {
  date: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
}

export interface AiUsageSummary {
  today: AiUsageDay;
  totalRequests: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
}

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!db) {
    db = initDatabase(config.dbPath);
  }
  return db;
}

export function ensureColumn(
  database: DatabaseSync,
  table: string,
  column: string,
  definition: string
): void {
  const cols = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initDatabase(dbPath: string): DatabaseSync {
  const instance = new DatabaseSync(dbPath);
  instance.exec('PRAGMA busy_timeout = 5000;');
  instance.exec('PRAGMA journal_mode = WAL;');

  instance.exec(`
    CREATE TABLE IF NOT EXISTS profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      fullName TEXT DEFAULT '',
      headline TEXT DEFAULT '',
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      city TEXT DEFAULT '',
      district TEXT DEFAULT '',
      country TEXT DEFAULT '',
      linkedinUrl TEXT DEFAULT '',
      githubUrl TEXT DEFAULT '',
      portfolioUrl TEXT DEFAULT '',
      languages TEXT DEFAULT '',
      militaryStatus TEXT DEFAULT '',
      driverLicense TEXT DEFAULT '',
      noticePeriod TEXT DEFAULT '',
      salaryExpectation TEXT DEFAULT '',
      targetRoles TEXT DEFAULT '[]',
      targetLocations TEXT DEFAULT '[]',
      workModes TEXT DEFAULT '["Remote", "Hybrid", "On-site"]',
      dealbreakers TEXT DEFAULT '[]',
      bio TEXT DEFAULT '',
      toneRules TEXT DEFAULT 'Direct, concise, natural human tone. Zero corporate clichés or robotic phrasing.',
      updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
    );

    INSERT OR IGNORE INTO profile (id) VALUES (1);

    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      tags TEXT DEFAULT '[]',
      embedding TEXT DEFAULT NULL,
      source TEXT DEFAULT 'manual',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS voice_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      context TEXT NOT NULL,
      sampleText TEXT NOT NULL,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      externalId TEXT NOT NULL,
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      location TEXT DEFAULT '',
      workMode TEXT DEFAULT '',
      language TEXT DEFAULT 'tr',
      url TEXT NOT NULL,
      description TEXT DEFAULT '',
      matchScore INTEGER DEFAULT 0,
      matchSummary TEXT DEFAULT '',
      missingSkills TEXT DEFAULT '[]',
      status TEXT DEFAULT 'discovered',
      tailoredResumePath TEXT DEFAULT '',
      tailoredCoverLetter TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(source, externalId)
    );

    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jobId INTEGER,
      targetUrl TEXT NOT NULL,
      status TEXT NOT NULL,
      filledFields TEXT DEFAULT '{}',
      beforeScreenshot TEXT DEFAULT '',
      afterScreenshot TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      mode TEXT DEFAULT 'chat',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT DEFAULT 'info',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      read INTEGER DEFAULT 0,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS automation_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      scanEnabled INTEGER DEFAULT 0,
      scanCron TEXT DEFAULT '0 */4 * * *',
      autoApplyEnabled INTEGER DEFAULT 0,
      minMatchScore INTEGER DEFAULT 78,
      maxDailyApplies INTEGER DEFAULT 10,
      enabledBoards TEXT DEFAULT '${JSON.stringify(DEFAULT_ENABLED_BOARDS)}',
      searchQueries TEXT DEFAULT '${JSON.stringify(DEFAULT_BUSINESS_SEARCH_QUERIES)}',
      customCareerUrls TEXT DEFAULT '[]',
      emailEnabled INTEGER DEFAULT 0,
      smtpHost TEXT DEFAULT '',
      smtpPort INTEGER DEFAULT 587,
      smtpUser TEXT DEFAULT '',
      smtpPass TEXT DEFAULT '',
      notifyEmail TEXT DEFAULT ''
    );

    INSERT OR IGNORE INTO automation_settings (id, smtpHost, smtpPort, smtpUser, smtpPass, notifyEmail)
    VALUES (1, '', 587, '', '', '');

    CREATE TABLE IF NOT EXISTS seen_jobs (
      source TEXT NOT NULL,
      externalId TEXT NOT NULL,
      firstSeenAt TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (source, externalId)
    );

    CREATE TABLE IF NOT EXISTS aligned_companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company TEXT NOT NULL,
      roleTitle TEXT NOT NULL,
      source TEXT DEFAULT '',
      location TEXT DEFAULT '',
      url TEXT DEFAULT '',
      matchScore INTEGER NOT NULL,
      matchSummary TEXT DEFAULT '',
      missingSkills TEXT DEFAULT '[]',
      firstSeenAt TEXT DEFAULT CURRENT_TIMESTAMP,
      lastSeenAt TEXT DEFAULT CURRENT_TIMESTAMP,
      timesSeen INTEGER DEFAULT 1,
      UNIQUE(company, roleTitle)
    );

    CREATE TABLE IF NOT EXISTS scan_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      startedAt TEXT DEFAULT CURRENT_TIMESTAMP,
      finishedAt TEXT DEFAULT CURRENT_TIMESTAMP,
      internationalMode INTEGER DEFAULT 0,
      totalDiscovered INTEGER DEFAULT 0,
      newJobsAdded INTEGER DEFAULT 0,
      scoredCount INTEGER DEFAULT 0,
      sourceStats TEXT DEFAULT '[]',
      errors TEXT DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS ai_usage (
      date TEXT PRIMARY KEY,
      requests INTEGER DEFAULT 0,
      promptTokens INTEGER DEFAULT 0,
      completionTokens INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS cv_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slot TEXT NOT NULL DEFAULT 'custom',
      label TEXT NOT NULL,
      fileName TEXT NOT NULL,
      storedName TEXT NOT NULL,
      fileSize INTEGER DEFAULT 0,
      isDefault INTEGER DEFAULT 0,
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS saved_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jobId INTEGER DEFAULT NULL,
      docType TEXT NOT NULL DEFAULT 'cover_letter',
      title TEXT NOT NULL,
      company TEXT DEFAULT '',
      roleTitle TEXT DEFAULT '',
      language TEXT DEFAULT 'en',
      content TEXT NOT NULL,
      promptContext TEXT DEFAULT '',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Idempotent schema migrations for profile (Academic & International Mobility)
  ensureColumn(instance, 'profile', 'university', "TEXT DEFAULT ''");
  ensureColumn(instance, 'profile', 'studyLevel', "TEXT DEFAULT ''");
  ensureColumn(instance, 'profile', 'expectedGraduation', "TEXT DEFAULT ''");
  ensureColumn(instance, 'profile', 'gpa', "TEXT DEFAULT ''");
  ensureColumn(instance, 'profile', 'nationality', "TEXT DEFAULT ''");
  ensureColumn(instance, 'profile', 'euWorkAuthorization', "TEXT DEFAULT ''");
  ensureColumn(instance, 'profile', 'erasmusEligible', 'INTEGER DEFAULT 0');
  ensureColumn(instance, 'profile', 'erasmusGrantInfo', "TEXT DEFAULT ''");
  ensureColumn(instance, 'profile', 'internshipDuration', "TEXT DEFAULT ''");
  ensureColumn(instance, 'profile', 'availableStartDate', "TEXT DEFAULT ''");
  ensureColumn(
    instance,
    'profile',
    'targetCountries',
    `TEXT DEFAULT '${JSON.stringify(DEFAULT_TARGET_COUNTRIES)}'`
  );

  // Idempotent schema migrations for jobs
  ensureColumn(instance, 'jobs', 'applyUrl', "TEXT DEFAULT ''");
  ensureColumn(instance, 'jobs', 'applyStrategy', "TEXT DEFAULT 'generic_form'");
  ensureColumn(instance, 'jobs', 'applyEmail', "TEXT DEFAULT ''");
  ensureColumn(instance, 'jobs', 'isInternational', 'INTEGER DEFAULT 0');
  ensureColumn(instance, 'jobs', 'isInternship', 'INTEGER DEFAULT 0');
  ensureColumn(instance, 'jobs', 'erasmusFit', "TEXT DEFAULT ''");
  ensureColumn(instance, 'jobs', 'erasmusNote', "TEXT DEFAULT ''");
  ensureColumn(instance, 'jobs', 'missingQuestions', "TEXT DEFAULT '[]'");
  ensureColumn(instance, 'jobs', 'starred', 'INTEGER DEFAULT 0');
  ensureColumn(instance, 'jobs', 'selectedCvId', 'INTEGER DEFAULT NULL');

  // Crash-safe recovery: reset orphaned in-flight statuses after container restart
  instance.exec(`UPDATE jobs SET status = 'queued' WHERE status IN ('applying', 'tailoring');`);

  // Idempotent schema migrations for applications
  ensureColumn(instance, 'applications', 'strategy', "TEXT DEFAULT ''");
  ensureColumn(instance, 'applications', 'stepsLog', "TEXT DEFAULT '[]'");

  // Idempotent schema migrations for automation_settings
  ensureColumn(instance, 'automation_settings', 'aiProvider', "TEXT DEFAULT 'mistral'");
  ensureColumn(instance, 'automation_settings', 'mistralApiKey', "TEXT DEFAULT ''");
  ensureColumn(instance, 'automation_settings', 'mistralFastModel', "TEXT DEFAULT 'mistral-small-latest'");
  ensureColumn(instance, 'automation_settings', 'mistralSmartModel', "TEXT DEFAULT 'mistral-medium-latest'");
  ensureColumn(instance, 'automation_settings', 'mistralEmbedModel', "TEXT DEFAULT 'mistral-embed'");
  ensureColumn(instance, 'automation_settings', 'customApiBaseUrl', "TEXT DEFAULT ''");
  ensureColumn(instance, 'automation_settings', 'customApiKey', "TEXT DEFAULT ''");
  ensureColumn(instance, 'automation_settings', 'customFastModel', "TEXT DEFAULT ''");
  ensureColumn(instance, 'automation_settings', 'customSmartModel', "TEXT DEFAULT ''");
  ensureColumn(instance, 'automation_settings', 'customEmbedModel', "TEXT DEFAULT ''");
  ensureColumn(instance, 'automation_settings', 'geminiApiKey', "TEXT DEFAULT ''");
  ensureColumn(instance, 'automation_settings', 'geminiModel', "TEXT DEFAULT ''");
  ensureColumn(instance, 'automation_settings', 'internationalInternshipsEnabled', 'INTEGER DEFAULT 0');
  ensureColumn(instance, 'automation_settings', 'searchScope', "TEXT DEFAULT 'both'");
  ensureColumn(instance, 'automation_settings', 'internshipOnly', 'INTEGER DEFAULT 0');
  ensureColumn(
    instance,
    'automation_settings',
    'targetCountries',
    `TEXT DEFAULT '${JSON.stringify(DEFAULT_TARGET_COUNTRIES.slice(0, 9))}'`
  );
  ensureColumn(
    instance,
    'automation_settings',
    'atsCompanySlugs',
    `TEXT DEFAULT '${JSON.stringify(DEFAULT_ATS_COMPANY_SLUGS)}'`
  );
  ensureColumn(instance, 'automation_settings', 'linkedinEasyApplyOnly', 'INTEGER DEFAULT 0');
  ensureColumn(instance, 'automation_settings', 'emailAutoApplyEnabled', 'INTEGER DEFAULT 0');
  ensureColumn(instance, 'automation_settings', 'autoApplyMode', "TEXT DEFAULT 'ats_only'");
  ensureColumn(instance, 'automation_settings', 'frictionlessAutoApplyOnly', 'INTEGER DEFAULT 1');
  ensureColumn(instance, 'automation_settings', 'jobRetentionDays', 'INTEGER DEFAULT 7');
  ensureColumn(instance, 'automation_settings', 'highMatchRetentionDays', 'INTEGER DEFAULT 30');
  ensureColumn(instance, 'automation_settings', 'domScanCron', "TEXT DEFAULT '35 8,19 * * *'");
  ensureColumn(
    instance,
    'automation_settings',
    'excludedKeywords',
    `TEXT DEFAULT '${JSON.stringify(BUSINESS_ADMIN_EXCLUDED_KEYWORDS_PRESET)}'`
  );
  ensureColumn(instance, 'automation_settings', 'obsidianBrainDir', "TEXT DEFAULT ''");
  ensureColumn(instance, 'automation_settings', 'migratedV2', 'INTEGER DEFAULT 0');
  ensureColumn(instance, 'automation_settings', 'migratedV3', 'INTEGER DEFAULT 0');

  // One-time migration for legacy board list that relied on broken 403/410 scrapers
  const settingsRow = instance
    .prepare('SELECT enabledBoards, migratedV2 FROM automation_settings WHERE id = 1')
    .get() as { enabledBoards?: string; migratedV2?: number } | undefined;
  if (settingsRow && !settingsRow.migratedV2) {
    const currentBoards = parseJson<string[]>(settingsRow.enabledBoards, []);
    const legacyOnly = currentBoards.every((b) =>
      ['kariyer', 'linkedin', 'indeed_tr', 'yenibiris', 'secretcv', 'toptalent'].includes(b)
    );
    if (legacyOnly) {
      instance
        .prepare('UPDATE automation_settings SET enabledBoards = ?, migratedV2 = 1 WHERE id = 1')
        .run(JSON.stringify(DEFAULT_ENABLED_BOARDS));
    } else {
      instance.prepare('UPDATE automation_settings SET migratedV2 = 1 WHERE id = 1').run();
    }
  }

  // V3 production migration: purge broken Base64 URL prefix locks in seen_jobs, clean non-intern junk,
  // merge expanded cyber/TR ATS boards + vizyoner_genc, and pause auto-apply until clean CV upload
  if (dbPath !== ':memory:') {
    const hasExistingJobs =
      (instance.prepare('SELECT COUNT(*) as c FROM jobs').get() as { c: number }).c > 0;
    const hadPriorV3 =
      (
        instance
          .prepare('SELECT COUNT(*) as c FROM automation_settings WHERE migratedV3 = 1')
          .get() as { c: number }
      ).c > 0;

    const v3Row = instance
      .prepare(
        'SELECT enabledBoards, atsCompanySlugs, minMatchScore, scanCron, internshipOnly, migratedV3 FROM automation_settings WHERE id = 1'
      )
      .get() as
      | {
          enabledBoards?: string;
          atsCompanySlugs?: string;
          minMatchScore?: number;
          scanCron?: string;
          internshipOnly?: number;
          migratedV3?: number;
        }
      | undefined;

    if (v3Row && !v3Row.migratedV3) {
      if (!hasExistingJobs) {
        instance.prepare('UPDATE automation_settings SET migratedV3 = 1 WHERE id = 1').run();
      } else {
        // 1. Purge truncated Base64 hostname prefix locks that blocked Youthall, Himalayas, Custom URLs
        instance
          .prepare(
            `DELETE FROM seen_jobs
             WHERE source IN ('youthall', 'custom_url', 'erasmus_careers', 'yenibiris')
                OR externalId LIKE 'himalayas-aHR0cHM6%'
                OR externalId LIKE 'aHR0cHM6%'`
          )
          .run();

        // 2. Clean pre-filter non-internship & 0%-match noise rows if internshipOnly is active
        if (v3Row.internshipOnly) {
          instance
            .prepare(
              `DELETE FROM jobs
               WHERE status IN ('discovered', 'failed')
                 AND isInternship = 0
                 AND matchScore < 70`
            )
            .run();
        }

        const boards = parseJson<string[]>(v3Row.enabledBoards, DEFAULT_ENABLED_BOARDS);
        if (!boards.includes('vizyoner_genc')) {
          boards.splice(1, 0, 'vizyoner_genc');
        }

        const existingSlugs = parseJson<string[]>(v3Row.atsCompanySlugs, DEFAULT_ATS_COMPANY_SLUGS);
        const mergedSlugs = Array.from(new Set([...DEFAULT_ATS_COMPANY_SLUGS, ...existingSlugs]));
        const nextMinScore = (v3Row.minMatchScore ?? 75) < 70 ? 75 : v3Row.minMatchScore ?? 75;
        const nextCron = v3Row.scanCron === '0 */4 * * *' ? '17 */4 * * *' : v3Row.scanCron || '17 */4 * * *';
        const hasUploadedCv =
          (instance.prepare('SELECT COUNT(*) as c FROM cv_files').get() as { c: number }).c > 0;

        instance
          .prepare(
            `UPDATE automation_settings
             SET enabledBoards = ?,
                 atsCompanySlugs = ?,
                 minMatchScore = ?,
                 scanCron = ?,
                 autoApplyEnabled = ?,
                 frictionlessAutoApplyOnly = 1,
                 highMatchRetentionDays = 30,
                 migratedV3 = 1
             WHERE id = 1`
          )
          .run(
            JSON.stringify(boards),
            JSON.stringify(mergedSlugs),
            nextMinScore,
            nextCron,
            hasUploadedCv ? 1 : 0
          );
      }
    }

    // V4 migration: existing installs previously relied on a hardcoded non-engineering blocklist.
    // Seed it once as an editable setting (fresh installs stay empty / career-neutral).
    ensureColumn(instance, 'automation_settings', 'migratedV4', 'INTEGER DEFAULT 0');
    {
      const v4 = instance
        .prepare('SELECT migratedV4, excludedKeywords FROM automation_settings WHERE id = 1')
        .get() as { migratedV4?: number; excludedKeywords?: string } | undefined;
      if (v4 && !v4.migratedV4) {
        const existingInstall = hasExistingJobs || hadPriorV3;
        const current = parseJson<string[]>(v4.excludedKeywords, []);
        if (existingInstall && current.length === 0) {
          instance
            .prepare('UPDATE automation_settings SET excludedKeywords = ?, migratedV4 = 1 WHERE id = 1')
            .run(
              JSON.stringify([
                ...ENGINEERING_EXCLUDED_KEYWORDS_PRESET,
                'finans',
                'finance intern',
                'legal intern',
                'hukuk',
                'pazarlama',
                'marketing intern',
                'satış',
                'sales intern',
                'muhasebe',
                'insan kaynakları',
                'hr intern',
                'lojistik',
                'dış ticaret',
              ])
            );
        } else {
          instance.prepare('UPDATE automation_settings SET migratedV4 = 1 WHERE id = 1').run();
        }
      }
    }
  } else {
    ensureColumn(instance, 'automation_settings', 'migratedV4', 'INTEGER DEFAULT 0');
    instance.prepare('UPDATE automation_settings SET migratedV4 = 1 WHERE id = 1').run();
  }

  instance.exec(`
    INSERT OR IGNORE INTO seen_jobs (source, externalId, firstSeenAt)
    SELECT source, externalId, createdAt FROM jobs;

    INSERT OR IGNORE INTO aligned_companies (
      company, roleTitle, source, location, url, matchScore, matchSummary, missingSkills, firstSeenAt, lastSeenAt
    )
    SELECT TRIM(company), TRIM(title), source, location, url, matchScore, matchSummary, missingSkills, createdAt, updatedAt
    FROM jobs
    WHERE matchScore >= 70 AND TRIM(company) != '' AND TRIM(title) != '';
  `);

  if (dbPath !== ':memory:') {
    db = instance;
  }
  return instance;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getProfile(database = getDb()): UserProfile {
  const row = database.prepare('SELECT * FROM profile WHERE id = 1').get() as Record<string, unknown>;
  return {
    id: 1,
    fullName: String(row.fullName || ''),
    headline: String(row.headline || ''),
    email: String(row.email || ''),
    phone: String(row.phone || ''),
    city: String(row.city || ''),
    district: String(row.district || ''),
    country: String(row.country || ''),
    linkedinUrl: String(row.linkedinUrl || ''),
    githubUrl: String(row.githubUrl || ''),
    portfolioUrl: String(row.portfolioUrl || ''),
    languages: String(row.languages || ''),
    militaryStatus: String(row.militaryStatus || ''),
    driverLicense: String(row.driverLicense || ''),
    noticePeriod: String(row.noticePeriod || ''),
    salaryExpectation: String(row.salaryExpectation || ''),
    targetRoles: parseJson<string[]>(row.targetRoles as string, []),
    targetLocations: parseJson<string[]>(row.targetLocations as string, []),
    workModes: parseJson<string[]>(row.workModes as string, []),
    dealbreakers: parseJson<string[]>(row.dealbreakers as string, []),
    bio: String(row.bio || ''),
    toneRules: String(row.toneRules || ''),
    university: String(row.university || ''),
    studyLevel: String(row.studyLevel || ''),
    expectedGraduation: String(row.expectedGraduation || ''),
    gpa: String(row.gpa || ''),
    nationality: String(row.nationality || ''),
    euWorkAuthorization: String(row.euWorkAuthorization || ''),
    erasmusEligible: Boolean(row.erasmusEligible),
    erasmusGrantInfo: String(row.erasmusGrantInfo || ''),
    internshipDuration: String(row.internshipDuration || ''),
    availableStartDate: String(row.availableStartDate || ''),
    targetCountries: parseJson<string[]>(row.targetCountries as string, DEFAULT_TARGET_COUNTRIES),
    updatedAt: String(row.updatedAt || ''),
  };
}

export function updateProfile(
  patch: Partial<Omit<UserProfile, 'id' | 'updatedAt'>>,
  database = getDb()
): UserProfile {
  const current = getProfile(database);
  const merged = { ...current, ...patch };
  database
    .prepare(
      `UPDATE profile SET
        fullName = ?, headline = ?, email = ?, phone = ?, city = ?, district = ?, country = ?,
        linkedinUrl = ?, githubUrl = ?, portfolioUrl = ?, languages = ?, militaryStatus = ?,
        driverLicense = ?, noticePeriod = ?, salaryExpectation = ?, targetRoles = ?,
        targetLocations = ?, workModes = ?, dealbreakers = ?, bio = ?, toneRules = ?,
        university = ?, studyLevel = ?, expectedGraduation = ?, gpa = ?, nationality = ?,
        euWorkAuthorization = ?, erasmusEligible = ?, erasmusGrantInfo = ?, internshipDuration = ?,
        availableStartDate = ?, targetCountries = ?,
        updatedAt = CURRENT_TIMESTAMP
      WHERE id = 1`
    )
    .run(
      merged.fullName,
      merged.headline,
      merged.email,
      merged.phone,
      merged.city,
      merged.district,
      merged.country,
      merged.linkedinUrl,
      merged.githubUrl,
      merged.portfolioUrl,
      merged.languages,
      merged.militaryStatus,
      merged.driverLicense,
      merged.noticePeriod,
      merged.salaryExpectation,
      JSON.stringify(merged.targetRoles),
      JSON.stringify(merged.targetLocations),
      JSON.stringify(merged.workModes),
      JSON.stringify(merged.dealbreakers),
      merged.bio,
      merged.toneRules,
      merged.university,
      merged.studyLevel,
      merged.expectedGraduation,
      merged.gpa,
      merged.nationality,
      merged.euWorkAuthorization,
      merged.erasmusEligible ? 1 : 0,
      merged.erasmusGrantInfo,
      merged.internshipDuration,
      merged.availableStartDate,
      JSON.stringify(merged.targetCountries)
    );
  return getProfile(database);
}

export function addMemory(
  item: Omit<MemoryItem, 'id' | 'createdAt'>,
  database = getDb()
): MemoryItem {
  const res = database
    .prepare(
      `INSERT INTO memories (category, title, content, tags, embedding, source)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      item.category,
      item.title,
      item.content,
      JSON.stringify(item.tags || []),
      item.embedding ? JSON.stringify(item.embedding) : null,
      item.source || 'manual'
    );
  const row = database.prepare('SELECT * FROM memories WHERE id = ?').get(res.lastInsertRowid) as Record<
    string,
    unknown
  >;
  return mapMemoryRow(row);
}

export function updateMemoryEmbedding(
  id: number,
  embedding: number[] | null,
  database = getDb()
): void {
  database
    .prepare('UPDATE memories SET embedding = ? WHERE id = ?')
    .run(embedding ? JSON.stringify(embedding) : null, id);
}

export function updateMemoryContent(
  id: number,
  content: string,
  tags: string[],
  database = getDb()
): void {
  database
    .prepare('UPDATE memories SET content = ?, tags = ? WHERE id = ?')
    .run(content, JSON.stringify(tags || []), id);
}

export function listMemories(database = getDb()): MemoryItem[] {
  const rows = database.prepare('SELECT * FROM memories ORDER BY id DESC').all() as Record<string, unknown>[];
  return rows.map(mapMemoryRow);
}

export function deleteMemory(id: number, database = getDb()): void {
  database.prepare('DELETE FROM memories WHERE id = ?').run(id);
}

function mapMemoryRow(row: Record<string, unknown>): MemoryItem {
  return {
    id: Number(row.id),
    category: row.category as MemoryItem['category'],
    title: String(row.title),
    content: String(row.content),
    tags: parseJson<string[]>(row.tags as string, []),
    embedding: parseJson<number[] | null>(row.embedding as string, null),
    source: String(row.source || 'manual'),
    createdAt: String(row.createdAt || ''),
  };
}

export function addVoiceSample(context: string, sampleText: string, database = getDb()): VoiceSample {
  const res = database
    .prepare('INSERT INTO voice_samples (context, sampleText) VALUES (?, ?)')
    .run(context, sampleText);
  const row = database.prepare('SELECT * FROM voice_samples WHERE id = ?').get(res.lastInsertRowid) as Record<
    string,
    unknown
  >;
  return {
    id: Number(row.id),
    context: String(row.context),
    sampleText: String(row.sampleText),
    createdAt: String(row.createdAt),
  };
}

export function listVoiceSamples(database = getDb()): VoiceSample[] {
  const rows = database.prepare('SELECT * FROM voice_samples ORDER BY id DESC').all() as Record<
    string,
    unknown
  >[];
  return rows.map((row) => ({
    id: Number(row.id),
    context: String(row.context),
    sampleText: String(row.sampleText),
    createdAt: String(row.createdAt),
  }));
}

export function deleteVoiceSample(id: number, database = getDb()): void {
  database.prepare('DELETE FROM voice_samples WHERE id = ?').run(id);
}

export function hasSeenJob(source: string, externalId: string, database = getDb()): boolean {
  const row = database
    .prepare('SELECT 1 FROM seen_jobs WHERE source = ? AND externalId = ?')
    .get(source, externalId);
  return Boolean(row);
}

function normalizeDedupText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9çğıöşü]/gi, '')
    .trim();
}

const PLACEHOLDER_EMPLOYER_RX =
  /\b(employer|host)$|^(unknown|confidential|gizli\s*firma|company)$/i;

export function findJobByCompanyAndTitle(
  company: string,
  title: string,
  database = getDb()
): JobRecord | null {
  const trimmedCompany = (company || '').trim();
  if (!trimmedCompany || PLACEHOLDER_EMPLOYER_RX.test(trimmedCompany)) {
    return null;
  }
  const normCompany = normalizeDedupText(trimmedCompany);
  const normTitle = normalizeDedupText(title);
  if (!normCompany || !normTitle) return null;

  const rows = database
    .prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT 600')
    .all() as Record<string, unknown>[];
  for (const row of rows) {
    if (
      normalizeDedupText(String(row.company || '')) === normCompany &&
      normalizeDedupText(String(row.title || '')) === normTitle
    ) {
      return mapJobRow(row);
    }
  }
  return null;
}

export function upsertJob(
  job: UpsertJobInput,
  database = getDb()
): { record: JobRecord; inserted: boolean } {
  const existing = database
    .prepare('SELECT * FROM jobs WHERE source = ? AND externalId = ?')
    .get(job.source, job.externalId) as Record<string, unknown> | undefined;

  if (existing) {
    return { record: mapJobRow(existing), inserted: false };
  }

  const res = database
    .prepare(
      `INSERT INTO jobs (
        source, externalId, title, company, location, workMode, language, url,
        description, matchScore, matchSummary, missingSkills, status,
        tailoredResumePath, tailoredCoverLetter, notes,
        applyUrl, applyStrategy, applyEmail, isInternational, isInternship,
        erasmusFit, erasmusNote, missingQuestions, starred, selectedCvId
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      job.source,
      job.externalId,
      job.title,
      job.company,
      job.location,
      job.workMode,
      job.language,
      job.url,
      job.description,
      job.matchScore,
      job.matchSummary,
      JSON.stringify(job.missingSkills || []),
      job.status,
      job.tailoredResumePath,
      job.tailoredCoverLetter,
      job.notes,
      job.applyUrl || '',
      job.applyStrategy || 'generic_form',
      job.applyEmail || '',
      job.isInternational ? 1 : 0,
      job.isInternship ? 1 : 0,
      job.erasmusFit || '',
      job.erasmusNote || '',
      JSON.stringify(job.missingQuestions || []),
      job.starred ? 1 : 0,
      job.selectedCvId ?? null
    );

  database
    .prepare('INSERT OR IGNORE INTO seen_jobs (source, externalId) VALUES (?, ?)')
    .run(job.source, job.externalId);

  const row = database.prepare('SELECT * FROM jobs WHERE id = ?').get(res.lastInsertRowid) as Record<
    string,
    unknown
  >;
  const record = mapJobRow(row);
  if (record.matchScore >= 70) {
    recordAlignedCompany(record, database);
  }
  return { record, inserted: true };
}

export function updateJob(
  id: number,
  patch: Partial<Omit<JobRecord, 'id' | 'createdAt'>>,
  database = getDb()
): JobRecord | null {
  const currentRow = database.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!currentRow) return null;
  const current = mapJobRow(currentRow);
  const merged = { ...current, ...patch };
  database
    .prepare(
      `UPDATE jobs SET
        title = ?, company = ?, location = ?, workMode = ?, language = ?, url = ?,
        description = ?, matchScore = ?, matchSummary = ?, missingSkills = ?, status = ?,
        tailoredResumePath = ?, tailoredCoverLetter = ?, notes = ?,
        applyUrl = ?, applyStrategy = ?, applyEmail = ?, isInternational = ?, isInternship = ?,
        erasmusFit = ?, erasmusNote = ?, missingQuestions = ?, starred = ?, selectedCvId = ?,
        updatedAt = CURRENT_TIMESTAMP
      WHERE id = ?`
    )
    .run(
      merged.title,
      merged.company,
      merged.location,
      merged.workMode,
      merged.language,
      merged.url,
      merged.description,
      merged.matchScore,
      merged.matchSummary,
      JSON.stringify(merged.missingSkills || []),
      merged.status,
      merged.tailoredResumePath,
      merged.tailoredCoverLetter,
      merged.notes,
      merged.applyUrl,
      merged.applyStrategy,
      merged.applyEmail,
      merged.isInternational ? 1 : 0,
      merged.isInternship ? 1 : 0,
      merged.erasmusFit,
      merged.erasmusNote,
      JSON.stringify(merged.missingQuestions || []),
      merged.starred ? 1 : 0,
      merged.selectedCvId ?? null,
      id
    );
  const updated = database.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Record<string, unknown>;
  const record = mapJobRow(updated);
  if (record.matchScore >= 70) {
    recordAlignedCompany(record, database);
  }
  return record;
}

function buildScopeSqlClause(searchScope?: 'domestic' | 'international' | 'both'): string {
  if (searchScope === 'domestic') return ' AND isInternational = 0';
  if (searchScope === 'international') return ' AND isInternational = 1';
  return '';
}

export function listJobs(
  statusFilter?: string,
  database = getDb(),
  internshipOnly = false,
  searchScope: 'domestic' | 'international' | 'both' = 'both'
): JobRecord[] {
  const internClause = internshipOnly ? ' AND isInternship = 1' : '';
  const scopeClause = buildScopeSqlClause(searchScope);
  const whereParts: string[] = [];
  if (statusFilter) whereParts.push('status = ?');
  if (internshipOnly) whereParts.push('isInternship = 1');
  if (searchScope === 'domestic') whereParts.push('isInternational = 0');
  if (searchScope === 'international') whereParts.push('isInternational = 1');
  const whereSql = whereParts.length > 0 ? ` WHERE ${whereParts.join(' AND ')}` : '';
  const rows = statusFilter
    ? (database
        .prepare(
          `SELECT * FROM jobs WHERE status = ?${internClause}${scopeClause} ORDER BY matchScore DESC, id DESC`
        )
        .all(statusFilter) as Record<string, unknown>[])
    : (database
        .prepare(`SELECT * FROM jobs${whereSql} ORDER BY matchScore DESC, id DESC`)
        .all() as Record<string, unknown>[]);
  return rows.map(mapJobRow);
}

export function listJobsByAge(
  database = getDb(),
  internshipOnly = false,
  searchScope: 'domestic' | 'international' | 'both' = 'both'
): {
  newJobs24h: JobRecord[];
  mainJobs: JobRecord[];
  appliedJobs: JobRecord[];
  needsAttentionJobs: JobRecord[];
  autoApplyReadyJobs: JobRecord[];
} {
  const internClause = internshipOnly ? ' AND isInternship = 1' : '';
  const scopeClause = buildScopeSqlClause(searchScope);
  const newRows = database
    .prepare(
      `SELECT * FROM jobs
       WHERE status NOT IN ('applied', 'interviewing', 'offer')${internClause}${scopeClause}
         AND datetime(createdAt) >= datetime('now', '-24 hours')
       ORDER BY datetime(createdAt) DESC, matchScore DESC, id DESC`
    )
    .all() as Record<string, unknown>[];

  const mainRows = database
    .prepare(
      `SELECT * FROM jobs
       WHERE status NOT IN ('applied', 'interviewing', 'offer')${internClause}${scopeClause}
         AND datetime(createdAt) < datetime('now', '-24 hours')
       ORDER BY matchScore DESC, datetime(createdAt) DESC, id DESC`
    )
    .all() as Record<string, unknown>[];

  const appliedRows = database
    .prepare(
      `SELECT * FROM jobs
       WHERE status IN ('applied', 'interviewing', 'offer')
       ORDER BY datetime(updatedAt) DESC, id DESC`
    )
    .all() as Record<string, unknown>[];

  const needsAttentionRows = database
    .prepare(
      `SELECT * FROM jobs
       WHERE status = 'needs_attention'${internClause}${scopeClause}
       ORDER BY datetime(updatedAt) DESC, id DESC`
    )
    .all() as Record<string, unknown>[];

  const autoApplyReadyRows = database
    .prepare(
      `SELECT * FROM jobs
       WHERE status IN ('discovered', 'tailoring', 'queued')${internClause}${scopeClause}
         AND applyStrategy IN ('greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'linkedin_easy_apply', 'email')
       ORDER BY matchScore DESC, id DESC`
    )
    .all() as Record<string, unknown>[];

  return {
    newJobs24h: newRows.map(mapJobRow),
    mainJobs: mainRows.map(mapJobRow),
    appliedJobs: appliedRows.map(mapJobRow),
    needsAttentionJobs: needsAttentionRows.map(mapJobRow),
    autoApplyReadyJobs: autoApplyReadyRows.map(mapJobRow),
  };
}

export function pruneExpiredJobs(
  maxAgeDays = 3,
  database = getDb(),
  opts?: { highMatchRetentionDays?: number }
): number {
  database.exec(`
    INSERT OR IGNORE INTO aligned_companies (
      company, roleTitle, source, location, url, matchScore, matchSummary, missingSkills, firstSeenAt, lastSeenAt
    )
    SELECT TRIM(company), TRIM(title), source, location, url, matchScore, matchSummary, missingSkills, createdAt, updatedAt
    FROM jobs
    WHERE matchScore >= 70 AND TRIM(company) != '' AND TRIM(title) != '';
  `);

  const highDays = opts?.highMatchRetentionDays ?? maxAgeDays;

  const res = database
    .prepare(
      `DELETE FROM jobs
       WHERE COALESCE(starred, 0) = 0
         AND status NOT IN ('applied', 'interviewing', 'offer')
         AND (
           (matchScore >= 70 AND datetime(createdAt) < datetime('now', '-' || ? || ' days'))
           OR
           (matchScore < 70 AND datetime(createdAt) < datetime('now', '-' || ? || ' days'))
         )`
    )
    .run(highDays, maxAgeDays);

  // Expire seen_jobs after 30 days (unless explicitly skipped/applied) so reposts aren't blackholed for 2 months
  database
    .prepare(`DELETE FROM seen_jobs WHERE datetime(firstSeenAt) < datetime('now', '-30 days')`)
    .run();

  return Number(res.changes || 0);
}

function mapAlignedCompanyRow(row: Record<string, unknown>): AlignedCompanyRecord {
  return {
    id: Number(row.id),
    company: String(row.company || ''),
    roleTitle: String(row.roleTitle || ''),
    source: String(row.source || ''),
    location: String(row.location || ''),
    url: String(row.url || ''),
    matchScore: Number(row.matchScore || 0),
    matchSummary: String(row.matchSummary || ''),
    missingSkills: parseJson<string[]>(row.missingSkills as string, []),
    firstSeenAt: String(row.firstSeenAt || ''),
    lastSeenAt: String(row.lastSeenAt || ''),
    timesSeen: Number(row.timesSeen || 1),
  };
}

export function recordAlignedCompany(
  job: Pick<
    JobRecord,
    'company' | 'title' | 'source' | 'location' | 'url' | 'matchScore' | 'matchSummary' | 'missingSkills'
  >,
  database = getDb()
): AlignedCompanyRecord | null {
  const company = job.company?.trim();
  const roleTitle = job.title?.trim();
  if (job.matchScore < 70 || !company || !roleTitle) {
    return null;
  }

  database
    .prepare(
      `INSERT INTO aligned_companies (
        company, roleTitle, source, location, url, matchScore, matchSummary, missingSkills
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(company, roleTitle) DO UPDATE SET
        source = excluded.source,
        location = excluded.location,
        url = excluded.url,
        matchScore = MAX(aligned_companies.matchScore, excluded.matchScore),
        matchSummary = CASE
          WHEN excluded.matchSummary != '' THEN excluded.matchSummary
          ELSE aligned_companies.matchSummary
        END,
        missingSkills = excluded.missingSkills,
        lastSeenAt = CURRENT_TIMESTAMP,
        timesSeen = aligned_companies.timesSeen + 1`
    )
    .run(
      company,
      roleTitle,
      job.source || '',
      job.location || '',
      job.url || '',
      Math.round(job.matchScore),
      job.matchSummary || '',
      JSON.stringify(job.missingSkills || [])
    );

  const row = database
    .prepare('SELECT * FROM aligned_companies WHERE company = ? AND roleTitle = ?')
    .get(company, roleTitle) as Record<string, unknown> | undefined;

  return row ? mapAlignedCompanyRow(row) : null;
}

export function listAlignedCompanies(database = getDb()): AlignedCompanyRecord[] {
  const rows = database
    .prepare('SELECT * FROM aligned_companies ORDER BY matchScore DESC, lastSeenAt DESC, id DESC')
    .all() as Record<string, unknown>[];
  return rows.map(mapAlignedCompanyRow);
}

export function listAlignedCompaniesGrouped(database = getDb()): GroupedAlignedCompany[] {
  const entries = listAlignedCompanies(database);
  const byKey = new Map<string, GroupedAlignedCompany>();

  for (const entry of entries) {
    const key = entry.company.trim().toLowerCase();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        company: entry.company,
        highestScore: entry.matchScore,
        roleCount: 1,
        lastSeenAt: entry.lastSeenAt,
        roles: [entry],
      });
    } else {
      existing.roles.push(entry);
      existing.roleCount = existing.roles.length;
      if (entry.matchScore > existing.highestScore) {
        existing.highestScore = entry.matchScore;
        existing.company = entry.company;
      }
      if (entry.lastSeenAt > existing.lastSeenAt) {
        existing.lastSeenAt = entry.lastSeenAt;
      }
    }
  }

  return Array.from(byKey.values()).sort(
    (a, b) =>
      b.highestScore - a.highestScore ||
      b.roleCount - a.roleCount ||
      b.lastSeenAt.localeCompare(a.lastSeenAt)
  );
}

export function deleteAlignedCompany(id: number, database = getDb()): void {
  database.prepare('DELETE FROM aligned_companies WHERE id = ?').run(id);
}

export function getJob(id: number, database = getDb()): JobRecord | null {
  const row = database.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapJobRow(row) : null;
}

function mapJobRow(row: Record<string, unknown>): JobRecord {
  const erasmusFitRaw = String(row.erasmusFit || '');
  const erasmusFit: JobRecord['erasmusFit'] =
    erasmusFitRaw === 'high' || erasmusFitRaw === 'medium' || erasmusFitRaw === 'low'
      ? erasmusFitRaw
      : '';
  return {
    id: Number(row.id),
    source: String(row.source),
    externalId: String(row.externalId),
    title: String(row.title),
    company: String(row.company),
    location: String(row.location || ''),
    workMode: String(row.workMode || ''),
    language: row.language === 'en' ? 'en' : 'tr',
    url: String(row.url),
    description: String(row.description || ''),
    matchScore: Number(row.matchScore || 0),
    matchSummary: String(row.matchSummary || ''),
    missingSkills: parseJson<string[]>(row.missingSkills as string, []),
    status: row.status as JobStatus,
    tailoredResumePath: String(row.tailoredResumePath || ''),
    tailoredCoverLetter: String(row.tailoredCoverLetter || ''),
    notes: String(row.notes || ''),
    applyUrl: String(row.applyUrl || ''),
    applyStrategy: (String(row.applyStrategy || 'generic_form') as ApplyStrategy),
    applyEmail: String(row.applyEmail || ''),
    isInternational: Boolean(row.isInternational),
    isInternship: Boolean(row.isInternship),
    erasmusFit,
    erasmusNote: String(row.erasmusNote || ''),
    missingQuestions: parseJson<MissingQuestion[]>(row.missingQuestions as string, []),
    starred: Boolean(row.starred),
    selectedCvId: row.selectedCvId !== null && row.selectedCvId !== undefined ? Number(row.selectedCvId) : null,
    createdAt: String(row.createdAt || ''),
    updatedAt: String(row.updatedAt || ''),
  };
}

function mapApplicationRow(row: Record<string, unknown>): ApplicationLog {
  return {
    id: Number(row.id),
    jobId: row.jobId ? Number(row.jobId) : null,
    targetUrl: String(row.targetUrl),
    status: row.status as ApplicationLog['status'],
    filledFields: parseJson<Record<string, string>>(row.filledFields as string, {}),
    beforeScreenshot: String(row.beforeScreenshot || ''),
    afterScreenshot: String(row.afterScreenshot || ''),
    notes: String(row.notes || ''),
    strategy: String(row.strategy || ''),
    stepsLog: parseJson<string[]>(row.stepsLog as string, []),
    createdAt: String(row.createdAt || ''),
  };
}

export function addApplicationLog(
  log: AddApplicationLogInput,
  database = getDb()
): ApplicationLog {
  const res = database
    .prepare(
      `INSERT INTO applications (jobId, targetUrl, status, filledFields, beforeScreenshot, afterScreenshot, notes, strategy, stepsLog)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      log.jobId,
      log.targetUrl,
      log.status,
      JSON.stringify(log.filledFields || {}),
      log.beforeScreenshot,
      log.afterScreenshot,
      log.notes,
      log.strategy || '',
      JSON.stringify(log.stepsLog || [])
    );
  const row = database.prepare('SELECT * FROM applications WHERE id = ?').get(res.lastInsertRowid) as Record<
    string,
    unknown
  >;
  return mapApplicationRow(row);
}

export function listApplications(database = getDb()): ApplicationLog[] {
  const rows = database
    .prepare('SELECT * FROM applications ORDER BY id DESC LIMIT 100')
    .all() as Record<string, unknown>[];
  return rows.map(mapApplicationRow);
}

export function listApplicationsForJob(jobId: number, database = getDb()): ApplicationLog[] {
  const rows = database
    .prepare('SELECT * FROM applications WHERE jobId = ? ORDER BY id DESC LIMIT 20')
    .all(jobId) as Record<string, unknown>[];
  return rows.map(mapApplicationRow);
}

export function countTodayApplies(database = getDb()): number {
  const row = database
    .prepare(
      `SELECT COUNT(*) as cnt FROM applications
       WHERE status = 'success' AND date(createdAt) = date('now')`
    )
    .get() as { cnt: number };
  return row.cnt || 0;
}

export function addChatMessage(
  role: 'user' | 'assistant',
  content: string,
  mode: 'chat' | 'interview' = 'chat',
  database = getDb()
): ChatMessage {
  const res = database
    .prepare('INSERT INTO chat_messages (role, content, mode) VALUES (?, ?, ?)')
    .run(role, content, mode);
  const row = database.prepare('SELECT * FROM chat_messages WHERE id = ?').get(res.lastInsertRowid) as Record<
    string,
    unknown
  >;
  return {
    id: Number(row.id),
    role: row.role as 'user' | 'assistant',
    content: String(row.content),
    mode: row.mode === 'interview' ? 'interview' : 'chat',
    createdAt: String(row.createdAt),
  };
}

export function listChatMessages(limit = 60, database = getDb()): ChatMessage[] {
  const rows = database
    .prepare('SELECT * FROM (SELECT * FROM chat_messages ORDER BY id DESC LIMIT ?) ORDER BY id ASC')
    .all(limit) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: Number(row.id),
    role: row.role as 'user' | 'assistant',
    content: String(row.content),
    mode: row.mode === 'interview' ? 'interview' : 'chat',
    createdAt: String(row.createdAt),
  }));
}

export function addNotification(
  type: NotificationItem['type'],
  title: string,
  message: string,
  database = getDb()
): NotificationItem {
  const res = database
    .prepare('INSERT INTO notifications (type, title, message) VALUES (?, ?, ?)')
    .run(type, title, message);
  const row = database.prepare('SELECT * FROM notifications WHERE id = ?').get(res.lastInsertRowid) as Record<
    string,
    unknown
  >;
  return {
    id: Number(row.id),
    type: row.type as NotificationItem['type'],
    title: String(row.title),
    message: String(row.message),
    read: Boolean(row.read),
    createdAt: String(row.createdAt),
  };
}

export function listNotifications(database = getDb()): NotificationItem[] {
  const rows = database
    .prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 50')
    .all() as Record<string, unknown>[];
  return rows.map((row) => ({
    id: Number(row.id),
    type: row.type as NotificationItem['type'],
    title: String(row.title),
    message: String(row.message),
    read: Boolean(row.read),
    createdAt: String(row.createdAt),
  }));
}

export function markNotificationsRead(database = getDb()): void {
  database.prepare('UPDATE notifications SET read = 1 WHERE read = 0').run();
}

export function getAutomationSettings(database = getDb()): AutomationSettings {
  const row = database.prepare('SELECT * FROM automation_settings WHERE id = 1').get() as Record<
    string,
    unknown
  >;
  const scopeRaw = String(row.searchScope || 'both');
  const searchScope: AutomationSettings['searchScope'] =
    scopeRaw === 'domestic' || scopeRaw === 'international' || scopeRaw === 'both'
      ? scopeRaw
      : 'both';
  const autoApplyMode: AutomationSettings['autoApplyMode'] =
    String(row.autoApplyMode || 'ats_only') === 'all' ? 'all' : 'ats_only';

  return {
    scanEnabled: Boolean(row.scanEnabled),
    scanCron: String(row.scanCron || '0 */4 * * *'),
    autoApplyEnabled: Boolean(row.autoApplyEnabled),
    minMatchScore: Number(row.minMatchScore ?? 78),
    maxDailyApplies: Number(row.maxDailyApplies ?? 10),
    enabledBoards: parseJson<string[]>(row.enabledBoards as string, DEFAULT_ENABLED_BOARDS),
    searchQueries: parseJson<string[]>(row.searchQueries as string, []),
    excludedKeywords: parseJson<string[]>(row.excludedKeywords as string, []),
    customCareerUrls: parseJson<string[]>(row.customCareerUrls as string, []),
    obsidianBrainDir: String(row.obsidianBrainDir || config.obsidianBrainDir || ''),
    emailEnabled: Boolean(row.emailEnabled),
    smtpHost: String(row.smtpHost || config.smtp.host || ''),
    smtpPort: Number(row.smtpPort || config.smtp.port || 587),
    smtpUser: String(row.smtpUser || config.smtp.user || ''),
    smtpPass: String(row.smtpPass || config.smtp.pass || ''),
    notifyEmail: String(row.notifyEmail || config.smtp.notifyEmail || ''),
    aiProvider:
      String(row.aiProvider || config.aiProvider) === 'gemini'
        ? 'gemini'
        : String(row.aiProvider || config.aiProvider) === 'openai_compatible'
          ? 'openai_compatible'
          : 'mistral',
    mistralApiKey: String(row.mistralApiKey || ''),
    mistralFastModel: String(row.mistralFastModel || config.mistralFastModel || 'mistral-small-latest'),
    mistralSmartModel: String(row.mistralSmartModel || config.mistralSmartModel || 'mistral-medium-latest'),
    mistralEmbedModel: String(row.mistralEmbedModel || config.mistralEmbedModel || 'mistral-embed'),
    customApiBaseUrl: String(row.customApiBaseUrl || ''),
    customApiKey: String(row.customApiKey || ''),
    customFastModel: String(row.customFastModel || ''),
    customSmartModel: String(row.customSmartModel || ''),
    customEmbedModel: String(row.customEmbedModel || ''),
    geminiApiKey: String(row.geminiApiKey || ''),
    geminiModel: String(row.geminiModel || ''),
    internationalInternshipsEnabled: Boolean(row.internationalInternshipsEnabled),
    searchScope,
    internshipOnly: Boolean(row.internshipOnly),
    targetCountries: parseJson<string[]>(
      row.targetCountries as string,
      DEFAULT_TARGET_COUNTRIES.slice(0, 9)
    ),
    atsCompanySlugs: parseJson<string[]>(row.atsCompanySlugs as string, DEFAULT_ATS_COMPANY_SLUGS),
    linkedinEasyApplyOnly: Boolean(row.linkedinEasyApplyOnly),
    emailAutoApplyEnabled: Boolean(row.emailAutoApplyEnabled),
    autoApplyMode,
    frictionlessAutoApplyOnly:
      row.frictionlessAutoApplyOnly === undefined ? true : Boolean(row.frictionlessAutoApplyOnly),
    jobRetentionDays: Number(row.jobRetentionDays ?? 7),
    highMatchRetentionDays: Number(row.highMatchRetentionDays ?? 30),
    domScanCron: String(row.domScanCron || '35 8,19 * * *'),
  };
}

export function updateAutomationSettings(
  patch: Partial<AutomationSettings>,
  database = getDb()
): AutomationSettings {
  const current = getAutomationSettings(database);
  const merged = { ...current, ...patch };
  database
    .prepare(
      `UPDATE automation_settings SET
        scanEnabled = ?, scanCron = ?, autoApplyEnabled = ?, minMatchScore = ?,
        maxDailyApplies = ?, enabledBoards = ?, searchQueries = ?, excludedKeywords = ?, customCareerUrls = ?,
        obsidianBrainDir = ?,
        emailEnabled = ?, smtpHost = ?, smtpPort = ?, smtpUser = ?, smtpPass = ?, notifyEmail = ?,
        aiProvider = ?, mistralApiKey = ?, mistralFastModel = ?, mistralSmartModel = ?, mistralEmbedModel = ?,
        customApiBaseUrl = ?, customApiKey = ?, customFastModel = ?, customSmartModel = ?, customEmbedModel = ?,
        geminiApiKey = ?, geminiModel = ?,
        internationalInternshipsEnabled = ?, searchScope = ?, internshipOnly = ?,
        targetCountries = ?, atsCompanySlugs = ?, linkedinEasyApplyOnly = ?,
        emailAutoApplyEnabled = ?, autoApplyMode = ?, frictionlessAutoApplyOnly = ?,
        jobRetentionDays = ?, highMatchRetentionDays = ?, domScanCron = ?
      WHERE id = 1`
    )
    .run(
      merged.scanEnabled ? 1 : 0,
      merged.scanCron,
      merged.autoApplyEnabled ? 1 : 0,
      merged.minMatchScore,
      merged.maxDailyApplies,
      JSON.stringify(merged.enabledBoards),
      JSON.stringify(merged.searchQueries),
      JSON.stringify(merged.excludedKeywords || []),
      JSON.stringify(merged.customCareerUrls),
      merged.obsidianBrainDir || '',
      merged.emailEnabled ? 1 : 0,
      merged.smtpHost,
      merged.smtpPort,
      merged.smtpUser,
      merged.smtpPass,
      merged.notifyEmail,
      merged.aiProvider,
      merged.mistralApiKey,
      merged.mistralFastModel,
      merged.mistralSmartModel,
      merged.mistralEmbedModel,
      merged.customApiBaseUrl,
      merged.customApiKey,
      merged.customFastModel,
      merged.customSmartModel,
      merged.customEmbedModel,
      merged.geminiApiKey,
      merged.geminiModel,
      merged.internationalInternshipsEnabled ? 1 : 0,
      merged.searchScope,
      merged.internshipOnly ? 1 : 0,
      JSON.stringify(merged.targetCountries),
      JSON.stringify(merged.atsCompanySlugs),
      merged.linkedinEasyApplyOnly ? 1 : 0,
      merged.emailAutoApplyEnabled ? 1 : 0,
      merged.autoApplyMode,
      merged.frictionlessAutoApplyOnly ? 1 : 0,
      merged.jobRetentionDays,
      merged.highMatchRetentionDays,
      merged.domScanCron
    );
  return getAutomationSettings(database);
}

export function recordScanRun(
  run: Omit<ScanRunRecord, 'id'>,
  database = getDb()
): ScanRunRecord {
  const res = database
    .prepare(
      `INSERT INTO scan_runs (startedAt, finishedAt, internationalMode, totalDiscovered, newJobsAdded, scoredCount, sourceStats, errors)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      run.startedAt,
      run.finishedAt,
      run.internationalMode ? 1 : 0,
      run.totalDiscovered,
      run.newJobsAdded,
      run.scoredCount,
      JSON.stringify(run.sourceStats || []),
      JSON.stringify(run.errors || [])
    );
  const row = database.prepare('SELECT * FROM scan_runs WHERE id = ?').get(res.lastInsertRowid) as Record<
    string,
    unknown
  >;
  return {
    id: Number(row.id),
    startedAt: String(row.startedAt),
    finishedAt: String(row.finishedAt),
    internationalMode: Boolean(row.internationalMode),
    totalDiscovered: Number(row.totalDiscovered || 0),
    newJobsAdded: Number(row.newJobsAdded || 0),
    scoredCount: Number(row.scoredCount || 0),
    sourceStats: parseJson<ScanSourceStat[]>(row.sourceStats as string, []),
    errors: parseJson<string[]>(row.errors as string, []),
  };
}

export function listScanRuns(limit = 15, database = getDb()): ScanRunRecord[] {
  const rows = database
    .prepare('SELECT * FROM scan_runs ORDER BY id DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: Number(row.id),
    startedAt: String(row.startedAt),
    finishedAt: String(row.finishedAt),
    internationalMode: Boolean(row.internationalMode),
    totalDiscovered: Number(row.totalDiscovered || 0),
    newJobsAdded: Number(row.newJobsAdded || 0),
    scoredCount: Number(row.scoredCount || 0),
    sourceStats: parseJson<ScanSourceStat[]>(row.sourceStats as string, []),
    errors: parseJson<string[]>(row.errors as string, []),
  }));
}

export function recordAiUsage(
  promptTokens: number,
  completionTokens: number,
  database = getDb()
): void {
  const today = new Date().toISOString().slice(0, 10);
  database
    .prepare(
      `INSERT INTO ai_usage (date, requests, promptTokens, completionTokens)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(date) DO UPDATE SET
         requests = ai_usage.requests + 1,
         promptTokens = ai_usage.promptTokens + excluded.promptTokens,
         completionTokens = ai_usage.completionTokens + excluded.completionTokens`
    )
    .run(today, Math.max(0, Math.round(promptTokens)), Math.max(0, Math.round(completionTokens)));
}

export function getAiUsageSummary(database = getDb()): AiUsageSummary {
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayRow = database
    .prepare('SELECT * FROM ai_usage WHERE date = ?')
    .get(todayStr) as Record<string, unknown> | undefined;
  const totalRow = database
    .prepare(
      'SELECT COALESCE(SUM(requests),0) as reqs, COALESCE(SUM(promptTokens),0) as pt, COALESCE(SUM(completionTokens),0) as ct FROM ai_usage'
    )
    .get() as { reqs: number; pt: number; ct: number };

  return {
    today: {
      date: todayStr,
      requests: Number(todayRow?.requests || 0),
      promptTokens: Number(todayRow?.promptTokens || 0),
      completionTokens: Number(todayRow?.completionTokens || 0),
    },
    totalRequests: Number(totalRow?.reqs || 0),
    totalPromptTokens: Number(totalRow?.pt || 0),
    totalCompletionTokens: Number(totalRow?.ct || 0),
  };
}

function mapCvFileRow(row: Record<string, unknown>): CvFileRecord {
  const slotRaw = String(row.slot || 'custom');
  const slot: CvFileRecord['slot'] =
    slotRaw === 'en' || slotRaw === 'tr' ? slotRaw : 'custom';
  return {
    id: Number(row.id),
    slot,
    label: String(row.label || ''),
    fileName: String(row.fileName || ''),
    storedName: String(row.storedName || ''),
    fileSize: Number(row.fileSize || 0),
    isDefault: Boolean(row.isDefault),
    createdAt: String(row.createdAt || ''),
  };
}

export function listCvFiles(database = getDb()): CvFileRecord[] {
  const rows = database
    .prepare('SELECT * FROM cv_files ORDER BY isDefault DESC, id DESC')
    .all() as Record<string, unknown>[];
  return rows.map(mapCvFileRow);
}

export function saveCvSlotFile(
  input: {
    slot: 'en' | 'tr' | 'custom';
    label: string;
    fileName: string;
    storedName: string;
    fileSize: number;
    isDefault?: boolean;
  },
  database = getDb()
): CvFileRecord {
  if (input.slot === 'en' || input.slot === 'tr') {
    const oldRows = database
      .prepare('SELECT * FROM cv_files WHERE slot = ?')
      .all(input.slot) as Record<string, unknown>[];
    for (const old of oldRows) {
      const oldPath = path.join(config.cvsDir, String(old.storedName || ''));
      if (old.storedName && fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch {
          // Ignore file removal error
        }
      }
    }
    database.prepare('DELETE FROM cv_files WHERE slot = ?').run(input.slot);
  }

  if (input.isDefault) {
    database.prepare('UPDATE cv_files SET isDefault = 0').run();
  }

  const res = database
    .prepare(
      `INSERT INTO cv_files (slot, label, fileName, storedName, fileSize, isDefault)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.slot,
      input.label,
      input.fileName,
      input.storedName,
      input.fileSize,
      input.isDefault || input.slot === 'en' ? 1 : 0
    );

  const row = database.prepare('SELECT * FROM cv_files WHERE id = ?').get(res.lastInsertRowid) as Record<
    string,
    unknown
  >;
  return mapCvFileRow(row);
}

export function setDefaultCvFile(id: number, database = getDb()): void {
  database.prepare('UPDATE cv_files SET isDefault = CASE WHEN id = ? THEN 1 ELSE 0 END').run(id);
}

export function deleteCvFile(id: number, database = getDb()): void {
  const row = database.prepare('SELECT * FROM cv_files WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (row?.storedName) {
    const fullPath = path.join(config.cvsDir, String(row.storedName));
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        // Ignore unlink error
      }
    }
  }
  database.prepare('DELETE FROM cv_files WHERE id = ?').run(id);
}

export function resolveCvFileForJob(
  language: 'tr' | 'en',
  preferredCvId?: number | null,
  database = getDb()
): { filePath: string; fileName: string; record: CvFileRecord } | null {
  const all = listCvFiles(database);
  if (all.length === 0) return null;

  const tryPick = (cand: CvFileRecord | undefined) => {
    if (!cand) return null;
    const fullPath = path.join(config.cvsDir, cand.storedName);
    if (!fs.existsSync(fullPath)) return null;
    return { filePath: fullPath, fileName: cand.fileName, record: cand };
  };

  if (preferredCvId) {
    const explicit = tryPick(all.find((c) => c.id === preferredCvId));
    if (explicit) return explicit;
  }

  const byLang = tryPick(all.find((c) => c.slot === language));
  if (byLang) return byLang;

  const byDefault = tryPick(all.find((c) => c.isDefault));
  if (byDefault) return byDefault;

  for (const item of all) {
    const hit = tryPick(item);
    if (hit) return hit;
  }

  return null;
}

function mapSavedDocumentRow(row: Record<string, unknown>): SavedAssistantDocument {
  return {
    id: Number(row.id),
    jobId: row.jobId !== null && row.jobId !== undefined ? Number(row.jobId) : null,
    docType: String(row.docType || 'cover_letter') as AssistantDocType,
    title: String(row.title || ''),
    company: String(row.company || ''),
    roleTitle: String(row.roleTitle || ''),
    language: String(row.language) === 'tr' ? 'tr' : 'en',
    content: String(row.content || ''),
    promptContext: String(row.promptContext || ''),
    createdAt: String(row.createdAt || ''),
    updatedAt: String(row.updatedAt || ''),
  };
}

export function saveAssistantDocument(
  input: {
    jobId?: number | null;
    docType: AssistantDocType;
    title: string;
    company?: string;
    roleTitle?: string;
    language: 'tr' | 'en';
    content: string;
    promptContext?: string;
  },
  database = getDb()
): SavedAssistantDocument {
  const res = database
    .prepare(
      `INSERT INTO saved_documents (jobId, docType, title, company, roleTitle, language, content, promptContext)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.jobId ?? null,
      input.docType,
      input.title,
      input.company || '',
      input.roleTitle || '',
      input.language,
      input.content,
      input.promptContext || ''
    );
  const row = database
    .prepare('SELECT * FROM saved_documents WHERE id = ?')
    .get(res.lastInsertRowid) as Record<string, unknown>;
  return mapSavedDocumentRow(row);
}

export function updateAssistantDocument(
  id: number,
  patch: Partial<Pick<SavedAssistantDocument, 'title' | 'content' | 'language' | 'jobId'>>,
  database = getDb()
): SavedAssistantDocument | null {
  const existing = getAssistantDocument(id, database);
  if (!existing) return null;
  const merged = { ...existing, ...patch };
  database
    .prepare(
      `UPDATE saved_documents
       SET title = ?, content = ?, language = ?, jobId = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
    .run(merged.title, merged.content, merged.language, merged.jobId ?? null, id);
  return getAssistantDocument(id, database);
}

export function getAssistantDocument(
  id: number,
  database = getDb()
): SavedAssistantDocument | null {
  const row = database
    .prepare('SELECT * FROM saved_documents WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapSavedDocumentRow(row) : null;
}

export function listAssistantDocuments(
  jobId?: number | null,
  database = getDb()
): SavedAssistantDocument[] {
  const rows =
    jobId !== undefined && jobId !== null
      ? (database
          .prepare('SELECT * FROM saved_documents WHERE jobId = ? ORDER BY updatedAt DESC, id DESC')
          .all(jobId) as Record<string, unknown>[])
      : (database
          .prepare('SELECT * FROM saved_documents ORDER BY updatedAt DESC, id DESC LIMIT 200')
          .all() as Record<string, unknown>[]);
  return rows.map(mapSavedDocumentRow);
}

export function deleteAssistantDocument(id: number, database = getDb()): void {
  database.prepare('DELETE FROM saved_documents WHERE id = ?').run(id);
}
