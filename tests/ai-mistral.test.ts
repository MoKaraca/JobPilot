import fs from 'fs';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tempDataDir = await vi.hoisted(async () => {
  const os = await import('os');
  const path = await import('path');
  const dir = path.default.join(os.default.tmpdir(), `personal-bot-ai-test-${process.pid}-${Date.now()}`);
  process.env.DATA_DIR = dir;
  return dir;
});

import {
  embedText,
  generateJson,
  generateText,
  QuotaExceededError,
  testAiConnection,
} from '../src/brain/ai.js';
import { planRemainingFieldsWithAi, RichFormField } from '../src/automation/dom-engine.js';
import { addMemory, getAiUsageSummary, getDb, updateProfile } from '../src/db/database.js';

describe('Mistral AI Client & Retry Logic', () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.MISTRAL_API_KEY;
  const originalProvider = process.env.AI_PROVIDER;

  afterAll(() => {
    try {
      getDb().close();
    } catch {
      // Ignore if uninitialized
    }
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    process.env.AI_PROVIDER = 'mistral';
    process.env.MISTRAL_API_KEY = 'test-mistral-key-12345';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.MISTRAL_API_KEY;
    else process.env.MISTRAL_API_KEY = originalKey;
    if (originalProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = originalProvider;
    vi.restoreAllMocks();
  });

  it('calls Mistral chat completions with fast/smart model tiers and records token usage', async () => {
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer test-mistral-key-12345',
      });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: `Model:${body.model}` } }],
          usage: { prompt_tokens: 25, completion_tokens: 10 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const before = getAiUsageSummary();
    const fast = await generateText({ prompt: 'Hi', tier: 'fast' });
    const smart = await generateText({ prompt: 'Write CV', tier: 'smart' });

    expect(fast).toContain('mistral-small-latest');
    expect(smart).toContain('mistral-medium-latest');
    const after = getAiUsageSummary();
    expect(after.totalRequests - before.totalRequests).toBe(2);
    expect(after.totalPromptTokens - before.totalPromptTokens).toBe(50);
  });

  it('enforces JSON mode, strips code fences, and retries malformed JSON once', async () => {
    let call = 0;
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      call++;
      const body = JSON.parse(String(init?.body || '{}'));
      expect(body.response_format).toEqual({ type: 'json_object' });
      const allPromptText = body.messages.map((m: { content: string }) => m.content).join(' ');
      expect(allPromptText.toLowerCase()).toContain('json');

      const content =
        call === 1
          ? 'not valid json at all'
          : '```json\n{"matchScore": 88, "ok": true}\n```';

      return new Response(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const parsed = await generateJson<{ matchScore: number; ok: boolean }>({
      prompt: 'Evaluate fit',
      tier: 'fast',
    });

    expect(call).toBe(2);
    expect(parsed).toEqual({ matchScore: 88, ok: true });
  });

  it('retries HTTP 429 with Retry-After and throws QuotaExceededError after exhausting retries', async () => {
    let attempts = 0;
    globalThis.fetch = vi.fn(async () => {
      attempts++;
      if (attempts === 1) {
        return new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '0' },
        });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const okRes = await testAiConnection();
    expect(okRes.ok).toBe(true);
    expect(attempts).toBe(2);

    // Persistent 429 throws QuotaExceededError
    globalThis.fetch = vi.fn(async () => {
      return new Response('rate limit exceeded', {
        status: 429,
        headers: { 'Retry-After': '0' },
      });
    }) as unknown as typeof fetch;

    await expect(generateText({ prompt: 'Hello' })).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it('fetches mistral-embed embeddings cleanly', async () => {
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toContain('/embeddings');
      const body = JSON.parse(String(init?.body || '{}'));
      expect(body.model).toBe('mistral-embed');
      return new Response(
        JSON.stringify({
          data: [{ embedding: [0.1, 0.2, 0.3, 0.4] }],
          usage: { prompt_tokens: 8 },
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const vec = await embedText('Backend Node.js internship in Berlin');
    expect(vec).toEqual([0.1, 0.2, 0.3, 0.4]);
  });

  it('plans screening answers with short alias keys, includes all memories, coerces numerics/maxLength, and filters answered fields from unansweredRequired', async () => {
    updateProfile({
      fullName: 'Ada Demir',
      email: 'ada@yildiz.edu.tr',
      university: 'Yildiz Technical University',
      studyLevel: "Bachelor's 4th Year",
      expectedGraduation: 'June 2027',
      erasmusEligible: true,
      euWorkAuthorization: 'Eligible for EU Erasmus+ traineeship / student internship visa',
    });

    addMemory({
      category: 'education',
      title: 'YTU Computer Engineering Progress',
      content: '4th year student with 4 elective courses left before June 2027 graduation.',
      tags: ['ytu', 'graduation'],
      embedding: null,
      source: 'test',
    });
    addMemory({
      category: 'project',
      title: 'Hybrid SIEM Platform',
      content: 'Built a distributed SIEM ingesting syslog & Zeek telemetry with Python and Docker.',
      tags: ['siem', 'security'],
      embedding: null,
      source: 'test',
    });

    const urnSelectKey =
      'urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000001_select_work_permit';
    const urnNumericKey =
      'urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000002_text_courses_left';
    const urnTextKey =
      'urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000003_text_short_note';
    const optionalKey = 'optional_note';

    const fields: RichFormField[] = [
      {
        key: 'prefilled_email',
        tag: 'input',
        type: 'email',
        name: 'prefilled_email',
        id: 'prefilled_email',
        label: 'Email address',
        placeholder: '',
        required: true,
        selector: '#prefilled_email',
        currentValue: 'ada@yildiz.edu.tr',
      },
      {
        key: urnSelectKey,
        tag: 'select',
        type: 'select',
        name: urnSelectKey,
        id: 'sel1',
        label: '¿Tienes permiso de trabajo para España?',
        placeholder: '',
        required: true,
        selector: '#sel1',
        currentValue: '',
        options: [
          { label: 'Sí', value: 'Si' },
          { label: 'No', value: 'No' },
        ],
      },
      {
        key: urnNumericKey,
        tag: 'input',
        type: 'text',
        inputMode: 'numeric',
        maxLength: 4,
        name: urnNumericKey,
        id: 'num1',
        label: 'How many courses remain before graduation?',
        placeholder: '',
        required: true,
        selector: '#num1',
        currentValue: '',
      },
      {
        key: urnTextKey,
        tag: 'input',
        type: 'text',
        maxLength: 20,
        name: urnTextKey,
        id: 'txt1',
        label: 'Short availability note',
        placeholder: '',
        required: true,
        selector: '#txt1',
        currentValue: '',
      },
      {
        key: optionalKey,
        tag: 'input',
        type: 'text',
        name: optionalKey,
        id: 'opt1',
        label: 'Passport number (if known)',
        placeholder: '',
        required: false,
        selector: '#opt1',
        currentValue: '',
      },
    ];

    let capturedBody: {
      messages: Array<{ role: string; content: string }>;
    } | null = null;

    globalThis.fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  values: {
                    q1: 'No',
                    q2: '~4 courses left',
                    q3: 'Available from June 2027 via Erasmus+ traineeship',
                  },
                  unansweredRequired: [
                    { key: 'q3', label: 'Short availability note', reason: 'Should be filtered out since q3 got answered' },
                    { key: 'q4', label: 'Passport number (if known)', reason: 'Should be filtered out since optional' },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 35 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const result = await planRemainingFieldsWithAi({
      pageTitle: 'Cybersecurity Intern - Babel',
      pageTextSnippet: 'Preguntas adicionales para prácticas Erasmus+',
      fields,
      skipAlreadyFilled: true,
      isInternational: true,
      jobContext: { title: 'Cybersecurity Intern', company: 'Babel', location: 'Madrid, Spain' },
    });

    expect(capturedBody).not.toBeNull();
    const sysPrompt = capturedBody!.messages.find((m) => m.role === 'system')?.content || '';
    const userPrompt = capturedBody!.messages.find((m) => m.role === 'user')?.content || '';

    // All seeded memories present in system context
    expect(sysPrompt).toContain('YTU Computer Engineering Progress');
    expect(sysPrompt).toContain('Hybrid SIEM Platform');

    // Short alias keys used in prompt; prefilled_email skipped cleanly
    expect(userPrompt).toContain('"key": "q1"');
    expect(userPrompt).toContain('"key": "q2"');
    expect(userPrompt).not.toContain('urn:li:fsd_formElement');
    expect(userPrompt).not.toContain('prefilled_email');

    // Values mapped back to original URN keys, numeric extracted, maxLength clamped
    expect(result.values.prefilled_email).toBeUndefined();
    expect(result.values[urnSelectKey]).toBe('No');
    expect(result.values[urnNumericKey]).toBe('4');
    expect(result.values[urnTextKey].length).toBeLessThanOrEqual(20);
    expect(result.values[urnTextKey]).toBe('Available from June');

    // Both answered-alias and non-required field filtered out of unansweredRequired
    expect(result.unansweredRequired).toEqual([]);
  });
});
