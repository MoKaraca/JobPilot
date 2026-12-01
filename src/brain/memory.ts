import {
  addMemory,
  listMemories,
  MemoryItem,
  updateMemoryEmbedding,
} from '../db/database.js';
import { embedText, generateJson, isAiConfigured } from './ai.js';

import { foldTrAscii, normalizeTrLower } from '../scanners/utils.js';

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function keywordScore(query: string, item: MemoryItem): number {
  const words = normalizeTrLower(query)
    .split(/[^a-z0-9çğıöşü+#.]+/i)
    .filter((w) => w.length > 2);
  if (words.length === 0) return 0;
  const rawText = `${item.title} ${item.content} ${item.tags.join(' ')} ${item.category}`;
  const haystackNorm = normalizeTrLower(rawText);
  const haystackFolded = foldTrAscii(rawText);
  let hits = 0;
  for (const word of words) {
    const foldedWord = foldTrAscii(word);
    if (haystackNorm.includes(word) || haystackFolded.includes(foldedWord)) {
      hits++;
    }
  }
  return hits / words.length;
}

export async function saveMemoryWithEmbedding(
  input: Omit<MemoryItem, 'id' | 'createdAt' | 'embedding'>
): Promise<MemoryItem> {
  const embedding = await embedText(`${input.category}: ${input.title}\n${input.content}`);
  return addMemory({
    ...input,
    embedding,
  });
}

const queryEmbeddingCache = new Map<string, number[]>();
const MAX_EMBED_CACHE = 128;

async function getCachedQueryEmbedding(query: string): Promise<number[] | null> {
  const key = query.trim().slice(0, 1200).toLowerCase();
  if (!key) return null;
  const cached = queryEmbeddingCache.get(key);
  if (cached) return cached;
  const computed = await embedText(query);
  if (computed && computed.length > 0) {
    if (queryEmbeddingCache.size >= MAX_EMBED_CACHE) {
      const oldestKey = queryEmbeddingCache.keys().next().value;
      if (oldestKey !== undefined) queryEmbeddingCache.delete(oldestKey);
    }
    queryEmbeddingCache.set(key, computed);
  }
  return computed;
}

export async function searchRelevantMemories(
  query: string,
  topK = 8,
  memories = listMemories()
): Promise<MemoryItem[]> {
  if (memories.length === 0) return [];
  const queryEmbedding = await getCachedQueryEmbedding(query);

  const scored = memories.map((item) => {
    const sameDim =
      Boolean(queryEmbedding && item.embedding && queryEmbedding.length === item.embedding.length);
    const semantic = sameDim ? cosineSimilarity(queryEmbedding!, item.embedding!) : 0;
    const kw = keywordScore(query, item);
    const score = sameDim ? semantic * 0.75 + kw * 0.25 : kw;
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK).map((s) => s.item);
}

export async function reembedAllMemories(): Promise<{ updated: number; failed: number }> {
  const memories = listMemories();
  let updated = 0;
  let failed = 0;

  for (const mem of memories) {
    try {
      const emb = await embedText(`${mem.category}: ${mem.title}\n${mem.content}`);
      if (emb && emb.length > 0) {
        updateMemoryEmbedding(mem.id, emb);
        updated++;
      } else {
        failed++;
      }
      await new Promise((r) => setTimeout(r, 120));
    } catch {
      failed++;
    }
  }

  return { updated, failed };
}

interface ExtractedMemory {
  category: MemoryItem['category'];
  title: string;
  content: string;
  tags: string[];
}

export async function extractMemoriesFromConversation(userText: string): Promise<MemoryItem[]> {
  if (!isAiConfigured() || userText.trim().length < 25) return [];

  try {
    const extracted = await generateJson<{ memories: ExtractedMemory[] }>({
      tier: 'fast',
      systemInstruction: `You extract durable personal facts, career experiences, projects, skills, academic credentials, preferences, dealbreakers, and personal traits from a user's message.
Only extract concrete, true facts stated by the user. If there are no durable new facts worth remembering, return JSON {"memories": []}.`,
      prompt: `Extract any durable facts or career stories from this message as JSON {"memories": [{"category": "experience|project|education|skill|achievement|preference|qa_answer|personal", "title": "...", "content": "...", "tags": ["..."]}]}:\n\n${userText}`,
    });

    const saved: MemoryItem[] = [];
    for (const mem of extracted.memories || []) {
      if (!mem.title || !mem.content) continue;
      const item = await saveMemoryWithEmbedding({
        category: mem.category || 'personal',
        title: mem.title,
        content: mem.content,
        tags: mem.tags || [],
        source: 'chat_auto_extract',
      });
      saved.push(item);
    }
    return saved;
  } catch {
    return [];
  }
}
