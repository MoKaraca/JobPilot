import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import pdfParse from 'pdf-parse';
import { applyToJobById, processAutoApplyQueue } from './automation/applier.js';
import { detectApplyStrategy } from './automation/ats-detector.js';
import { importBrowserCookies } from './automation/browser.js';
import { fillWebsiteForm } from './automation/universal-filler.js';
import { getActiveAiInfo, isAiConfigured, testAiConnection } from './brain/ai.js';
import {
  generateAssistantDocument,
  getAssistantContextPreview,
  saveAndOptionallyAttachDocument,
} from './brain/assistant.js';
import { handleUserChat, ingestResumeOrBio } from './brain/interviewer.js';
import { reembedAllMemories, saveMemoryWithEmbedding } from './brain/memory.js';
import { getObsidianSyncStatus, syncObsidianBrain } from './brain/obsidian-sync.js';
import { tailorApplicationForJob } from './brain/tailor.js';
import { config } from './config.js';
import {
  addVoiceSample,
  AssistantDocType,
  AutomationSettings,
  deleteAlignedCompany,
  deleteAssistantDocument,
  deleteCvFile,
  deleteMemory,
  deleteVoiceSample,
  getAiUsageSummary,
  getAutomationSettings,
  getJob,
  getProfile,
  initDatabase,
  listAlignedCompanies,
  listAlignedCompaniesGrouped,
  listApplications,
  listApplicationsForJob,
  listAssistantDocuments,
  listChatMessages,
  listCvFiles,
  listJobs,
  listJobsByAge,
  listMemories,
  listNotifications,
  listScanRuns,
  listVoiceSamples,
  markNotificationsRead,
  pruneExpiredJobs,
  saveCvSlotFile,
  setDefaultCvFile,
  updateAssistantDocument,
  updateAutomationSettings,
  updateJob,
  updateProfile,
} from './db/database.js';
import { runJobScan, scorePendingJobs } from './scanners/index.js';
import { sendAlert } from './services/notifier.js';
import { refreshScheduler, runFullAutonomousCycle } from './services/scheduler.js';

initDatabase(config.dbPath);
{
  const bootSettings = getAutomationSettings();
  pruneExpiredJobs(Math.max(1, bootSettings.jobRetentionDays || 7), undefined, {
    highMatchRetentionDays: Math.max(7, bootSettings.highMatchRetentionDays || 30),
  });
}
syncObsidianBrain({ force: true, embedMemories: false }).catch((err) => {
  console.error('Initial Obsidian Brain sync warning:', err);
});
refreshScheduler();

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

const upload = multer({ dest: config.uploadsDir });
const activeTokens = new Set<string>();

function createPersistentAuthToken(password: string): string {
  const issuedAt = Math.floor(Date.now() / 1000);
  const sig = crypto
    .createHmac('sha256', `${password}::${config.dbPath}`)
    .update(`v1:${issuedAt}`)
    .digest('hex');
  return `v1.${issuedAt}.${sig}`;
}

function isValidAuthToken(token: string): boolean {
  if (!token) return false;
  if (activeTokens.has(token)) return true;
  if (!config.appPassword || config.appPassword === 'change_me_to_a_strong_password') {
    return true;
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const issuedAt = Number(parts[1]);
  if (!Number.isFinite(issuedAt) || issuedAt <= 0) return false;
  // 90-day stateless HMAC validity so container restarts do not log user out
  if (Math.floor(Date.now() / 1000) - issuedAt > 60 * 60 * 24 * 90) return false;
  const expected = crypto
    .createHmac('sha256', `${config.appPassword}::${config.dbPath}`)
    .update(`v1:${issuedAt}`)
    .digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(parts[2], 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

function sanitizeSettingsForClient(settings: AutomationSettings) {
  const aiInfo = getActiveAiInfo();
  const hasSettingsMistral = Boolean(settings.mistralApiKey.trim());
  const mistralApiKeyMasked = hasSettingsMistral
    ? `••••${settings.mistralApiKey.slice(-4)}`
    : aiInfo.provider === 'mistral' && aiInfo.keySource === 'env'
      ? 'Configured via .env'
      : '';
  const hasCustomKey = Boolean(settings.customApiKey.trim());
  const customApiKeyMasked = hasCustomKey ? `••••${settings.customApiKey.slice(-4)}` : '';
  const hasGeminiKey = Boolean(
    settings.geminiApiKey.trim() ||
      (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'your_gemini_api_key_here')
  );
  const geminiApiKeyMasked = settings.geminiApiKey.trim()
    ? `••••${settings.geminiApiKey.slice(-4)}`
    : hasGeminiKey
      ? 'Configured via .env'
      : '';

  return {
    ...settings,
    mistralApiKey: '',
    hasMistralKey: hasSettingsMistral || (aiInfo.provider === 'mistral' && aiInfo.configured),
    mistralApiKeySource: aiInfo.keySource,
    mistralApiKeyMasked,
    customApiKey: '',
    hasCustomApiKey: hasCustomKey,
    customApiKeyMasked,
    geminiApiKey: '',
    hasGeminiKey,
    geminiApiKeyMasked,
    smtpPass: settings.smtpPass ? '••••••••' : '',
    hasSmtpPass: Boolean(settings.smtpPass),
  };
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!config.appPassword || config.appPassword === 'change_me_to_a_strong_password') {
    next();
    return;
  }
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  if (isValidAuthToken(token) || isValidAuthToken(queryToken)) {
    next();
    return;
  }
  res.status(401).json({ error: 'Unauthorized. Please log in.' });
}

function requireWebhookSecret(req: Request, res: Response, next: NextFunction): void {
  if (!config.webhookSecret) {
    next();
    return;
  }
  const provided = req.headers['x-webhook-secret'] || req.query.secret;
  if (provided === config.webhookSecret) {
    next();
    return;
  }
  res.status(401).json({ error: 'Invalid webhook secret.' });
}

app.get('/api/health', (_req, res) => {
  const aiConfigured = isAiConfigured();
  res.json({
    ok: true,
    aiConfigured,
    geminiConfigured: aiConfigured,
    aiInfo: getActiveAiInfo(),
    aiUsage: getAiUsageSummary(),
    obsidianBrain: getObsidianSyncStatus(),
    cvCount: listCvFiles().length,
    authRequired: Boolean(
      config.appPassword && config.appPassword !== 'change_me_to_a_strong_password'
    ),
  });
});

app.post('/api/auth/login', (req, res) => {
  const { password } = req.body as { password?: string };
  if (!config.appPassword || config.appPassword === 'change_me_to_a_strong_password') {
    const token = crypto.randomBytes(24).toString('hex');
    activeTokens.add(token);
    res.json({ token });
    return;
  }
  if (password !== config.appPassword) {
    res.status(401).json({ error: 'Incorrect password.' });
    return;
  }
  const token = createPersistentAuthToken(config.appPassword);
  activeTokens.add(token);
  res.json({ token });
});

app.post('/api/ai/test', requireAuth, async (_req, res) => {
  const result = await testAiConnection();
  res.json({
    ...result,
    aiInfo: getActiveAiInfo(),
    aiUsage: getAiUsageSummary(),
  });
});

// Static file serving for audit screenshots, generated PDFs, and static CV files
app.use('/files/screenshots', requireAuth, express.static(config.screenshotDir));
app.use('/files/pdfs', requireAuth, express.static(config.pdfDir));
app.use('/files/cvs', requireAuth, express.static(config.cvsDir));

// Static Master CV Files Management (EN / TR / Custom) & Obsidian Brain Sync
app.get('/api/cvs', requireAuth, (_req, res) => {
  res.json({ cvs: listCvFiles() });
});

app.post('/api/cvs/upload', requireAuth, upload.single('file'), (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'PDF file is required.' });
      return;
    }
    const rawSlot = String(req.body?.slot || 'en').toLowerCase();
    const slot: 'en' | 'tr' | 'custom' =
      rawSlot === 'tr' ? 'tr' : rawSlot === 'custom' ? 'custom' : 'en';
    const origName = (req.file.originalname || `cv-${slot}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!origName.toLowerCase().endsWith('.pdf')) {
      fs.unlinkSync(req.file.path);
      res.status(400).json({ error: 'Only PDF CV files are supported.' });
      return;
    }
    const label =
      String(req.body?.label || '').trim() ||
      (slot === 'en' ? 'English CV (EN)' : slot === 'tr' ? 'Turkish CV (TR)' : origName);
    const storedName = `${slot}-${Date.now()}-${origName}`;
    const destPath = path.join(config.cvsDir, storedName);
    fs.copyFileSync(req.file.path, destPath);
    const stat = fs.statSync(destPath);
    fs.unlinkSync(req.file.path);

    const saved = saveCvSlotFile({
      slot,
      label,
      fileName: req.file.originalname || origName,
      storedName,
      fileSize: stat.size,
      isDefault: req.body?.isDefault === 'true' || listCvFiles().length === 0,
    });
    res.json({ cv: saved, cvs: listCvFiles() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/cvs/:id/default', requireAuth, (req, res) => {
  setDefaultCvFile(Number(req.params.id));
  res.json({ ok: true, cvs: listCvFiles() });
});

app.delete('/api/cvs/:id', requireAuth, (req, res) => {
  deleteCvFile(Number(req.params.id));
  res.json({ ok: true, cvs: listCvFiles() });
});

app.get('/api/brain/status', requireAuth, (_req, res) => {
  res.json({ status: getObsidianSyncStatus() });
});

app.post('/api/brain/sync', requireAuth, async (_req, res) => {
  try {
    const status = await syncObsidianBrain({ force: true, embedMemories: isAiConfigured() });
    res.json({
      ok: true,
      status,
      profile: getProfile(),
      memories: listMemories(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Career-Writing Assistant Studio + Chat & Interview
app.post('/api/assistant/context', requireAuth, async (req, res) => {
  try {
    const { jobId, customJobText, queryText } = req.body as {
      jobId?: number | null;
      customJobText?: string;
      queryText?: string;
    };
    const preview = await getAssistantContextPreview({
      jobId: jobId ? Number(jobId) : null,
      customJobText,
      queryText,
    });
    res.json(preview);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/assistant/generate', requireAuth, async (req, res) => {
  try {
    const body = req.body as {
      docType?: AssistantDocType;
      jobId?: number | null;
      customCompany?: string;
      customRole?: string;
      customJobDescription?: string;
      applicationQuestions?: string;
      extraInstructions?: string;
      language?: 'auto' | 'en' | 'tr';
      previousDraft?: string;
      refinementFeedback?: string;
    };
    const result = await generateAssistantDocument({
      docType: body.docType || 'cover_letter',
      jobId: body.jobId ? Number(body.jobId) : null,
      customCompany: body.customCompany,
      customRole: body.customRole,
      customJobDescription: body.customJobDescription,
      applicationQuestions: body.applicationQuestions,
      extraInstructions: body.extraInstructions,
      language: body.language || 'auto',
      previousDraft: body.previousDraft,
      refinementFeedback: body.refinementFeedback,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/assistant/documents', requireAuth, (req, res) => {
  const jobIdParam = req.query.jobId;
  const jobId =
    typeof jobIdParam === 'string' && jobIdParam.trim() !== '' ? Number(jobIdParam) : undefined;
  res.json({ documents: listAssistantDocuments(Number.isFinite(jobId) ? jobId : undefined) });
});

app.post('/api/assistant/documents', requireAuth, async (req, res) => {
  try {
    const body = req.body as {
      jobId?: number | null;
      docType?: AssistantDocType;
      title?: string;
      company?: string;
      roleTitle?: string;
      language?: 'tr' | 'en';
      content?: string;
      promptContext?: string;
      attachToJob?: boolean;
    };
    if (!body.content?.trim()) {
      res.status(400).json({ error: 'Document content is required.' });
      return;
    }
    const saved = await saveAndOptionallyAttachDocument({
      jobId: body.jobId ? Number(body.jobId) : null,
      docType: body.docType || 'cover_letter',
      title: (body.title || 'Saved Application Document').trim(),
      company: body.company || '',
      roleTitle: body.roleTitle || '',
      language: body.language === 'tr' ? 'tr' : 'en',
      content: body.content.trim(),
      promptContext: body.promptContext || '',
      attachToJob: Boolean(body.attachToJob),
    });
    res.json({
      ...saved,
      documents: listAssistantDocuments(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.put('/api/assistant/documents/:id', requireAuth, (req, res) => {
  const updated = updateAssistantDocument(Number(req.params.id), req.body);
  if (!updated) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  res.json({ document: updated, documents: listAssistantDocuments() });
});

app.delete('/api/assistant/documents/:id', requireAuth, (req, res) => {
  deleteAssistantDocument(Number(req.params.id));
  res.json({ ok: true, documents: listAssistantDocuments() });
});

// Chat & Interview
app.get('/api/chat', requireAuth, (_req, res) => {
  res.json({ messages: listChatMessages(80) });
});

app.post('/api/chat', requireAuth, async (req, res) => {
  try {
    const { message, mode } = req.body as { message?: string; mode?: 'chat' | 'interview' };
    if (!message?.trim()) {
      res.status(400).json({ error: 'Message is required.' });
      return;
    }
    const result = await handleUserChat({ message: message.trim(), mode });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Profile & CV Import
app.get('/api/profile', requireAuth, (_req, res) => {
  res.json({ profile: getProfile() });
});

app.put('/api/profile', requireAuth, (req, res) => {
  const updated = updateProfile(req.body);
  res.json({ profile: updated });
});

app.post('/api/profile/import-text', requireAuth, async (req, res) => {
  try {
    const { text } = req.body as { text?: string };
    if (!text?.trim()) {
      res.status(400).json({ error: 'Text is required.' });
      return;
    }
    const result = await ingestResumeOrBio(text);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/profile/import-pdf', requireAuth, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'PDF file is required.' });
      return;
    }
    const buffer = fs.readFileSync(req.file.path);
    const parsed = await pdfParse(buffer);
    fs.unlinkSync(req.file.path);
    const result = await ingestResumeOrBio(parsed.text);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Memories
app.get('/api/memories', requireAuth, (_req, res) => {
  res.json({ memories: listMemories() });
});

app.post('/api/memories', requireAuth, async (req, res) => {
  try {
    const { category, title, content, tags } = req.body;
    if (!title || !content) {
      res.status(400).json({ error: 'Title and content are required.' });
      return;
    }
    const item = await saveMemoryWithEmbedding({
      category: category || 'personal',
      title,
      content,
      tags: Array.isArray(tags) ? tags : [],
      source: 'manual',
    });
    res.json({ memory: item });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/memories/reembed', requireAuth, async (_req, res) => {
  try {
    const result = await reembedAllMemories();
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete('/api/memories/:id', requireAuth, (req, res) => {
  deleteMemory(Number(req.params.id));
  res.json({ ok: true });
});

// Voice Samples
app.get('/api/voice-samples', requireAuth, (_req, res) => {
  res.json({ samples: listVoiceSamples() });
});

app.post('/api/voice-samples', requireAuth, (req, res) => {
  const { context, sampleText } = req.body as { context?: string; sampleText?: string };
  if (!sampleText?.trim()) {
    res.status(400).json({ error: 'sampleText is required.' });
    return;
  }
  const sample = addVoiceSample(context || 'General', sampleText.trim());
  res.json({ sample });
});

app.delete('/api/voice-samples/:id', requireAuth, (req, res) => {
  deleteVoiceSample(Number(req.params.id));
  res.json({ ok: true });
});

// Jobs, Scans & Applications (side-effect-free GET!)
app.get('/api/jobs', requireAuth, (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const settings = getAutomationSettings();
  const internshipOnly = settings.internshipOnly;
  const searchScope = settings.internationalInternshipsEnabled ? settings.searchScope : 'domestic';
  const buckets = listJobsByAge(undefined, internshipOnly, searchScope);
  res.json({
    jobs: listJobs(status, undefined, internshipOnly, searchScope),
    newJobs24h: buckets.newJobs24h,
    mainJobs: buckets.mainJobs,
    appliedJobs: buckets.appliedJobs,
    needsAttentionJobs: buckets.needsAttentionJobs,
    autoApplyReadyJobs: buckets.autoApplyReadyJobs,
    prunedCount: 0,
    internshipOnly,
    searchScope,
  });
});

app.post('/api/jobs/prune', requireAuth, (_req, res) => {
  const settings = getAutomationSettings();
  const retention = Math.max(1, settings.jobRetentionDays || 7);
  const highRetention = Math.max(retention, settings.highMatchRetentionDays || 30);
  const prunedCount = pruneExpiredJobs(retention, undefined, {
    highMatchRetentionDays: highRetention,
  });
  res.json({ ok: true, prunedCount });
});

app.get('/api/scans', requireAuth, (_req, res) => {
  res.json({ scans: listScanRuns(15) });
});

app.get('/api/aligned-companies', requireAuth, (_req, res) => {
  res.json({
    entries: listAlignedCompanies(),
    grouped: listAlignedCompaniesGrouped(),
  });
});

app.delete('/api/aligned-companies/:id', requireAuth, (req, res) => {
  deleteAlignedCompany(Number(req.params.id));
  res.json({ ok: true });
});

app.post('/api/jobs/scan', requireAuth, async (req, res) => {
  try {
    const allowBrowser = req.body?.allowBrowser !== false;
    const result = await runJobScan({ allowBrowser });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/jobs/score-pending', requireAuth, async (req, res) => {
  try {
    const limit = Number(req.body?.limit || 200);
    const result = await scorePendingJobs(Number.isFinite(limit) ? limit : 200);
    if (result.error) {
      res.status(400).json({ error: result.error, ...result });
      return;
    }
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/jobs/apply-queue', requireAuth, async (_req, res) => {
  try {
    const result = await processAutoApplyQueue(true);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/jobs/:id/tailor', requireAuth, async (req, res) => {
  try {
    const job = getJob(Number(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const result = await tailorApplicationForJob(job);
    res.json({
      ...result,
      resumeFileName: result.resumePdfPath ? path.basename(result.resumePdfPath) : '',
      coverLetterFileName: result.coverLetterPdfPath ? path.basename(result.coverLetterPdfPath) : '',
      job: getJob(job.id),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/jobs/:id/apply', requireAuth, async (req, res) => {
  try {
    const { autoSubmit = true, dryRun = false } = req.body as {
      autoSubmit?: boolean;
      dryRun?: boolean;
    };
    const result = await applyToJobById(Number(req.params.id), dryRun ? false : autoSubmit);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/jobs/:id/answer-and-retry', requireAuth, async (req, res) => {
  try {
    const jobId = Number(req.params.id);
    const job = getJob(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const { answers = [], autoSubmit = true } = req.body as {
      answers?: Array<{ label: string; answer: string }>;
      autoSubmit?: boolean;
    };

    for (const item of answers) {
      const lbl = (item.label || '').trim();
      const ans = (item.answer || '').trim();
      if (!lbl || !ans) continue;
      await saveMemoryWithEmbedding({
        category: 'qa_answer',
        title: lbl,
        content: ans,
        tags: ['qa', 'application_answer'],
        source: 'qa_recovery',
      });
    }

    updateJob(jobId, { missingQuestions: [] });
    const result = await applyToJobById(jobId, autoSubmit);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/jobs/:id/applications', requireAuth, (req, res) => {
  res.json({ applications: listApplicationsForJob(Number(req.params.id)) });
});

app.patch('/api/jobs/:id', requireAuth, (req, res) => {
  const updated = updateJob(Number(req.params.id), req.body);
  if (!updated) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  res.json({ job: updated });
});

// On-demand Universal Website Form Filler
app.post('/api/fill-url', requireAuth, async (req, res) => {
  try {
    const { url, instructions, autoSubmit = false } = req.body as {
      url?: string;
      instructions?: string;
      autoSubmit?: boolean;
    };
    if (!url?.trim()) {
      res.status(400).json({ error: 'URL is required.' });
      return;
    }
    const detected = detectApplyStrategy(url.trim());
    const targetUrl =
      detected.strategy === 'lever' || detected.strategy === 'ashby'
        ? detected.resolvedApplyUrl
        : url.trim();
    const log = await fillWebsiteForm({
      url: targetUrl,
      instructions,
      autoSubmit,
    });
    res.json({ application: log, detectedStrategy: detected.strategy });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/applications', requireAuth, (_req, res) => {
  res.json({ applications: listApplications() });
});

// Automation Settings & Notifications
app.get('/api/settings', requireAuth, (_req, res) => {
  res.json({ settings: sanitizeSettingsForClient(getAutomationSettings()) });
});

app.put('/api/settings', requireAuth, (req, res) => {
  const body = req.body as Partial<AutomationSettings> & {
    clearMistralKey?: boolean;
    clearCustomApiKey?: boolean;
    clearGeminiKey?: boolean;
    clearSmtpPass?: boolean;
    hasMistralKey?: unknown;
    mistralApiKeySource?: unknown;
    mistralApiKeyMasked?: unknown;
    hasCustomApiKey?: unknown;
    customApiKeyMasked?: unknown;
    hasGeminiKey?: unknown;
    geminiApiKeyMasked?: unknown;
    hasSmtpPass?: unknown;
  };
  const patch: Partial<AutomationSettings> = { ...body };

  // Strip UI-only helper metadata
  for (const k of [
    'hasMistralKey',
    'mistralApiKeySource',
    'mistralApiKeyMasked',
    'hasCustomApiKey',
    'customApiKeyMasked',
    'hasGeminiKey',
    'geminiApiKeyMasked',
    'hasSmtpPass',
    'clearMistralKey',
    'clearCustomApiKey',
    'clearGeminiKey',
    'clearSmtpPass',
  ]) {
    delete (patch as Record<string, unknown>)[k];
  }

  if (body.clearMistralKey) {
    patch.mistralApiKey = '';
  } else if (
    typeof patch.mistralApiKey === 'string' &&
    (!patch.mistralApiKey.trim() || patch.mistralApiKey.startsWith('••••'))
  ) {
    delete patch.mistralApiKey;
  }

  if (body.clearCustomApiKey) {
    patch.customApiKey = '';
  } else if (
    typeof patch.customApiKey === 'string' &&
    (!patch.customApiKey.trim() || patch.customApiKey.startsWith('••••'))
  ) {
    delete patch.customApiKey;
  }

  if (body.clearGeminiKey) {
    patch.geminiApiKey = '';
  } else if (
    typeof patch.geminiApiKey === 'string' &&
    (!patch.geminiApiKey.trim() || patch.geminiApiKey.startsWith('••••'))
  ) {
    delete patch.geminiApiKey;
  }

  if (body.clearSmtpPass) {
    patch.smtpPass = '';
  } else if (
    typeof patch.smtpPass === 'string' &&
    (!patch.smtpPass.trim() || patch.smtpPass.startsWith('••••'))
  ) {
    delete patch.smtpPass;
  }

  // Keep searchScope and internationalInternshipsEnabled in sync
  if (patch.searchScope === 'domestic') {
    patch.internationalInternshipsEnabled = false;
  } else if (patch.internationalInternshipsEnabled === false && !patch.searchScope) {
    patch.searchScope = 'domestic';
  }

  const settings = updateAutomationSettings(patch);
  if (patch.obsidianBrainDir !== undefined) {
    syncObsidianBrain({ force: true, embedMemories: false }).catch(() => {});
  }
  refreshScheduler();
  res.json({ settings: sanitizeSettingsForClient(settings) });
});

app.post('/api/settings/toggle-international', requireAuth, (req, res) => {
  const { enabled, searchScope, internshipOnly } = req.body as {
    enabled?: boolean;
    searchScope?: 'domestic' | 'international' | 'both';
    internshipOnly?: boolean;
  };
  const current = getAutomationSettings();
  const nextEnabled = typeof enabled === 'boolean' ? enabled : !current.internationalInternshipsEnabled;
  const patch: Partial<AutomationSettings> = {
    internationalInternshipsEnabled: nextEnabled,
    searchScope: searchScope || (nextEnabled ? (current.searchScope === 'domestic' ? 'both' : current.searchScope) : 'domestic'),
  };
  if (typeof internshipOnly === 'boolean') {
    patch.internshipOnly = internshipOnly;
  } else if (nextEnabled && current.internshipOnly === false && searchScope === 'international') {
    patch.internshipOnly = true;
  }
  const updated = updateAutomationSettings(patch);
  refreshScheduler();
  res.json({ settings: sanitizeSettingsForClient(updated) });
});

app.post('/api/settings/test-email', requireAuth, async (_req, res) => {
  try {
    await sendAlert({
      type: 'info',
      title: 'Test Email from JobPilot',
      message: 'Your SMTP email configuration is working properly!',
      sendEmail: true,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/browser/linkedin-cookie', requireAuth, async (req, res) => {
  try {
    const { liAt } = req.body as { liAt?: string };
    const cleanLiAt = liAt?.trim().replace(/^["']|["']$/g, '') || '';
    if (!cleanLiAt) {
      res.status(400).json({ error: 'li_at cookie value is required.' });
      return;
    }

    const { CHROME_USER_AGENT, getPersistentBrowser } = await import('./automation/browser.js');
    const verifyRes = await fetch('https://www.linkedin.com/feed/', {
      redirect: 'manual',
      headers: {
        'User-Agent': CHROME_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
        Cookie: `li_at=${cleanLiAt}`,
      },
    });
    const setCookies = verifyRes.headers.getSetCookie?.() || [];
    const rejected = setCookies.some((c) => /^li_at=["']?delete me/i.test(c));
    if (rejected || verifyRes.status >= 400) {
      res.status(400).json({
        error:
          verifyRes.status === 429
            ? 'LinkedIn temporarily rate-limited this IP (HTTP 429). Wait a few minutes and try saving again.'
            : 'LinkedIn rejected this li_at cookie (expired or invalidated). Refresh linkedin.com in Chrome, copy a fresh li_at cookie, and try again.',
      });
      return;
    }

    const ctx = await getPersistentBrowser();
    await ctx.clearCookies({ domain: /linkedin\.com$/ });
    const count = await importBrowserCookies([
      {
        name: 'li_at',
        value: cleanLiAt,
        domain: '.www.linkedin.com',
        path: '/',
        expires: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 180,
        httpOnly: true,
        secure: true,
        sameSite: 'None',
      },
    ]);
    res.json({ ok: true, imported: count });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/notifications', requireAuth, (_req, res) => {
  res.json({ notifications: listNotifications() });
});

app.post('/api/notifications/read', requireAuth, (_req, res) => {
  markNotificationsRead();
  res.json({ ok: true });
});

// Optional Webhook Endpoints
app.post('/api/webhooks/run-cycle', requireWebhookSecret, async (_req, res) => {
  const result = await runFullAutonomousCycle();
  res.json(result);
});

app.post('/api/webhooks/fill-url', requireWebhookSecret, async (req, res) => {
  const { url, instructions, autoSubmit = false } = req.body as {
    url: string;
    instructions?: string;
    autoSubmit?: boolean;
  };
  const log = await fillWebsiteForm({ url, instructions, autoSubmit });
  res.json({ application: log });
});

// Serve built React frontend in production
const webDistDir = path.resolve(process.cwd(), 'dist/web');
if (fs.existsSync(webDistDir)) {
  app.use(express.static(webDistDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDistDir, 'index.html'));
  });
}

app.listen(config.port, '0.0.0.0', () => {
  console.log(`JobPilot running on http://0.0.0.0:${config.port}`);
});
