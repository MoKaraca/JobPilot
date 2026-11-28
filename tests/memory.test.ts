import { describe, expect, it } from 'vitest';
import { addMemory, getProfile, initDatabase, listMemories, updateProfile } from '../src/db/database.js';
import { cosineSimilarity, keywordScore, searchRelevantMemories } from '../src/brain/memory.js';

describe('Database & Semantic Memory', () => {
  it('initializes in-memory SQLite, updates profile, and retrieves relevant memories', async () => {
    const db = initDatabase(':memory:');
    const updated = updateProfile(
      {
        fullName: 'Emre Yılmaz',
        city: 'İstanbul',
        targetRoles: ['Backend Engineer', 'Full Stack Developer'],
      },
      db
    );
    expect(updated.fullName).toBe('Emre Yılmaz');
    expect(getProfile(db).targetRoles).toContain('Backend Engineer');

    addMemory(
      {
        category: 'project',
        title: 'High-Throughput Payment Gateway',
        content: 'Built a Node.js and PostgreSQL payment service handling 5k req/sec.',
        tags: ['nodejs', 'postgresql', 'backend'],
        embedding: null,
        source: 'test',
      },
      db
    );

    addMemory(
      {
        category: 'education',
        title: 'BSc Computer Engineering',
        content: 'Graduated from Istanbul Technical University.',
        tags: ['itu', 'degree'],
        embedding: null,
        source: 'test',
      },
      db
    );

    const all = listMemories(db);
    expect(all).toHaveLength(2);

    const results = await searchRelevantMemories('Node.js PostgreSQL backend service', 1, all);
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe('High-Throughput Payment Gateway');
  });

  it('computes cosine similarity and keyword score accurately', () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0);
    expect(
      keywordScore('typescript react', {
        id: 1,
        category: 'skill',
        title: 'Frontend Stack',
        content: 'Experienced with TypeScript and React.',
        tags: ['web'],
        embedding: null,
        source: 'test',
        createdAt: '',
      })
    ).toBeCloseTo(1);
  });
});
