import { GoogleGenAI } from '@google/genai';
import { config } from '../config.js';
import { getAutomationSettings, recordAiUsage } from '../db/database.js';

let geminiClient: GoogleGenAI | null = null;
let cachedGeminiKey = '';

export class QuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

export class AiAuthOrConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiAuthOrConfigError';
  }
}

export function isQuotaError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('402') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('insufficient balance')
  );
}

export function isAuthOrConfigError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('invalid api key') ||
    msg.includes('invalid_api_key') ||
    msg.includes('unauthorized') ||
    msg.includes('not configured')
  );
}

function rethrowIfQuota(err: unknown): never {
  if (isAuthOrConfigError(err)) {
    throw new AiAuthOrConfigError(err instanceof Error ? err.message : String(err));
  }
  if (isQuotaError(err)) {
    throw new QuotaExceededError(err instanceof Error ? err.message : String(err));
  }
  throw err;
}

export interface ActiveAiInfo {
  provider: 'mistral' | 'gemini' | 'openai_compatible';
  configured: boolean;
  fastModel: string;
  smartModel: string;
  embedModel: string;
  keySource: 'settings' | 'env' | 'none';
  apiKey: string;
  baseUrl: string;
}

function isLocalEndpoint(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|host\.docker\.internal|10\.|192\.168\.|100\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(
    url.trim()
  );
}

export function formatMissingAiConfigError(provider: ActiveAiInfo['provider']): string {
  if (provider === 'openai_compatible') {
    return 'OpenAI-compatible API is not configured. Set Base URL, Fast Model, and API Key in Settings → AI Provider or in your .env file.';
  }
  if (provider === 'gemini') {
    return 'GEMINI_API_KEY is not configured. Add it in Settings → AI Provider or in your .env file.';
  }
  return 'MISTRAL_API_KEY is not configured. Add it in Settings → AI Provider or in your .env file.';
}

export function resolveActiveAiConfig(): ActiveAiInfo {
  let settings: ReturnType<typeof getAutomationSettings> | null = null;
  try {
    settings = getAutomationSettings();
  } catch {
    settings = null;
  }

  let provider: ActiveAiInfo['provider'] = settings?.aiProvider || config.aiProvider;
  const mistralPlaceholder = 'your_mistral_api_key_here';
  const geminiPlaceholder = 'your_gemini_api_key_here';
  const hasAnyMistral = Boolean(
    (settings?.mistralApiKey && settings.mistralApiKey.trim() !== mistralPlaceholder) ||
      (process.env.MISTRAL_API_KEY && process.env.MISTRAL_API_KEY.trim() !== mistralPlaceholder)
  );
  if (provider === 'mistral' && !hasAnyMistral) {
    if (config.aiProviderExplicit && config.aiProvider !== 'mistral') {
      provider = config.aiProvider;
    } else if ((process.env.OPENAI_BASE_URL || settings?.customApiBaseUrl || '').trim()) {
      provider = 'openai_compatible';
    } else if (
      process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY.trim() !== geminiPlaceholder
    ) {
      provider = 'gemini';
    }
  }

  if (provider === 'gemini') {
    const settingsKey = (settings?.geminiApiKey || '').trim();
    const envKey = (process.env.GEMINI_API_KEY || config.geminiApiKey || '').trim();
    const validSettings = settingsKey && settingsKey !== geminiPlaceholder ? settingsKey : '';
    const validEnv = envKey && envKey !== geminiPlaceholder ? envKey : '';
    const activeKey = validSettings || validEnv;
    const model = (settings?.geminiModel || '').trim() || config.geminiModel || 'gemini-2.5-flash';
    return {
      provider: 'gemini',
      configured: Boolean(activeKey),
      fastModel: model,
      smartModel: model,
      embedModel: config.geminiEmbedModel || 'text-embedding-004',
      keySource: validSettings ? 'settings' : validEnv ? 'env' : 'none',
      apiKey: activeKey,
      baseUrl: '',
    };
  }

  if (provider === 'openai_compatible') {
    const baseUrl = (
      settings?.customApiBaseUrl ||
      process.env.OPENAI_BASE_URL ||
      config.openaiBaseUrl ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    const settingsKey = (settings?.customApiKey || '').trim();
    const envKey = (process.env.OPENAI_API_KEY || config.openaiApiKey || '').trim();
    const activeKey = settingsKey || envKey;
    const fastModel = (
      settings?.customFastModel ||
      process.env.OPENAI_FAST_MODEL ||
      config.openaiFastModel ||
      ''
    ).trim();
    const smartModel =
      (
        settings?.customSmartModel ||
        process.env.OPENAI_SMART_MODEL ||
        config.openaiSmartModel ||
        ''
      ).trim() || fastModel;
    const embedModel = (
      settings?.customEmbedModel ||
      process.env.OPENAI_EMBED_MODEL ||
      config.openaiEmbedModel ||
      ''
    ).trim();
    const keyOptional = Boolean(baseUrl && isLocalEndpoint(baseUrl));
    return {
      provider: 'openai_compatible',
      configured: Boolean(baseUrl && fastModel && (activeKey || keyOptional)),
      fastModel,
      smartModel,
      embedModel,
      keySource: settingsKey ? 'settings' : envKey ? 'env' : 'none',
      apiKey: activeKey,
      baseUrl,
    };
  }

  const settingsKey = (settings?.mistralApiKey || '').trim();
  const envKey = (process.env.MISTRAL_API_KEY || config.mistralApiKey || '').trim();

  const validSettingsKey = settingsKey && settingsKey !== mistralPlaceholder ? settingsKey : '';
  const validEnvKey = envKey && envKey !== mistralPlaceholder ? envKey : '';
  const activeKey = validSettingsKey || validEnvKey;
  const keySource: ActiveAiInfo['keySource'] = validSettingsKey
    ? 'settings'
    : validEnvKey
      ? 'env'
      : 'none';

  return {
    provider: 'mistral',
    configured: Boolean(activeKey),
    fastModel: settings?.mistralFastModel || config.mistralFastModel || 'mistral-small-latest',
    smartModel: settings?.mistralSmartModel || config.mistralSmartModel || 'mistral-medium-latest',
    embedModel: settings?.mistralEmbedModel || config.mistralEmbedModel || 'mistral-embed',
    keySource,
    apiKey: activeKey,
    baseUrl: (process.env.MISTRAL_BASE_URL || config.mistralBaseUrl || 'https://api.mistral.ai/v1').replace(
      /\/+$/,
      ''
    ),
  };
}

export function getActiveAiInfo(): Omit<ActiveAiInfo, 'apiKey' | 'baseUrl'> {
  const info = resolveActiveAiConfig();
  return {
    provider: info.provider,
    configured: info.configured,
    fastModel: info.fastModel,
    smartModel: info.smartModel,
    embedModel: info.embedModel,
    keySource: info.keySource,
  };
}

export function isAiConfigured(): boolean {
  return resolveActiveAiConfig().configured;
}

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured.');
  }
  if (!geminiClient || cachedGeminiKey !== apiKey) {
    geminiClient = new GoogleGenAI({ apiKey });
    cachedGeminiKey = apiKey;
  }
  return geminiClient;
}

function parseRetryDelayMs(res: Response, attempt: number): number {
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter !== null) {
    const secs = Number(retryAfter);
    if (!Number.isNaN(secs) && secs >= 0) {
      return Math.min(10000, Math.round(secs * 1000));
    }
  }
  const backoff = [1200, 3000, 6000];
  return backoff[Math.min(attempt, backoff.length - 1)];
}

async function mistralFetchWithRetry(
  url: string,
  apiKey: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const maxAttempts = 3;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45000),
      });

      if (res.ok) {
        return (await res.json()) as Record<string, unknown>;
      }

      const errText = await res.text().catch(() => '');
      const statusMsg = `AI API HTTP ${res.status}: ${errText.slice(0, 300)}`;

      if (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504) {
        lastError =
          res.status === 429 ? new QuotaExceededError(statusMsg) : new Error(statusMsg);
        if (attempt < maxAttempts - 1) {
          const delayMs = parseRetryDelayMs(res, attempt);
          if (delayMs > 0) {
            await new Promise((r) => setTimeout(r, delayMs));
          }
          continue;
        }
        throw lastError;
      }

      if (res.status === 401 || res.status === 403 || isAuthOrConfigError(statusMsg)) {
        throw new AiAuthOrConfigError(statusMsg);
      }

      if (res.status === 402 || isQuotaError(statusMsg)) {
        throw new QuotaExceededError(statusMsg);
      }

      throw new Error(statusMsg);
    } catch (err) {
      if (err instanceof AiAuthOrConfigError) {
        throw err;
      }
      if (err instanceof QuotaExceededError) {
        if (attempt >= maxAttempts - 1) throw err;
        lastError = err;
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = err instanceof Error ? err : new Error(msg);
        const transientNetwork = /ECONNRESET|ETIMEDOUT|fetch failed|network|abort/i.test(msg);
        if (transientNetwork && attempt < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          continue;
        }
        throw lastError;
      }
    }
  }

  throw lastError || new Error('Mistral API request failed after retries.');
}

function recordUsageSafe(promptTokens: number, completionTokens: number): void {
  try {
    recordAiUsage(promptTokens, completionTokens);
  } catch {
    // Ignore DB tracking failure in stateless unit tests
  }
}

export async function generateText(options: {
  systemInstruction?: string;
  prompt: string;
  temperature?: number;
  tier?: 'fast' | 'smart';
  maxTokens?: number;
}): Promise<string> {
  const aiInfo = resolveActiveAiConfig();
  if (!aiInfo.configured) {
    throw new Error(formatMissingAiConfigError(aiInfo.provider));
  }

  const model = options.tier === 'fast' ? aiInfo.fastModel : aiInfo.smartModel;

  if (aiInfo.provider === 'gemini') {
    const ai = getGeminiClient(aiInfo.apiKey);
    try {
      const response = await ai.models.generateContent({
        model,
        contents: options.prompt,
        config: {
          systemInstruction: options.systemInstruction,
          temperature: options.temperature ?? 0.6,
        },
      });
      return (response.text || '').trim();
    } catch (err) {
      rethrowIfQuota(err);
    }
  }

  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  if (options.systemInstruction?.trim()) {
    messages.push({ role: 'system', content: options.systemInstruction.trim() });
  }
  messages.push({ role: 'user', content: options.prompt });

  const data = await mistralFetchWithRetry(`${aiInfo.baseUrl}/chat/completions`, aiInfo.apiKey, {
    model,
    messages,
    temperature: options.temperature ?? 0.6,
    ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
  });

  const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
  const content = choices?.[0]?.message?.content || '';
  const usage = data.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
  recordUsageSafe(Number(usage?.prompt_tokens || 0), Number(usage?.completion_tokens || 0));

  return String(content).trim();
}

export function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenceStripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (fenceStripped.startsWith('{') || fenceStripped.startsWith('[')) {
    return fenceStripped;
  }

  const firstBrace = fenceStripped.indexOf('{');
  const lastBrace = fenceStripped.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return fenceStripped.slice(firstBrace, lastBrace + 1);
  }

  return fenceStripped;
}

export async function generateJson<T>(options: {
  systemInstruction?: string;
  prompt: string;
  temperature?: number;
  tier?: 'fast' | 'smart';
}): Promise<T> {
  const aiInfo = resolveActiveAiConfig();
  if (!aiInfo.configured) {
    throw new Error(formatMissingAiConfigError(aiInfo.provider));
  }

  const model = options.tier === 'fast' ? aiInfo.fastModel : aiInfo.smartModel;

  if (aiInfo.provider === 'gemini') {
    const ai = getGeminiClient(aiInfo.apiKey);
    try {
      const response = await ai.models.generateContent({
        model,
        contents: options.prompt,
        config: {
          systemInstruction: options.systemInstruction,
          temperature: options.temperature ?? 0.2,
          responseMimeType: 'application/json',
        },
      });
      const cleaned = extractJsonString(response.text || '{}');
      return JSON.parse(cleaned) as T;
    } catch (err) {
      rethrowIfQuota(err);
    }
  }

  // Mistral requires the word "JSON" in system or user prompt when using response_format: json_object
  const hasJsonWord =
    /json/i.test(options.systemInstruction || '') || /json/i.test(options.prompt);
  const sysText = options.systemInstruction?.trim()
    ? hasJsonWord
      ? options.systemInstruction.trim()
      : `${options.systemInstruction.trim()}\nRespond with a valid JSON object.`
    : hasJsonWord
      ? undefined
      : 'Respond strictly with a valid JSON object.';

  const runMistralJsonCall = async (extraHint?: string, omitResponseFormat = false): Promise<string> => {
    const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
    if (sysText) {
      messages.push({ role: 'system', content: sysText });
    }
    messages.push({
      role: 'user',
      content: extraHint ? `${options.prompt}\n\n${extraHint}` : options.prompt,
    });

    const reqBody: Record<string, unknown> = {
      model,
      messages,
      temperature: options.temperature ?? 0.15,
    };
    if (!omitResponseFormat) {
      reqBody.response_format = { type: 'json_object' };
    }

    let data: Record<string, unknown>;
    try {
      data = await mistralFetchWithRetry(`${aiInfo.baseUrl}/chat/completions`, aiInfo.apiKey, reqBody);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!omitResponseFormat && aiInfo.provider === 'openai_compatible' && msg.includes('HTTP 400')) {
        return runMistralJsonCall(extraHint, true);
      }
      throw err;
    }

    const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
    const content = choices?.[0]?.message?.content || '{}';
    const usage = data.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
    recordUsageSafe(Number(usage?.prompt_tokens || 0), Number(usage?.completion_tokens || 0));
    return String(content);
  };

  const firstRaw = await runMistralJsonCall();
  try {
    return JSON.parse(extractJsonString(firstRaw)) as T;
  } catch {
    const secondRaw = await runMistralJsonCall(
      'Your previous response was not valid JSON. Return ONLY valid raw JSON with no markdown or commentary.'
    );
    return JSON.parse(extractJsonString(secondRaw)) as T;
  }
}

export async function embedText(text: string): Promise<number[] | null> {
  const aiInfo = resolveActiveAiConfig();
  if (!aiInfo.configured || !text.trim()) {
    return null;
  }

  if (aiInfo.provider === 'gemini') {
    try {
      const ai = getGeminiClient(aiInfo.apiKey);
      const res = await ai.models.embedContent({
        model: aiInfo.embedModel,
        contents: text.slice(0, 8000),
      });
      const values = res.embeddings?.[0]?.values;
      return Array.isArray(values) ? values : null;
    } catch (err) {
      if (isQuotaError(err)) {
        throw new QuotaExceededError(err instanceof Error ? err.message : String(err));
      }
      return null;
    }
  }

  if (!aiInfo.embedModel.trim()) {
    return null;
  }

  try {
    const data = await mistralFetchWithRetry(`${aiInfo.baseUrl}/embeddings`, aiInfo.apiKey, {
      model: aiInfo.embedModel,
      input: [text.slice(0, 8000)],
    });
    const rows = data.data as Array<{ embedding?: number[] }> | undefined;
    const vec = rows?.[0]?.embedding;
    const usage = data.usage as { prompt_tokens?: number } | undefined;
    recordUsageSafe(Number(usage?.prompt_tokens || 0), 0);
    return Array.isArray(vec) ? vec : null;
  } catch (err) {
    if (err instanceof QuotaExceededError) throw err;
    return null;
  }
}

export async function testAiConnection(): Promise<{
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  reply?: string;
  error?: string;
}> {
  const info = resolveActiveAiConfig();
  const started = Date.now();
  if (!info.configured) {
    return {
      ok: false,
      provider: info.provider,
      model: info.fastModel,
      latencyMs: Date.now() - started,
      error: formatMissingAiConfigError(info.provider),
    };
  }
  try {
    const reply = await generateText({
      prompt: 'Reply with exactly: OK',
      temperature: 0,
      tier: 'fast',
      maxTokens: 16,
    });
    return {
      ok: true,
      provider: info.provider,
      model: info.fastModel,
      latencyMs: Date.now() - started,
      reply,
    };
  } catch (err) {
    return {
      ok: false,
      provider: info.provider,
      model: info.fastModel,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
