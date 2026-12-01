export type Tab =
  | 'dashboard'
  | 'jobs'
  | 'companies'
  | 'brain'
  | 'chat'
  | 'fill'
  | 'settings';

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

export interface Profile {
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
}

export interface MemoryItem {
  id: number;
  category: string;
  title: string;
  content: string;
  tags: string[];
  source: string;
}

export interface VoiceSample {
  id: number;
  context: string;
  sampleText: string;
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

export interface ObsidianSyncStatus {
  available: boolean;
  brainDir: string;
  lastSyncedAt: string | null;
  syncedNotes: string[];
  blockedPrivateNotes: string[];
  holdGuardrails: string[];
  styleRules?: string[];
  memoriesSynced: number;
}

export interface MissingQuestion {
  label: string;
  reason: string;
}

export interface JobRecord {
  id: number;
  source: string;
  title: string;
  company: string;
  location: string;
  workMode: string;
  language: string;
  url: string;
  description: string;
  matchScore: number;
  matchSummary: string;
  missingSkills: string[];
  status: string;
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
  starred?: boolean;
  selectedCvId?: number | null;
  createdAt?: string;
  updatedAt?: string;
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

export interface JobsApiResponse {
  jobs: JobRecord[];
  newJobs24h?: JobRecord[];
  mainJobs?: JobRecord[];
  appliedJobs?: JobRecord[];
  needsAttentionJobs?: JobRecord[];
  autoApplyReadyJobs?: JobRecord[];
}

export interface ApplicationLog {
  id: number;
  jobId: number | null;
  targetUrl: string;
  status: string;
  filledFields: Record<string, string>;
  beforeScreenshot: string;
  afterScreenshot: string;
  notes: string;
  strategy: string;
  stepsLog: string[];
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
  excludedKeywords?: string[];
  customCareerUrls: string[];
  obsidianBrainDir?: string;
  emailEnabled: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  notifyEmail: string;
  aiProvider: 'mistral' | 'gemini' | 'openai_compatible';
  mistralApiKey: string;
  mistralFastModel: string;
  mistralSmartModel: string;
  mistralEmbedModel: string;
  hasMistralKey?: boolean;
  mistralApiKeySource?: 'settings' | 'env' | 'none';
  mistralApiKeyMasked?: string;
  customApiBaseUrl: string;
  customApiKey: string;
  customFastModel: string;
  customSmartModel: string;
  customEmbedModel: string;
  hasCustomApiKey?: boolean;
  customApiKeyMasked?: string;
  geminiApiKey: string;
  geminiModel: string;
  hasGeminiKey?: boolean;
  geminiApiKeyMasked?: string;
  hasSmtpPass?: boolean;
  internationalInternshipsEnabled: boolean;
  searchScope: 'domestic' | 'international' | 'both';
  internshipOnly: boolean;
  targetCountries: string[];
  atsCompanySlugs: string[];
  linkedinEasyApplyOnly: boolean;
  emailAutoApplyEnabled: boolean;
  autoApplyMode: 'ats_only' | 'all';
  frictionlessAutoApplyOnly?: boolean;
  jobRetentionDays: number;
  highMatchRetentionDays?: number;
  domScanCron?: string;
}

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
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
  droppedNonIntern?: number;
  droppedQuery?: number;
  droppedLocation?: number;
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

export interface HealthPayload {
  ok: boolean;
  aiConfigured: boolean;
  authRequired: boolean;
  cvCount?: number;
  obsidianBrain?: ObsidianSyncStatus;
  aiInfo?: {
    provider: 'mistral' | 'gemini' | 'openai_compatible';
    configured: boolean;
    fastModel: string;
    smartModel: string;
    embedModel: string;
    keySource: string;
  };
  aiUsage?: {
    today: { date: string; requests: number; promptTokens: number; completionTokens: number };
    totalRequests: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
  };
}

export function parseUtcTimestamp(ts?: string): number | null {
  if (!ts) return null;
  const iso = ts.includes('T') ? (ts.endsWith('Z') ? ts : `${ts}Z`) : `${ts.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

export function formatDurationShort(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, mins)}m`;
}

export function formatAgeAndRemaining(
  createdAt?: string,
  retentionDays = 7
): {
  ageLabel: string;
  movesInLabel: string;
  expiresInLabel: string;
} {
  const createdMs = parseUtcTimestamp(createdAt);
  if (createdMs === null) {
    return { ageLabel: 'Unknown', movesInLabel: '', expiresInLabel: '' };
  }
  const ageMs = Math.max(0, Date.now() - createdMs);
  const dayMs = 24 * 60 * 60 * 1000;
  const movesInMs = Math.max(0, dayMs - ageMs);
  const expiresInMs = Math.max(0, retentionDays * dayMs - ageMs);
  return {
    ageLabel: `${formatDurationShort(ageMs)} ago`,
    movesInLabel: movesInMs > 0 ? `Moves in ${formatDurationShort(movesInMs)}` : 'Ready for Main List',
    expiresInLabel: expiresInMs > 0 ? `Expires in ${formatDurationShort(expiresInMs)}` : 'Expiring soon',
  };
}

export function getStrategyMeta(strategy: ApplyStrategy): {
  label: string;
  autoReady: boolean;
  badgeClass: string;
} {
  switch (strategy) {
    case 'greenhouse':
      return {
        label: 'Greenhouse ATS',
        autoReady: true,
        badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
      };
    case 'lever':
      return {
        label: 'Lever ATS',
        autoReady: true,
        badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
      };
    case 'ashby':
      return {
        label: 'Ashby ATS',
        autoReady: true,
        badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
      };
    case 'smartrecruiters':
      return {
        label: 'SmartRecruiters',
        autoReady: true,
        badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
      };
    case 'workable':
      return {
        label: 'Workable ATS',
        autoReady: true,
        badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
      };
    case 'linkedin_easy_apply':
      return {
        label: 'LinkedIn Easy Apply',
        autoReady: true,
        badgeClass: 'bg-zinc-800/80 text-zinc-200 border-white/15',
      };
    case 'email':
      return {
        label: 'Direct Email',
        autoReady: true,
        badgeClass: 'bg-zinc-800/80 text-zinc-200 border-white/15',
      };
    default:
      return {
        label: 'Web Form',
        autoReady: false,
        badgeClass: 'bg-zinc-900 text-zinc-400 border-white/[0.07]',
      };
  }
}
