import fs from 'fs';
import path from 'path';
import { config } from '../config.js';
import {
  addMemory,
  DatabaseSyncInstance,
  getDb,
  getProfile,
  listMemories,
  MemoryItem,
  updateMemoryContent,
  updateProfile,
} from '../db/database.js';
import { embedText, isAiConfigured } from './ai.js';

export interface ParsedBrainNote {
  fileName: string;
  privacy: string;
  type: string;
  tags: string[];
  updated: string;
  body: string;
}

export interface ObsidianSyncStatus {
  available: boolean;
  brainDir: string;
  lastSyncedAt: string | null;
  syncedNotes: string[];
  blockedPrivateNotes: string[];
  holdGuardrails: string[];
  memoriesSynced: number;
}

const DEFAULT_HOLD_GUARDRAILS = [
  'Hybrid SIEM System (Singularity): Planned rebuild / scrapped early prototype — do NOT claim a physical Raspberry Pi + 10G switch testbed or completed ML SIEM code.',
  'TrueNAS Zero-Touch Provisioner & Buddy Backup (TrueNAS Fork): Design/thesis spec only (0 code written yet) — do NOT claim automation scripts are built.',
  'TrueNAS Plex Media Server: Plex is NOT hosted on TrueNAS (runs Immich, Syncthing, Tailscale, and Dockerized Node/Playwright services).',
  'Parametric C2-V2 NAS Enclosure: CAD finalized in build123d, not physically 3D-printed/assembled yet.',
  'PX4 Multi-Drone RL Swarm: Exploratory Gazebo setup only; RL policies did not converge.',
  'BLM3010 Ara Proje 1 (Aerial Human Anomaly Detection): Mid-semester work in progress — frame strictly as ongoing coursework.',
];

let cachedHoldGuardrails: string[] = [...DEFAULT_HOLD_GUARDRAILS];
let lastSyncState: ObsidianSyncStatus = {
  available: false,
  brainDir: config.obsidianBrainDir,
  lastSyncedAt: null,
  syncedNotes: [],
  blockedPrivateNotes: [],
  holdGuardrails: [...DEFAULT_HOLD_GUARDRAILS],
  memoriesSynced: 0,
};
let lastMaxMtimeMs = 0;

export function parseFrontmatterNote(fileName: string, raw: string): ParsedBrainNote {
  const normalized = raw.replace(/\r\n/g, '\n');
  let privacy = 'internal';
  let type = '';
  let updated = '';
  const tags: string[] = [];
  let body = normalized;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---\n', 4);
    if (endIdx !== -1) {
      const fm = normalized.slice(4, endIdx);
      body = normalized.slice(endIdx + 5).trim();

      const privacyMatch = fm.match(/^privacy:\s*(.+)$/m);
      if (privacyMatch) privacy = privacyMatch[1].trim().toLowerCase();

      const typeMatch = fm.match(/^type:\s*(.+)$/m);
      if (typeMatch) type = typeMatch[1].trim().toLowerCase();

      const updatedMatch = fm.match(/^updated:\s*(.+)$/m);
      if (updatedMatch) updated = updatedMatch[1].trim();

      for (const m of fm.matchAll(/^\s*-\s+(.+)$/gm)) {
        tags.push(m[1].trim());
      }
    }
  }

  return { fileName, privacy, type, tags, updated, body };
}

export function isStrictlyPrivateNote(fileName: string, rawContent?: string): boolean {
  const lowerName = fileName.toLowerCase();
  // Hard filename blocklist for private notes before inspecting body
  if (
    lowerName.startsWith('01-') ||
    lowerName.startsWith('09-') ||
    lowerName.startsWith('10-') ||
    lowerName.includes('private-context') ||
    lowerName.includes('pipeline-log') ||
    lowerName.includes('iskur')
  ) {
    return true;
  }

  if (rawContent) {
    const head = rawContent.slice(0, 600).replace(/\r\n/g, '\n');
    const privacyMatch = head.match(/^privacy:\s*(.+)$/m);
    if (privacyMatch && privacyMatch[1].trim().toLowerCase() === 'strictly-private') {
      return true;
    }
  }

  return false;
}

export function extractHoldGuardrailsFromMarkdown(body: string): string[] {
  const headings: string[] = [];
  const sections = body.split(/^##\s+/m).slice(1);
  for (const sec of sections) {
    const lines = sec.split('\n');
    const title = (lines[0] || '').replace(/^\d+\.\s*/, '').trim();
    const stageLine = lines.find((l) => l.includes('**Stage')) || '';
    const cleanStage = stageLine
      .replace(/^-\s*\*\*Stage[^:]*:\*\*\s*/i, '')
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
  return headings.length > 0 ? headings : [...DEFAULT_HOLD_GUARDRAILS];
}

const VERIFIED_BRAIN_MEMORIES: Array<{
  category: MemoryItem['category'];
  title: string;
  content: string;
  tags: string[];
}> = [
  {
    category: 'project',
    title: 'TEKNOFEST Savaşan İHA — Zarqa-Team Autonomy & Telemetry Stack',
    content:
      'Organized Zarqa-Team inside YTU INONEST and authored core ROS 2 / C++ / PX4 modules: LifecycleNode dogfight_guidance.cpp (4-state FSM, PI speed matching, CTE roll control, 1 Hz telemetry handling), kamikaze_guidance.cpp (-45 deg ProNav dive), Python-to-Flask competition server telemetry/QR/HSS bridge (12/12 commits), C++ uav_comms port, and YOLOv11n NCNN integration on Raspberry Pi 5 + AI HAT+ wired to PX4. Passed Critical Design Report (CDR) and reached the final Flight Video stage before Finals.',
    tags: ['ros2', 'cpp', 'px4', 'linux', 'raspberry-pi', 'teknofest', 'embedded'],
  },
  {
    category: 'project',
    title: 'Linux & ARM64 Systems Tooling (Ubuntu 24.04 RPi5 & Ubuntu 26.04 PX4)',
    content:
      'Solved GCC 15 and Python 3.14 build incompatibilities for PX4 + ROS 2 Humble on Ubuntu 26.04 using Micromamba/RoboStack sandboxes and patched QGroundControl AppImage segfaults. Built custom PiSP libcamera + rpicam-apps + MJPEG UDP + Hailo-8L YOLO11/Lucas-Kanade tracker on Raspberry Pi 5 ARM64 (Ubuntu 24.04).',
    tags: ['linux', 'devops', 'arm64', 'ubuntu', 'debugging', 'docker'],
  },
  {
    category: 'project',
    title: 'TrueNAS SCALE Home Lab & Containerized Services',
    content:
      'Assembled and administer a live TrueNAS SCALE ZFS server (RAIDZ1 + NVMe pool) secured with Tailscale WireGuard mesh VPN, running Dockerized services including Immich, Syncthing, Sahibinden Live Alerts, and JobPilot AI (Node.js, TypeScript, SQLite WAL, Playwright).',
    tags: ['truenas', 'zfs', 'docker', 'tailscale', 'linux', 'networking', 'self-hosted'],
  },
  {
    category: 'experience',
    title: 'Software Community Coordinator — YTU INONEST',
    content:
      'Software Community Coordinator at Yıldız Technical University INONEST (Oct 2025 – Present). Structured and coordinated the Zarqa UAV engineering team across multi-repo ROS 2 / PX4 / perception workflows.',
    tags: ['leadership', 'ytu', 'inonest', 'teamwork'],
  },
  {
    category: 'education',
    title: 'Yıldız Technical University — B.Sc. Computer Engineering',
    content:
      '3rd-year Computer Engineering student at Yıldız Technical University (YTÜ), transferred from ETÜ. Monotonic semester GPA progression every term at YTÜ (1.85 -> 2.38 -> 2.48 -> 2.70; cumulative GPA 2.37/4.00, 88 national credits completed). Erasmus+ KA-131 Traineeship English exam score: 94/100. Requires mandatory engineering internship (Zorunlu Staj).',
    tags: ['ytu', 'computer-engineering', 'erasmus', 'zorunlu-staj'],
  },
  {
    category: 'achievement',
    title: 'Verified Cybersecurity & Cloud Security Certifications + Active Study',
    content:
      'Earned certifications: Cisco Networking Academy — Introduction to Cybersecurity (Feb 2026) and RaConf\'26 Vendor Neutral Cloud Security + CTF participant (Apr 2026). Currently preparing for Cisco CCNA and TryHackMe SOC Level 1/2 (strictly frame CCNA/SAL1 as in preparation, never as already certified).',
    tags: ['cybersecurity', 'ccna', 'cloud-security', 'networking', 'soc'],
  },
];

const AUTHENTIC_TONE_RULES =
  'Direct, concise, mechanism-first, natural human engineering voice. Zero corporate clichés ("I am thrilled", "passionate self-starter", "fast-paced environment"). Explain concrete technical mechanisms, real trade-offs, and exact personal contributions honestly without inflating unfinished or team work.';

export function getHoldVaultGuardrails(): string[] {
  return cachedHoldGuardrails;
}

export function getObsidianSyncStatus(): ObsidianSyncStatus {
  const dir = config.obsidianBrainDir;
  const available = Boolean(dir && fs.existsSync(dir));
  return {
    ...lastSyncState,
    available,
    brainDir: dir,
    holdGuardrails: cachedHoldGuardrails,
  };
}

export async function syncObsidianBrain(options?: {
  brainDir?: string;
  database?: DatabaseSyncInstance;
  force?: boolean;
  embedMemories?: boolean;
}): Promise<ObsidianSyncStatus> {
  const database = options?.database || getDb();
  const brainDir = options?.brainDir || config.obsidianBrainDir;

  if (!brainDir || !fs.existsSync(brainDir)) {
    lastSyncState = {
      available: false,
      brainDir,
      lastSyncedAt: lastSyncState.lastSyncedAt,
      syncedNotes: [],
      blockedPrivateNotes: [],
      holdGuardrails: cachedHoldGuardrails,
      memoriesSynced: 0,
    };
    return lastSyncState;
  }

  const entries = fs
    .readdirSync(brainDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.md'))
    .map((d) => d.name)
    .sort();

  let maxMtime = 0;
  for (const name of entries) {
    try {
      const st = fs.statSync(path.join(brainDir, name));
      if (st.mtimeMs > maxMtime) maxMtime = st.mtimeMs;
    } catch {
      // Ignore stat race
    }
  }

  if (!options?.force && lastSyncState.lastSyncedAt && maxMtime <= lastMaxMtimeMs) {
    return getObsidianSyncStatus();
  }

  const syncedNotes: string[] = [];
  const blockedPrivateNotes: string[] = [];

  for (const name of entries) {
    if (isStrictlyPrivateNote(name)) {
      blockedPrivateNotes.push(name);
      continue;
    }

    const fullPath = path.join(brainDir, name);
    let raw = '';
    try {
      raw = fs.readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }

    if (isStrictlyPrivateNote(name, raw)) {
      blockedPrivateNotes.push(name);
      continue;
    }

    const parsed = parseFrontmatterNote(name, raw);
    syncedNotes.push(name);

    if (name.startsWith('07-')) {
      cachedHoldGuardrails = [
        ...extractHoldGuardrailsFromMarkdown(parsed.body),
        'TrueNAS Plex Media Server: Plex is NOT installed on TrueNAS — never mention Plex on TrueNAS.',
      ];
    }
  }

  // Sync verified profile truth cleanly
  const currentProfile = getProfile(database);
  const profilePatch: Partial<typeof currentProfile> = {
    toneRules: AUTHENTIC_TONE_RULES,
  };

  if (
    !currentProfile.linkedinUrl ||
    currentProfile.linkedinUrl.includes('mohammad-karaca-240496258')
  ) {
    profilePatch.linkedinUrl = 'https://www.linkedin.com/in/muhammad-karaca/';
  }
  if (!currentProfile.githubUrl) {
    profilePatch.githubUrl = 'https://github.com/MoKaraca';
  }
  if (!currentProfile.university) {
    profilePatch.university = 'Yıldız Technical University';
  }
  if (!currentProfile.studyLevel || /4th\s*year/i.test(currentProfile.studyLevel)) {
    profilePatch.studyLevel = "Bachelor's 3rd Year";
  }
  if (!currentProfile.gpa || currentProfile.gpa === '2.50') {
    profilePatch.gpa = '2.37 / 4.00 (Last Term: 2.70)';
  }
  if (
    !currentProfile.bio ||
    /building a hybrid siem/i.test(currentProfile.bio) ||
    /final-year/i.test(currentProfile.bio)
  ) {
    profilePatch.bio =
      '3rd-year Computer Engineering student at Yıldız Technical University focused on cybersecurity, network engineering, and Linux/container infrastructure. Built C++/ROS 2 autonomous flight guidance & telemetry software on Raspberry Pi 5 + PX4 for TEKNOFEST Savaşan İHA (Zarqa-Team, CDR passed) and administer a self-hosted TrueNAS SCALE ZFS & Docker lab over Tailscale.';
  }

  updateProfile(profilePatch, database);

  // Remove any stale unverified claims in memories (Plex, TrueNAS Fork, physical SIEM testbed)
  database
    .prepare(
      `DELETE FROM memories
       WHERE content LIKE '%Plex%'
          OR title LIKE '%TrueNAS Fork%'
          OR content LIKE '%10G switch%'
          OR content LIKE '%physical testbed%'`
    )
    .run();

  // Upsert verified Tier-1 Brain memories without creating duplicates
  const existing = listMemories(database);
  let memoriesSynced = 0;

  for (const item of VERIFIED_BRAIN_MEMORIES) {
    const match = existing.find(
      (m) => m.title.toLowerCase() === item.title.toLowerCase() || (m.source === 'obsidian_brain' && m.title === item.title)
    );
    if (match) {
      if (match.content !== item.content) {
        updateMemoryContent(match.id, item.content, item.tags, database);
      }
      memoriesSynced++;
    } else {
      let embedding: number[] | null = null;
      if (options?.embedMemories && isAiConfigured()) {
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

  lastMaxMtimeMs = maxMtime;
  lastSyncState = {
    available: true,
    brainDir,
    lastSyncedAt: new Date().toISOString(),
    syncedNotes,
    blockedPrivateNotes,
    holdGuardrails: cachedHoldGuardrails,
    memoriesSynced,
  };

  return lastSyncState;
}
