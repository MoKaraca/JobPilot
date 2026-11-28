import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';

dotenv.config();

const dataDir = path.resolve(process.env.DATA_DIR || './data');
const browserProfileDir = path.join(dataDir, 'browser-profile');
const screenshotDir = path.join(dataDir, 'screenshots');

for (const dir of [dataDir, browserProfileDir, screenshotDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

const parsedPoll = Number(process.env.POLL_INTERVAL_MINUTES || 15);

export const config = {
  port: Number(process.env.PORT || 3001),
  dataDir,
  dbPath: path.join(dataDir, 'sahibinden.db'),
  browserProfileDir,
  screenshotDir,
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
  appPassword: process.env.APP_PASSWORD || '',
  headless: process.env.HEADLESS !== 'false',
  defaultPollIntervalMinutes: Number.isFinite(parsedPoll) && parsedPoll >= 1 ? parsedPoll : 15,
};
