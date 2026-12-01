import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';

dotenv.config();

const dataDir = path.resolve(process.env.DATA_DIR || './data');
const browserProfileDir = path.join(dataDir, 'browser-profile');
const pdfDir = path.join(dataDir, 'pdfs');
const cvsDir = path.join(dataDir, 'cvs');
const screenshotDir = path.join(dataDir, 'screenshots');
const uploadsDir = path.join(dataDir, 'uploads');

for (const dir of [dataDir, browserProfileDir, pdfDir, cvsDir, screenshotDir, uploadsDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

function parseEnvAiProvider(
  raw: string | undefined
): 'mistral' | 'gemini' | 'openai_compatible' {
  const clean = (raw || '').trim().toLowerCase();
  if (clean === 'gemini') return 'gemini';
  if (clean === 'openai_compatible' || clean === 'openai') return 'openai_compatible';
  return 'mistral';
}

export const config = {
  port: Number(process.env.PORT || 3000),
  dataDir,
  dbPath: path.join(dataDir, 'bot.db'),
  browserProfileDir,
  pdfDir,
  cvsDir,
  screenshotDir,
  uploadsDir,
  obsidianBrainDir: (process.env.OBSIDIAN_BRAIN_DIR || '').trim(),
  aiProvider: parseEnvAiProvider(process.env.AI_PROVIDER),
  aiProviderExplicit: Boolean((process.env.AI_PROVIDER || '').trim()),
  mistralApiKey: process.env.MISTRAL_API_KEY || '',
  mistralBaseUrl: (process.env.MISTRAL_BASE_URL || 'https://api.mistral.ai/v1').replace(/\/+$/, ''),
  mistralFastModel: process.env.MISTRAL_FAST_MODEL || 'mistral-small-latest',
  mistralSmartModel: process.env.MISTRAL_SMART_MODEL || 'mistral-medium-latest',
  mistralEmbedModel: process.env.MISTRAL_EMBED_MODEL || 'mistral-embed',
  openaiBaseUrl: (process.env.OPENAI_BASE_URL || '').trim().replace(/\/+$/, ''),
  openaiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
  openaiFastModel: (process.env.OPENAI_FAST_MODEL || '').trim(),
  openaiSmartModel: (process.env.OPENAI_SMART_MODEL || '').trim(),
  openaiEmbedModel: (process.env.OPENAI_EMBED_MODEL || '').trim(),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  geminiEmbedModel: process.env.GEMINI_EMBED_MODEL || 'text-embedding-004',
  appPassword: process.env.APP_PASSWORD || '',
  headless: process.env.HEADLESS !== 'false',
  webhookSecret: process.env.WEBHOOK_SECRET || '',
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    notifyEmail: process.env.NOTIFY_EMAIL || '',
  },
};
