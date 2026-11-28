import { describe, expect, it } from 'vitest';
import {
  buildEmployerOutputSystemPrompt,
  buildUserChatSystemPrompt,
  detectLanguageFromText,
} from '../src/brain/persona.js';
import { getProfile, initDatabase } from '../src/db/database.js';

describe('Persona & Language Detection', () => {
  it('detects Turkish vs English job postings reliably', () => {
    expect(
      detectLanguageFromText(
        'Yazılım Geliştirici - Aranan Nitelikler: İyi derecede İngilizce, İstanbul hibrit çalışma.'
      )
    ).toBe('tr');
    expect(
      detectLanguageFromText(
        'Senior Backend Engineer - Requirements: 5+ years of Node.js and cloud architecture.'
      )
    ).toBe('en');
  });

  it('enforces English for user chat and auto-matched language for employer output', () => {
    const db = initDatabase(':memory:');
    const profile = getProfile(db);

    const userPrompt = buildUserChatSystemPrompt({
      profile,
      memories: [],
      voiceSamples: [],
      mode: 'interview',
    });
    expect(userPrompt).toContain('Always communicate with the user in **English**');
    expect(userPrompt).toContain('NO FAKE ACTIONS');
    expect(userPrompt).toContain('INTERVIEW MODE ACTIVE');

    const trPrompt = buildEmployerOutputSystemPrompt({
      profile,
      memories: [],
      voiceSamples: [],
      targetLanguage: 'tr',
    });
    expect(trPrompt).toContain('Turkish (Türkçe)');
    expect(trPrompt).toContain('FACT-GUARDED STRICTNESS');
  });
});
