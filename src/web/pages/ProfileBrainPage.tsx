import React, { useState } from 'react';
import {
  Brain,
  ExternalLink,
  FileText,
  GraduationCap,
  Plus,
  RefreshCw,
  ShieldAlert,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch, getToken } from '../api.js';
import {
  CvFileRecord,
  MemoryItem,
  ObsidianSyncStatus,
  Profile,
  VoiceSample,
} from '../types.js';

interface ProfileBrainPageProps {
  profile: Profile | null;
  setProfile: React.Dispatch<React.SetStateAction<Profile | null>>;
  memories: MemoryItem[];
  setMemories: React.Dispatch<React.SetStateAction<MemoryItem[]>>;
  samples: VoiceSample[];
  setSamples: React.Dispatch<React.SetStateAction<VoiceSample[]>>;
  cvs: CvFileRecord[];
  setCvs: React.Dispatch<React.SetStateAction<CvFileRecord[]>>;
  obsidianBrain: ObsidianSyncStatus | null;
  onBrainSynced: (res: {
    status: ObsidianSyncStatus;
    profile: Profile;
    memories: MemoryItem[];
  }) => Promise<void>;
}

export default function ProfileBrainPage({
  profile,
  setProfile,
  memories,
  setMemories,
  samples,
  setSamples,
  cvs,
  setCvs,
  obsidianBrain,
  onBrainSynced,
}: ProfileBrainPageProps) {
  const [newMem, setNewMem] = useState({ category: 'experience', title: '', content: '' });
  const [newSample, setNewSample] = useState({
    context: 'Email / Cover Letter',
    sampleText: '',
  });
  const [cvText, setCvText] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [reembedMsg, setReembedMsg] = useState('');
  const [cvMsg, setCvMsg] = useState('');
  const [brainMsg, setBrainMsg] = useState('');
  const [memFilter, setMemFilter] = useState('all');

  if (!profile) {
    return (
      <div className="p-8 text-center text-xs text-zinc-500">Loading profile...</div>
    );
  }

  async function saveProfile() {
    if (!profile) return;
    setBusy(true);
    setSaveMsg('');
    try {
      const res = await apiFetch<{ profile: Profile }>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify(profile),
      });
      setProfile(res.profile);
      setSaveMsg('Profile saved.');
      setTimeout(() => setSaveMsg(''), 2500);
    } finally {
      setBusy(false);
    }
  }

  async function importCvText() {
    if (!cvText.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ updatedProfile: Profile; memoriesAdded: number }>(
        '/api/profile/import-text',
        { method: 'POST', body: JSON.stringify({ text: cvText }) }
      );
      setProfile(res.updatedProfile);
      setCvText('');
      const m = await apiFetch<{ memories: MemoryItem[] }>('/api/memories');
      setMemories(m.memories);
      alert(`Imported! Added ${res.memoriesAdded} new memories.`);
    } finally {
      setBusy(false);
    }
  }

  async function importCvPdf(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch<{ updatedProfile: Profile; memoriesAdded: number }>(
        '/api/profile/import-pdf',
        { method: 'POST', body: form }
      );
      setProfile(res.updatedProfile);
      const m = await apiFetch<{ memories: MemoryItem[] }>('/api/memories');
      setMemories(m.memories);
      alert(`PDF imported! Added ${res.memoriesAdded} memories.`);
    } finally {
      setBusy(false);
    }
  }

  async function addNewMemory() {
    if (!newMem.title.trim() || !newMem.content.trim()) return;
    const res = await apiFetch<{ memory: MemoryItem }>('/api/memories', {
      method: 'POST',
      body: JSON.stringify(newMem),
    });
    setMemories((prev) => [res.memory, ...prev]);
    setNewMem({ category: 'experience', title: '', content: '' });
  }

  async function reembedAll() {
    setBusy(true);
    setReembedMsg('');
    try {
      const res = await apiFetch<{ updated: number; failed: number }>(
        '/api/memories/reembed',
        { method: 'POST' }
      );
      setReembedMsg(`Re-indexed ${res.updated} memory(s) (${res.failed} skipped).`);
    } catch (err) {
      setReembedMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function addNewSample() {
    if (!newSample.sampleText.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ sample: VoiceSample }>('/api/voice-samples', {
        method: 'POST',
        body: JSON.stringify(newSample),
      });
      setSamples((prev) => [res.sample, ...prev]);
      setNewSample({ context: 'Email / Cover Letter', sampleText: '' });
    } finally {
      setBusy(false);
    }
  }

  async function uploadStaticCv(
    slot: 'en' | 'tr' | 'custom',
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setCvMsg('');
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('slot', slot);
      form.append(
        'label',
        slot === 'en' ? 'English CV (EN)' : slot === 'tr' ? 'Turkish CV (TR)' : file.name
      );
      const res = await apiFetch<{ cv: CvFileRecord; cvs: CvFileRecord[] }>('/api/cvs/upload', {
        method: 'POST',
        body: form,
      });
      setCvs(res.cvs);
      setCvMsg(`Saved ${res.cv.label}: ${res.cv.fileName}`);
    } catch (err) {
      setCvMsg(`Upload error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  async function triggerObsidianSync() {
    setBusy(true);
    setBrainMsg('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        status: ObsidianSyncStatus;
        profile: Profile;
        memories: MemoryItem[];
      }>('/api/brain/sync', { method: 'POST' });
      await onBrainSynced(res);
      setBrainMsg(
        res.status.available
          ? `Synced ${res.status.syncedNotes.length} Brain note(s) · Blocked ${res.status.blockedPrivateNotes.length} private note(s).`
          : res.status.brainDir
            ? `Directory not found at ${res.status.brainDir}. Check Settings → Obsidian Brain Path.`
            : 'No Obsidian Brain path configured. Set OBSIDIAN_BRAIN_DIR or configure it in Settings.'
      );
    } catch (err) {
      setBrainMsg(`Sync error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  const enCv = cvs.find((c) => c.slot === 'en');
  const trCv = cvs.find((c) => c.slot === 'tr');

  const filteredMemories =
    memFilter === 'all' ? memories : memories.filter((m) => m.category === memFilter);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left 7 Cols: Identity + Academic / Erasmus+ */}
      <div className="lg:col-span-7 space-y-4">
        <div className="jp-panel p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Identity &amp; Career Profile</h2>
              <p className="text-xs text-zinc-500">
                Fact-guarded source of truth used to fill forms and tailor cover letters.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {saveMsg && <span className="text-xs text-emerald-400">{saveMsg}</span>}
              <button
                type="button"
                onClick={saveProfile}
                disabled={busy}
                className="jp-btn-primary px-3.5 py-1.5 text-xs disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save Profile'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
            {(
              [
                ['fullName', 'Full Name'],
                ['headline', 'Headline / Title'],
                ['email', 'Email'],
                ['phone', 'Phone (+90...)'],
                ['city', 'City'],
                ['district', 'District'],
                ['country', 'Country'],
                ['linkedinUrl', 'LinkedIn URL'],
                ['githubUrl', 'GitHub URL'],
                ['portfolioUrl', 'Portfolio URL'],
                ['languages', 'Languages'],
                ['militaryStatus', 'Military Status (TR forms)'],
                ['driverLicense', 'Driver License'],
                ['noticePeriod', 'Notice Period'],
                ['salaryExpectation', 'Salary Expectation'],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label className="block jp-label mb-1">{label}</label>
                <input
                  value={profile[key]}
                  onChange={(e) => setProfile({ ...profile, [key]: e.target.value })}
                  className="w-full jp-input px-3 py-1.5 text-xs"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block jp-label mb-1">Target Roles (comma-separated)</label>
              <input
                value={profile.targetRoles.join(', ')}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    targetRoles: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full jp-input px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block jp-label mb-1">Domestic Locations (comma-separated)</label>
              <input
                value={profile.targetLocations.join(', ')}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    targetLocations: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full jp-input px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block jp-label mb-1">Work Modes</label>
              <input
                value={profile.workModes.join(', ')}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    workModes: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full jp-input px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block jp-label mb-1">Dealbreakers (comma-separated)</label>
              <input
                value={profile.dealbreakers.join(', ')}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    dealbreakers: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full jp-input px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block jp-label mb-1">Tone &amp; Voice Rules</label>
            <textarea
              rows={2}
              value={profile.toneRules}
              onChange={(e) => setProfile({ ...profile, toneRules: e.target.value })}
              className="w-full jp-input px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block jp-label mb-1">Summary / Bio</label>
            <textarea
              rows={3}
              value={profile.bio}
              onChange={(e) => setProfile({ ...profile, bio: e.target.value })}
              className="w-full jp-input px-3 py-2 text-xs"
            />
          </div>
        </div>

        {/* Academic & Erasmus+ Credentials */}
        <div className="jp-panel p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-emerald-400" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  Academic &amp; Erasmus+ Credentials
                </h3>
                <p className="text-xs text-zinc-500">
                  Used on European traineeship forms, cover letters, and visa/grant prompts.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={profile.erasmusEligible}
                onChange={(e) =>
                  setProfile({ ...profile, erasmusEligible: e.target.checked })
                }
              />
              Erasmus+ Eligible
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(
              [
                ['university', 'University Name'],
                ['studyLevel', 'Study Level'],
                ['expectedGraduation', 'Expected Graduation'],
                ['gpa', 'GPA'],
                ['nationality', 'Nationality'],
                ['internshipDuration', 'Preferred Staj Duration'],
                ['availableStartDate', 'Available Start Date'],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label className="block jp-label mb-1">{label}</label>
                <input
                  value={profile[key]}
                  onChange={(e) => setProfile({ ...profile, [key]: e.target.value })}
                  className="w-full jp-input px-3 py-1.5 text-xs"
                />
              </div>
            ))}
            <div>
              <label className="block jp-label mb-1">Target EU Countries</label>
              <input
                value={profile.targetCountries.join(', ')}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    targetCountries: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full jp-input px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block jp-label mb-1">EU Work Authorization / Visa Answer</label>
            <input
              value={profile.euWorkAuthorization}
              onChange={(e) =>
                setProfile({ ...profile, euWorkAuthorization: e.target.value })
              }
              className="w-full jp-input px-3 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="block jp-label mb-1">Erasmus+ Grant &amp; Learning Agreement Statement</label>
            <textarea
              rows={2}
              value={profile.erasmusGrantInfo}
              onChange={(e) => setProfile({ ...profile, erasmusGrantInfo: e.target.value })}
              className="w-full jp-input px-3 py-2 text-xs"
            />
          </div>

          <button
            type="button"
            onClick={saveProfile}
            disabled={busy}
            className="jp-btn-primary px-3.5 py-1.5 text-xs"
          >
            Save Credentials
          </button>
        </div>
      </div>

      {/* Right 5 Cols: Static CVs, Obsidian Brain Sync, Voice Samples, Memory Bank */}
      <div className="lg:col-span-5 space-y-4">
        {/* Static Master CV Slots */}
        <div className="jp-panel p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-emerald-400" />
              Master Static CVs (Never Altered by AI)
            </h3>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              Exact PDF attached directly based on posting language (EN vs TR). AI only writes cover letters when needed.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="flex flex-col justify-between gap-1.5 border border-dashed border-white/[0.14] hover:border-white/[0.3] rounded-lg p-3 cursor-pointer bg-[#0c0c0e] transition">
              <div className="flex items-center justify-between text-xs font-medium text-zinc-100">
                <span className="flex items-center gap-1.5">
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200">
                    EN
                  </span>
                  English CV
                </span>
                <Upload className="w-3.5 h-3.5 text-zinc-400" />
              </div>
              <div className="text-[11px] text-zinc-500 truncate">
                {enCv ? enCv.fileName : 'No EN PDF uploaded'}
              </div>
              <input
                type="file"
                accept="application/pdf"
                onChange={(e) => uploadStaticCv('en', e)}
                className="hidden"
              />
            </label>

            <label className="flex flex-col justify-between gap-1.5 border border-dashed border-white/[0.14] hover:border-white/[0.3] rounded-lg p-3 cursor-pointer bg-[#0c0c0e] transition">
              <div className="flex items-center justify-between text-xs font-medium text-zinc-100">
                <span className="flex items-center gap-1.5">
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200">
                    TR
                  </span>
                  Turkish CV
                </span>
                <Upload className="w-3.5 h-3.5 text-zinc-400" />
              </div>
              <div className="text-[11px] text-zinc-500 truncate">
                {trCv ? trCv.fileName : 'No TR PDF uploaded'}
              </div>
              <input
                type="file"
                accept="application/pdf"
                onChange={(e) => uploadStaticCv('tr', e)}
                className="hidden"
              />
            </label>
          </div>

          <label className="flex items-center justify-center gap-1.5 jp-btn-secondary py-1.5 px-3 text-[11px] cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Upload Custom CV PDF
            <input
              type="file"
              accept="application/pdf"
              onChange={(e) => uploadStaticCv('custom', e)}
              className="hidden"
            />
          </label>

          {cvMsg && <p className="text-[11px] text-emerald-400">{cvMsg}</p>}

          {cvs.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {cvs.map((cv) => (
                <div
                  key={cv.id}
                  className="p-2.5 jp-well flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono uppercase text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-white/[0.08] text-emerald-300 font-medium">
                        {cv.slot}
                      </span>
                      <span className="font-medium text-zinc-100 truncate">{cv.fileName}</span>
                    </div>
                    <div className="font-mono text-[10px] text-zinc-500 mt-0.5">
                      {(cv.fileSize / 1024).toFixed(0)} KB {cv.isDefault ? '· Default Fallback' : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      title="Set as Default Fallback CV"
                      onClick={() =>
                        apiFetch<{ cvs: CvFileRecord[] }>(`/api/cvs/${cv.id}/default`, {
                          method: 'POST',
                        }).then((r) => setCvs(r.cvs))
                      }
                      className={`p-1 rounded hover:bg-white/[0.05] ${
                        cv.isDefault ? 'text-amber-400' : 'text-zinc-500'
                      }`}
                    >
                      <Star className="w-3.5 h-3.5" />
                    </button>
                    <a
                      href={`/files/cvs/${cv.storedName}?token=${encodeURIComponent(getToken())}`}
                      target="_blank"
                      rel="noreferrer"
                      title="Preview CV PDF"
                      className="p-1 rounded hover:bg-white/[0.05] text-zinc-300"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      title="Remove CV PDF"
                      onClick={() =>
                        apiFetch<{ cvs: CvFileRecord[] }>(`/api/cvs/${cv.id}`, {
                          method: 'DELETE',
                        }).then((r) => setCvs(r.cvs))
                      }
                      className="p-1 rounded hover:bg-white/[0.05] text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Obsidian Brain Sync */}
        <div className="jp-panel p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-zinc-400" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">Obsidian Brain Sync</h3>
                <p className="text-[11px] text-zinc-500">
                  {obsidianBrain?.available ? (
                    <span className="text-emerald-400 font-mono">
                      {obsidianBrain.syncedNotes.length} notes · {obsidianBrain.blockedPrivateNotes.length} private blocked
                    </span>
                  ) : (
                    <span>Mount /obsidian-brain:ro for live Syncthing updates</span>
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={triggerObsidianSync}
              disabled={busy}
              className="jp-btn-secondary px-2.5 py-1.5 text-[11px] flex items-center gap-1 disabled:opacity-50"
            >
              <RefreshCw className="w-3 h-3" /> Sync
            </button>
          </div>
          {brainMsg && <p className="text-[11px] text-emerald-400">{brainMsg}</p>}
          {obsidianBrain?.holdGuardrails && obsidianBrain.holdGuardrails.length > 0 && (
            <div className="jp-well p-2.5 space-y-1">
              <div className="jp-section-kicker text-amber-300 flex items-center gap-1">
                <ShieldAlert className="w-3 h-3" /> Hold-Vault Exclusions Active
              </div>
              <ul className="text-[11px] text-zinc-400 space-y-0.5 list-disc list-inside">
                {obsidianBrain.holdGuardrails.slice(0, 4).map((g, idx) => (
                  <li key={idx} className="truncate" title={g}>
                    {g}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Extract Memories */}
        <div className="jp-panel p-4 space-y-3">
          <h3 className="text-sm font-semibold text-zinc-100">Import Bio / Resume Text</h3>
          <label className="flex items-center justify-center gap-2 border border-dashed border-white/[0.14] hover:border-white/[0.28] rounded-lg p-3 text-xs text-zinc-300 cursor-pointer bg-[#0c0c0e] transition">
            <Upload className="w-3.5 h-3.5" /> Import PDF Resume
            <input type="file" accept="application/pdf" onChange={importCvPdf} className="hidden" />
          </label>
          <textarea
            rows={3}
            value={cvText}
            onChange={(e) => setCvText(e.target.value)}
            placeholder="Paste CV or LinkedIn text..."
            className="w-full jp-input px-3 py-2 text-xs"
          />
          <button
            type="button"
            onClick={importCvText}
            disabled={busy}
            className="w-full jp-btn-secondary py-1.5 text-xs"
          >
            Extract Profile &amp; Memories
          </button>
        </div>

        {/* Voice Samples */}
        <div className="jp-panel p-4 space-y-3">
          <h3 className="text-sm font-semibold text-zinc-100">Writing Voice Samples</h3>
          <input
            value={newSample.context}
            onChange={(e) => setNewSample({ ...newSample, context: e.target.value })}
            placeholder="Context (e.g. Recruiter reply)"
            className="w-full jp-input px-3 py-1.5 text-xs"
          />
          <textarea
            rows={3}
            value={newSample.sampleText}
            onChange={(e) => setNewSample({ ...newSample, sampleText: e.target.value })}
            placeholder="Paste a real message or cover letter paragraph you wrote..."
            className="w-full jp-input px-3 py-2 text-xs"
          />
          <button
            type="button"
            onClick={addNewSample}
            disabled={busy}
            className="w-full jp-btn-primary py-1.5 text-xs flex items-center justify-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add Voice Sample
          </button>
          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {samples.map((s) => (
              <div
                key={s.id}
                className="p-2 jp-well text-xs flex justify-between gap-2"
              >
                <div className="truncate">
                  <span className="text-zinc-200 font-medium">{s.context}: </span>
                  <span className="text-zinc-400">{s.sampleText}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    apiFetch(`/api/voice-samples/${s.id}`, { method: 'DELETE' }).then(() =>
                      setSamples((prev) => prev.filter((x) => x.id !== s.id))
                    )
                  }
                  className="text-zinc-600 hover:text-rose-400 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Memory Bank */}
        <div className="jp-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-100">
              Memory Bank <span className="font-mono text-xs text-zinc-500">({memories.length})</span>
            </h3>
            <button
              type="button"
              onClick={reembedAll}
              disabled={busy}
              className="jp-btn-secondary px-2.5 py-1 text-[11px] flex items-center gap-1"
              title="Re-compute semantic embeddings"
            >
              <RefreshCw className="w-3 h-3" /> Re-index
            </button>
          </div>
          {reembedMsg && <p className="text-[11px] text-emerald-400">{reembedMsg}</p>}

          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={newMem.category}
                onChange={(e) => setNewMem({ ...newMem, category: e.target.value })}
                className="jp-input px-2 py-1.5 text-xs"
              >
                <option value="experience">Experience</option>
                <option value="project">Project</option>
                <option value="achievement">Achievement</option>
                <option value="skill">Skill</option>
                <option value="education">Education</option>
                <option value="preference">Preference</option>
                <option value="qa_answer">Q&amp;A Answer</option>
                <option value="personal">Personal</option>
              </select>
              <select
                value={memFilter}
                onChange={(e) => setMemFilter(e.target.value)}
                className="jp-input px-2 py-1.5 text-xs"
              >
                <option value="all">Filter: All</option>
                <option value="qa_answer">Q&amp;A Answers</option>
                <option value="experience">Experience</option>
                <option value="project">Projects</option>
                <option value="skill">Skills</option>
              </select>
            </div>
            <input
              value={newMem.title}
              onChange={(e) => setNewMem({ ...newMem, title: e.target.value })}
              placeholder="Title"
              className="w-full jp-input px-3 py-1.5 text-xs"
            />
            <textarea
              rows={2}
              value={newMem.content}
              onChange={(e) => setNewMem({ ...newMem, content: e.target.value })}
              placeholder="Details..."
              className="w-full jp-input px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={addNewMemory}
              className="w-full jp-btn-secondary py-1.5 text-xs"
            >
              Save Memory
            </button>
          </div>

          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {filteredMemories.map((m) => (
              <div
                key={m.id}
                className="p-2.5 jp-well text-xs flex justify-between gap-2"
              >
                <div>
                  <span className="font-mono text-[10px] uppercase text-zinc-500">
                    {m.category}
                  </span>
                  <div className="font-medium text-zinc-100">{m.title}</div>
                  <div className="text-zinc-400 mt-0.5">{m.content}</div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    apiFetch(`/api/memories/${m.id}`, { method: 'DELETE' }).then(() =>
                      setMemories((prev) => prev.filter((x) => x.id !== m.id))
                    )
                  }
                  className="text-zinc-600 hover:text-rose-400 self-start transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
