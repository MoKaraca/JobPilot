import fs from 'fs';
import path from 'path';
import { config } from '../config.js';
import {
  addMemory,
  DatabaseSyncInstance,
  getAutomationSettings,
  getDb,
  getProfile,
  listMemories,
  MemoryItem,
  updateMemoryContent,
  updateProfile,
  UserProfile,
} from '../db/database.js';
import { embedText, isAiConfigured } from './ai.js';

export interface ParsedBrainNote {
  fileName: string;
  privacy: string;
  type: string;
  category: string;
  status: string;
  publishable: boolean | null;
  aiScaffolding: string;
  tags: string[];
  updated: string;
  title: string;
  aiBrief: string;
  body: string;
}

export interface ObsidianSyncStatus {
  available: boolean;
  brainDir: string;
  lastSyncedAt: string | null;
  syncedNotes: string[];
  blockedPrivateNotes: string[];
  holdGuardrails: string[];
  styleRules: string[];
  memoriesSynced: number;
}

interface BrainMemorySpec {
  category: MemoryItem['category'];
  title: string;
  content: string;
  tags: string[];
}

let cachedHoldGuardrails: string[] = [];
let cachedBrainStyleRules: string[] = [];
let lastSyncState: ObsidianSyncStatus = {
  available: false,
  brainDir: config.obsidianBrainDir,
  lastSyncedAt: null,
  syncedNotes: [],
  blockedPrivateNotes: [],
  holdGuardrails: [],
  styleRules: [],
  memoriesSynced: 0,
};
let lastSyncSignature = '';

function normalizeRelPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function extractFrontmatterBlock(normalized: string): { fm: string; body: string } {
  if (!normalized.startsWith('---\n')) {
    return { fm: '', body: normalized };
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { fm: '', body: normalized };
  }
  return {
    fm: normalized.slice(4, endIdx),
    body: normalized.slice(endIdx + 5).trim(),
  };
}

export function stripObsidianMarkdown(text: string): string {
  return text
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, '$1')
    .replace(/\[\[([^\]#]+)#([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*]\s+\[[ xX]\]\s*/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function extractAiBrief(body: string): string {
  const normalized = body.replace(/\r\n/g, '\n');
  const [beforeWorkspace] = normalized.split(/<!--\s*WORKSPACE\s*-->/i);
  const briefMatch = beforeWorkspace.match(/(?:^|\n)##\s+AI Brief\s*\n([\s\S]*)$/i);

  let section = '';
  if (briefMatch) {
    const afterHeading = briefMatch[1];
    const nextHeadingIdx = afterHeading.search(/\n##\s+/);
    section = nextHeadingIdx === -1 ? afterHeading : afterHeading.slice(0, nextHeadingIdx);
  } else {
    section = beforeWorkspace
      .split('\n')
      .filter((line) => {
        const trimmed = line.trim();
        return (
          trimmed !== '' &&
          !trimmed.startsWith('# ') &&
          !trimmed.startsWith('Back to hub:') &&
          !trimmed.startsWith('>')
        );
      })
      .join('\n');
  }

  return section
    .split('\n')
    .map((line) => stripObsidianMarkdown(line))
    .filter((line) => line.length > 0 && !/^workspace\s*&\s*decision\s*log$/i.test(line))
    .join('\n');
}

export function parseFrontmatterNote(fileName: string, raw: string): ParsedBrainNote {
  const normalized = raw.replace(/\r\n/g, '\n');
  const relPath = normalizeRelPath(fileName);
  let privacy = 'internal';
  let type = '';
  let category = '';
  let status = '';
  let publishable: boolean | null = null;
  let aiScaffolding = '';
  let updated = '';
  const tags: string[] = [];

  const { fm, body } = extractFrontmatterBlock(normalized);

  if (fm) {
    const privacyMatch = fm.match(/^privacy:\s*(.+)$/m);
    if (privacyMatch) privacy = privacyMatch[1].trim().toLowerCase();

    const typeMatch = fm.match(/^type:\s*(.+)$/m);
    if (typeMatch) type = typeMatch[1].trim().toLowerCase();

    const categoryMatch = fm.match(/^category:\s*(.+)$/m);
    if (categoryMatch) category = categoryMatch[1].trim().toLowerCase();

    const statusMatch = fm.match(/^status:\s*(.+)$/m);
    if (statusMatch) status = statusMatch[1].trim().toLowerCase();

    const publishableMatch = fm.match(/^publishable:\s*(true|false)\b/im);
    if (publishableMatch) publishable = publishableMatch[1].toLowerCase() === 'true';

    const scaffoldingMatch = fm.match(/^ai_scaffolding:\s*(.+)$/m);
    if (scaffoldingMatch) aiScaffolding = scaffoldingMatch[1].trim().toLowerCase();

    const updatedMatch = fm.match(/^updated:\s*(.+)$/m);
    if (updatedMatch) updated = updatedMatch[1].trim();

    const inlineTagsMatch = fm.match(/^tags:\s*\[([^\]]*)\]/m);
    if (inlineTagsMatch) {
      for (const t of inlineTagsMatch[1].split(',')) {
        const clean = t.trim().toLowerCase();
        if (clean) tags.push(clean);
      }
    }
    for (const m of fm.matchAll(/^\s*-\s+(.+)$/gm)) {
      const clean = m[1].trim().toLowerCase();
      if (clean && !tags.includes(clean)) tags.push(clean);
    }
  }

  const headingMatch = body.match(/^#\s+(.+)$/m);
  const rawTitle = headingMatch
    ? headingMatch[1]
    : path.posix.basename(relPath, '.md').replace(/[-_]+/g, ' ');
  const title = stripObsidianMarkdown(rawTitle);
  const aiBrief = extractAiBrief(body);

  return {
    fileName: relPath,
    privacy,
    type,
    category,
    status,
    publishable,
    aiScaffolding,
    tags,
    updated,
    title,
    aiBrief,
    body,
  };
}

export function isStrictlyPrivateNote(filePath: string, rawContent?: string): boolean {
  const normalized = normalizeRelPath(filePath).toLowerCase();
  if (normalized.startsWith('private/') || normalized.includes('/private/')) {
    return true;
  }

  const baseName = path.posix.basename(normalized);
  if (
    baseName.startsWith('01-') ||
    baseName.startsWith('09-') ||
    baseName.startsWith('10-') ||
    baseName.includes('private-context') ||
    baseName.includes('pipeline-log') ||
    baseName.includes('credentials') ||
    baseName.includes('secret') ||
    baseName.includes('iskur')
  ) {
    return true;
  }

  if (rawContent) {
    const normalizedRaw = rawContent.replace(/\r\n/g, '\n');
    const { fm } = extractFrontmatterBlock(normalizedRaw);
    const scope = fm || normalizedRaw.slice(0, 600);
    const privacyMatch = scope.match(/^privacy:\s*(.+)$/m);
    if (privacyMatch) {
      const val = privacyMatch[1].trim().toLowerCase();
      if (val === 'strictly-private' || val === 'private') {
        return true;
      }
    }
    if (/^private:\s*true\b/im.test(scope)) {
      return true;
    }
  }

  return false;
}

export function collectBrainMarkdownFiles(brainDir: string): string[] {
  const results: string[] = [];

  function walk(currentDir: string, prefix: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, rel);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        results.push(rel);
      }
    }
  }

  walk(brainDir, '');
  return results.sort();
}

export function extractHoldGuardrailsFromMarkdown(body: string): string[] {
  const headings: string[] = [];
  const sections = body.split(/^##\s+/m).slice(1);
  for (const sec of sections) {
    const lines = sec.split('\n');
    const title = (lines[0] || '').replace(/^\d+\.\s*/, '').trim();
    const stageLine = lines.find((l) => /\*\*Stage|\*\*Status|status:/i.test(l)) || '';
    const cleanStage = stageLine
      .replace(/^-\s*\*\*(?:Stage|Status)[^:]*:\*\*\s*/i, '')
      .replace(/\*\*/g, '')
      .trim();
    if (title) {
      headings.push(
        cleanStage
          ? `${title}: ${cleanStage.slice(0, 200)} (DO NOT claim as completed/shipped)`
          : `${title} (In-progress / Hold — DO NOT claim as completed)`
      );
    }
  }
  return headings;
}

function buildHoldGuardrailFromNote(parsed: ParsedBrainNote): string {
  if (parsed.type === 'project-archive') {
    const snippet = parsed.aiBrief.replace(/\n+/g, '; ').replace(/\s+/g, ' ').trim().slice(0, 220);
    return `${parsed.title}${snippet ? `: ${snippet}` : ''} (Coursework / Archive — do NOT inflate as flagship shipped systems)`;
  }
  const compactBrief = parsed.aiBrief.replace(/\n+/g, '; ').replace(/\s+/g, ' ').trim();
  const statusTag = parsed.status || 'hold';
  const snippet = compactBrief ? `: ${compactBrief.slice(0, 220)}` : '';
  return `${parsed.title} [${statusTag}]${snippet} (publishable: false — DO NOT claim as completed/shipped)`;
}

function inferCategoryFromNote(
  parsed: ParsedBrainNote,
  sectionHeading = ''
): MemoryItem['category'] {
  const validCategories: MemoryItem['category'][] = [
    'experience',
    'project',
    'education',
    'skill',
    'achievement',
    'preference',
    'qa_answer',
    'personal',
  ];
  if (validCategories.includes(parsed.category as MemoryItem['category'])) {
    return parsed.category as MemoryItem['category'];
  }
  const hay = `${parsed.fileName} ${parsed.type} ${parsed.tags.join(' ')} ${sectionHeading}`.toLowerCase();
  if (/(academ|educat|universit|degree|course|transcript|erasmus|okul|egitim|eğitim)/.test(hay)) {
    return 'education';
  }
  if (/(certificat|award|achiev|honor|competition|ctf|sertifika|başarı)/.test(hay)) {
    return 'achievement';
  }
  if (/(skill|stack|tool|tech|yetkinlik)/.test(hay)) {
    return 'skill';
  }
  if (/(experienc|intern|work|employ|leadership|community|coordinator|deneyim|staj)/.test(hay)) {
    return 'experience';
  }
  if (/(project|proje|repo|build)/.test(hay)) {
    return 'project';
  }
  if (/(target|goal|prefer|career|roadmap|hedef)/.test(hay)) {
    return 'preference';
  }
  return 'experience';
}

function extractMarkdownSections(body: string): Array<{ heading: string; content: string }> {
  const normalized = body.replace(/\r\n/g, '\n');
  const [beforeWorkspace] = normalized.split(/<!--\s*WORKSPACE\s*-->/i);
  const rawSections = beforeWorkspace.split(/^##\s+/m);
  const out: Array<{ heading: string; content: string }> = [];

  for (let i = 1; i < rawSections.length; i++) {
    const block = rawSections[i];
    const nlIdx = block.indexOf('\n');
    const rawHeading = (nlIdx === -1 ? block : block.slice(0, nlIdx))
      .replace(/^\d+\.\s*/, '')
      .trim();
    const rest = nlIdx === -1 ? '' : block.slice(nlIdx + 1);
    const cleanedLines = rest
      .split('\n')
      .filter((line) => {
        const t = line.trim();
        // Skip markdown table separator rows and callout headers
        if (!t || /^\|[\s:-]+\|$/.test(t) || /^> \[!/.test(t) || t === '---') return false;
        return true;
      })
      .map((line) => stripObsidianMarkdown(line.replace(/^>\s*/, '')))
      .filter(Boolean);

    const heading = stripObsidianMarkdown(rawHeading);
    const content = cleanedLines.join(' ').replace(/\s+/g, ' ').trim();
    if (heading && content) {
      out.push({ heading, content: content.slice(0, 1200) });
    }
  }
  return out;
}

function extractStyleRulesFromNote(parsed: ParsedBrainNote): string[] {
  const rules: string[] = [];
  const lines = parsed.body.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!/^([-*]|\d+\.)\s+/.test(trimmed)) continue;
    if (
      /(communication style|voice|tone|fluff|clich|concise|formality|natural|sentence|direct|robotic|external writing)/i.test(
        trimmed
      )
    ) {
      const cleaned = stripObsidianMarkdown(trimmed.replace(/^([-*]|\d+\.)\s+/, ''));
      if (cleaned.length >= 15 && cleaned.length <= 320) {
        rules.push(cleaned);
      }
    }
  }
  return rules;
}

function parseCoreNoteIntoMemoriesAndProfile(
  note: ParsedBrainNote,
  currentProfile: UserProfile
): {
  memories: BrainMemorySpec[];
  profilePatch: Partial<UserProfile>;
  styleRules: string[];
} {
  const memories: BrainMemorySpec[] = [];
  const profilePatch: Partial<UserProfile> = {};
  const styleRules: string[] = [];
  const base = path.posix.basename(note.fileName).toLowerCase();
  const isStyleOrRulesNote =
    base === 'ai-rules.md' ||
    base.includes('voice') ||
    base.includes('writing-style') ||
    note.tags.some((t) => t === 'voice' || t === 'ai-rules' || t === 'writing-style');

  if (isStyleOrRulesNote) {
    styleRules.push(...extractStyleRulesFromNote(note));
    return { memories, profilePatch, styleRules };
  }

  // Opportunistically fill blank profile fields from structured markdown notes (never overwrite user-entered values)
  if (!currentProfile.linkedinUrl) {
    const liMatch = note.body.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[^\s`)|]+/i);
    if (liMatch) profilePatch.linkedinUrl = liMatch[0];
  }
  if (!currentProfile.githubUrl) {
    const ghMatch = note.body.match(/https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+/i);
    if (ghMatch) profilePatch.githubUrl = ghMatch[0];
  }

  const cleanBody = stripObsidianMarkdown(note.body);
  if (!currentProfile.gpa) {
    const gpaMatch = cleanBody.match(/(?:CGPA|GPA|GNO)[^:\n]{0,25}:\s*([0-9]+\.[0-9]+(?:\s*\/\s*[0-9.]+)?)/i);
    if (gpaMatch) profilePatch.gpa = gpaMatch[1].trim();
  }
  if (!currentProfile.university) {
    const uniHeading = note.body.match(/^###\s+([^\n(—–-]*University[^\n(—–-]*|[^\n(—–-]*Üniversitesi[^\n(—–-]*)/im);
    if (uniHeading) profilePatch.university = stripObsidianMarkdown(uniHeading[1]).trim();
  }

  const isPeopleNote = base === 'people.md' || note.tags.includes('people') || note.tags.includes('network');
  const sections = extractMarkdownSections(note.body);

  if (sections.length === 0) {
    if (!isPeopleNote && note.aiBrief) {
      memories.push({
        category: inferCategoryFromNote(note),
        title: note.title,
        content: note.aiBrief.replace(/\n+/g, ' ').slice(0, 1200),
        tags: note.tags.filter((t) => t !== 'core').slice(0, 8),
      });
    }
    return { memories, profilePatch, styleRules };
  }

  for (const sec of sections) {
    // Skip meta-audit / launch queue / interpersonal contact directories
    if (/(discrepancy audit|launch queue|post queue|advisors|mentors|teammates|contacts)/i.test(sec.heading)) {
      continue;
    }
    if (isPeopleNote && !/(leadership|community|organization|competition|experience|club)/i.test(sec.heading)) {
      continue;
    }

    const category = inferCategoryFromNote(note, sec.heading);
    memories.push({
      category,
      title: `${note.title} — ${sec.heading}`,
      content: sec.content,
      tags: note.tags.filter((t) => t !== 'core').slice(0, 8),
    });
  }

  return { memories, profilePatch, styleRules };
}

function buildProjectOrGenericMemory(parsed: ParsedBrainNote): BrainMemorySpec | null {
  let content = parsed.aiBrief.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!content) return null;
  if (parsed.aiScaffolding === 'mixed' || parsed.aiScaffolding === 'heavy') {
    content += ` (AI scaffolding: ${parsed.aiScaffolding} — verify implementation details before deep technical claims.)`;
  }
  const category = parsed.type === 'project' || parsed.fileName.startsWith('projects/')
    ? 'project'
    : inferCategoryFromNote(parsed);
  const tags = parsed.tags.filter((t) => t !== 'project' && t !== 'core').slice(0, 8);
  return {
    category,
    title: parsed.title,
    content: content.slice(0, 1400),
    tags,
  };
}

async function reconcileBrainMemories(
  database: DatabaseSyncInstance,
  desiredMemories: BrainMemorySpec[],
  pruneMissingObsidianSource: boolean,
  embedMemories?: boolean
): Promise<number> {
  if (pruneMissingObsidianSource) {
    const desiredTitles = new Set(desiredMemories.map((m) => m.title.toLowerCase()));
    const currentObsidian = listMemories(database).filter((m) => m.source === 'obsidian_brain');
    for (const mem of currentObsidian) {
      if (!desiredTitles.has(mem.title.toLowerCase())) {
        database.prepare('DELETE FROM memories WHERE id = ?').run(mem.id);
      }
    }
  }

  const existing = listMemories(database);
  let memoriesSynced = 0;

  for (const item of desiredMemories) {
    const match = existing.find(
      (m) =>
        m.title.toLowerCase() === item.title.toLowerCase() ||
        (m.source === 'obsidian_brain' && m.title === item.title)
    );
    if (match) {
      if (match.content !== item.content || JSON.stringify(match.tags) !== JSON.stringify(item.tags)) {
        updateMemoryContent(match.id, item.content, item.tags, database);
      }
      memoriesSynced++;
    } else {
      let embedding: number[] | null = null;
      if (embedMemories && isAiConfigured()) {
        embedding = await embedText(`${item.category}: ${item.title}\n${item.content}`).catch(
          () => null
        );
      }
      addMemory(
        {
          category: item.category,
          title: item.title,
          content: item.content,
          tags: item.tags,
          embedding,
          source: 'obsidian_brain',
        },
        database
      );
      memoriesSynced++;
    }
  }

  return memoriesSynced;
}

export function resolveConfiguredBrainDir(database?: DatabaseSyncInstance): string {
  try {
    const settingsDir = getAutomationSettings(database).obsidianBrainDir?.trim();
    if (settingsDir) return settingsDir;
  } catch {
    // Ignore when DB is not yet open
  }
  return (process.env.OBSIDIAN_BRAIN_DIR || config.obsidianBrainDir || '').trim();
}

export function getHoldVaultGuardrails(): string[] {
  return cachedHoldGuardrails;
}

export function getBrainStyleRules(): string[] {
  return cachedBrainStyleRules;
}

export function getObsidianSyncStatus(database?: DatabaseSyncInstance): ObsidianSyncStatus {
  const dir = resolveConfiguredBrainDir(database);
  const available = Boolean(dir && fs.existsSync(dir));
  return {
    ...lastSyncState,
    available,
    brainDir: dir,
    holdGuardrails: cachedHoldGuardrails,
    styleRules: cachedBrainStyleRules,
  };
}

export async function syncObsidianBrain(options?: {
  brainDir?: string;
  database?: DatabaseSyncInstance;
  force?: boolean;
  embedMemories?: boolean;
}): Promise<ObsidianSyncStatus> {
  const database = options?.database || getDb();
  const brainDir =
    options?.brainDir !== undefined
      ? options.brainDir.trim()
      : resolveConfiguredBrainDir(database);

  if (!brainDir || !fs.existsSync(brainDir)) {
    cachedHoldGuardrails = [];
    cachedBrainStyleRules = [];
    lastSyncSignature = '';
    lastSyncState = {
      available: false,
      brainDir,
      lastSyncedAt: null,
      syncedNotes: [],
      blockedPrivateNotes: [],
      holdGuardrails: [],
      styleRules: [],
      memoriesSynced: 0,
    };
    return lastSyncState;
  }

  const entries = collectBrainMarkdownFiles(brainDir);
  const sigParts: string[] = [brainDir];
  for (const relPath of entries) {
    try {
      const st = fs.statSync(path.join(brainDir, relPath));
      sigParts.push(`${relPath}:${st.mtimeMs}:${st.size}`);
    } catch {
      // Ignore stat race
    }
  }
  const syncSignature = sigParts.join('|');

  if (!options?.force && lastSyncState.lastSyncedAt && syncSignature === lastSyncSignature) {
    return getObsidianSyncStatus(database);
  }

  const syncedNotes: string[] = [];
  const blockedPrivateNotes: string[] = [];
  const parsedNotes: ParsedBrainNote[] = [];

  for (const relPath of entries) {
    if (isStrictlyPrivateNote(relPath)) {
      blockedPrivateNotes.push(relPath);
      continue;
    }

    const fullPath = path.join(brainDir, relPath);
    let raw = '';
    try {
      raw = fs.readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }

    if (isStrictlyPrivateNote(relPath, raw)) {
      blockedPrivateNotes.push(relPath);
      continue;
    }

    const parsed = parseFrontmatterNote(relPath, raw);
    syncedNotes.push(relPath);
    parsedNotes.push(parsed);
  }

  const currentProfile = getProfile(database);
  const profilePatch: Partial<UserProfile> = {};
  const holdGuardrails: string[] = [];
  const styleRules: string[] = [];
  const desiredMemories: BrainMemorySpec[] = [];

  const hasV2Layout = entries.some(
    (e) => e.startsWith('projects/') || e.startsWith('core/') || e.startsWith('private/')
  );

  for (const note of parsedNotes) {
    const baseName = path.posix.basename(note.fileName).toLowerCase();
    // Skip hub/index table-of-contents files
    if (baseName === '00-index.md' || baseName === 'index.md' || baseName === 'readme.md') {
      continue;
    }

    // Legacy 07- hold vault note or explicit hold note
    if (baseName.startsWith('07-') || baseName.includes('hold-vault')) {
      holdGuardrails.push(...extractHoldGuardrailsFromMarkdown(note.body));
      continue;
    }

    // Explicit non-publishable / archived / planned / paused notes become Hold Guardrails
    const isUnfinishedProject =
      note.type === 'project-archive' ||
      note.publishable === false ||
      (note.publishable === null &&
        (note.fileName.startsWith('projects/') || note.type === 'project') &&
        ['planned', 'paused', 'hold', 'in-progress', 'archived', 'draft'].includes(note.status));

    if (isUnfinishedProject) {
      holdGuardrails.push(buildHoldGuardrailFromNote(note));
      continue;
    }

    // Core / multi-section SSOT notes (academics, career, people, ai-rules, or legacy 02-..08- notes)
    const isCoreOrStructuredNote =
      note.fileName.startsWith('core/') ||
      note.type === 'core' ||
      (!hasV2Layout && /^\d{2}-/.test(baseName)) ||
      note.tags.some((t) => ['voice', 'ai-rules', 'writing-style'].includes(t));

    if (isCoreOrStructuredNote) {
      const parsedCore = parseCoreNoteIntoMemoriesAndProfile(note, {
        ...currentProfile,
        ...profilePatch,
      });
      Object.assign(profilePatch, parsedCore.profilePatch);
      desiredMemories.push(...parsedCore.memories);
      styleRules.push(...parsedCore.styleRules);
      continue;
    }

    // Publishable project or general knowledge note
    const mem = buildProjectOrGenericMemory(note);
    if (mem) {
      desiredMemories.push(mem);
    }
  }

  if (Object.keys(profilePatch).length > 0) {
    updateProfile(profilePatch, database);
  }

  cachedHoldGuardrails = holdGuardrails;
  cachedBrainStyleRules = styleRules;

  const memoriesSynced = await reconcileBrainMemories(
    database,
    desiredMemories,
    true,
    options?.embedMemories
  );

  lastSyncSignature = syncSignature;
  lastSyncState = {
    available: true,
    brainDir,
    lastSyncedAt: new Date().toISOString(),
    syncedNotes,
    blockedPrivateNotes,
    holdGuardrails: cachedHoldGuardrails,
    styleRules: cachedBrainStyleRules,
    memoriesSynced,
  };

  return lastSyncState;
}
