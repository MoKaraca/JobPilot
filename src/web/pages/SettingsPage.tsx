import React, { useState } from 'react';
import { CheckCircle2, Cpu, GraduationCap, Loader2, Mail, Save, Zap } from 'lucide-react';
import { apiFetch } from '../api.js';
import { AutomationSettings, HealthPayload } from '../types.js';

interface SettingsPageProps {
  settings: AutomationSettings | null;
  setSettings: React.Dispatch<React.SetStateAction<AutomationSettings | null>>;
  health: HealthPayload | null;
  onRefreshHealth: () => Promise<void>;
}

const BOARD_GROUPS = [
  {
    title: 'Direct ATS, Defense & EU Feeds',
    items: [
      ['ats_boards', 'Direct ATS (Greenhouse / Lever / Ashby / Workable / SmartRecruiters)'],
      ['vizyoner_genc', 'Savunma Kariyer (ASELSAN / HAVELSAN / TUSAŞ / STM)'],
      ['arbeitnow', 'Arbeitnow (Germany & EU)'],
      ['remote_apis', 'Remotive / Himalayas / Jobicy'],
      ['erasmus_careers', 'Erasmus Careers'],
    ],
  },
  {
    title: 'LinkedIn & Turkish Portals',
    items: [
      ['linkedin', 'LinkedIn (TR & EU)'],
      ['kariyer', 'Kariyer.net'],
      ['toptalent', 'Toptalent'],
      ['youthall', 'Youthall'],
    ],
  },
  {
    title: 'Legacy Opt-In Scrapers',
    items: [
      ['indeed_tr', 'Indeed TR'],
      ['yenibiris', 'Yenibiriş'],
      ['secretcv', 'Secretcv'],
    ],
  },
] as const;

export default function SettingsPage({
  settings,
  setSettings,
  health,
  onRefreshHealth,
}: SettingsPageProps) {
  const [savedMsg, setSavedMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [testAiResult, setTestAiResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testingAi, setTestingAi] = useState(false);
  const [liAtCookie, setLiAtCookie] = useState('');
  const [cookieMsg, setCookieMsg] = useState('');
  const [emailMsg, setEmailMsg] = useState('');

  if (!settings) {
    return <div className="p-8 text-center text-xs text-zinc-500">Loading settings...</div>;
  }

  async function saveAllSettings() {
    if (!settings) return;
    setSaving(true);
    setSavedMsg('');
    try {
      const res = await apiFetch<{ settings: AutomationSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(res.settings);
      await onRefreshHealth();
      setSavedMsg('Settings saved.');
      setTimeout(() => setSavedMsg(''), 3000);
    } catch (err) {
      setSavedMsg(`Save error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  }

  async function testAiConnectionClick() {
    setTestingAi(true);
    setTestAiResult(null);
    try {
      const saved = await apiFetch<{ settings: AutomationSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(saved.settings);
      const res = await apiFetch<{
        ok: boolean;
        provider: string;
        model: string;
        latencyMs: number;
        reply?: string;
        error?: string;
      }>('/api/ai/test', { method: 'POST' });
      await onRefreshHealth();
      setTestAiResult({
        ok: res.ok,
        message: res.ok
          ? `Connected to ${res.provider} (${res.model}) in ${res.latencyMs}ms — "${res.reply}"`
          : `Failed (${res.provider}): ${res.error}`,
      });
    } catch (err) {
      setTestAiResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingAi(false);
    }
  }

  function toggleBoard(id: string) {
    if (!settings) return;
    const active = settings.enabledBoards.includes(id);
    setSettings({
      ...settings,
      enabledBoards: active
        ? settings.enabledBoards.filter((b) => b !== id)
        : [...settings.enabledBoards, id],
    });
  }

  const todayTokens =
    (health?.aiUsage?.today?.promptTokens || 0) +
    (health?.aiUsage?.today?.completionTokens || 0);

  return (
    <div className="space-y-4">
      {/* Top Save Bar */}
      <div className="jp-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            System &amp; Pipeline Configuration
          </h2>
          <p className="text-xs text-zinc-500">
            Configure your AI provider, region/internship filters, ATS boards, and auto-apply thresholds.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {savedMsg && <span className="text-xs text-emerald-400">{savedMsg}</span>}
          <button
            type="button"
            onClick={saveAllSettings}
            disabled={saving}
            className="jp-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Save Settings
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Card 1: Universal AI Engine Configuration */}
        <div className="jp-panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-zinc-400" />
              <h3 className="text-sm font-semibold text-zinc-100">AI Provider (Any API)</h3>
            </div>
            <span className="font-mono tabular-nums text-[11px] text-zinc-500">
              {health?.aiUsage?.today?.requests || 0} req · {todayTokens.toLocaleString()} tok
            </span>
          </div>

          <div>
            <label className="block jp-label mb-1">Active Provider</label>
            <select
              value={settings.aiProvider}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  aiProvider: e.target.value as 'mistral' | 'gemini' | 'openai_compatible',
                })
              }
              className="w-full jp-input px-3 py-2 text-xs"
            >
              <option value="openai_compatible">
                OpenAI-Compatible API (OpenAI, OpenRouter, Groq, DeepSeek, Ollama)
              </option>
              <option value="mistral">Mistral AI</option>
              <option value="gemini">Google Gemini</option>
            </select>
          </div>

          {settings.aiProvider === 'openai_compatible' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  {
                    label: 'OpenAI',
                    baseUrl: 'https://api.openai.com/v1',
                    fast: 'gpt-4o-mini',
                    smart: 'gpt-4o',
                    embed: 'text-embedding-3-small',
                  },
                  {
                    label: 'OpenRouter',
                    baseUrl: 'https://openrouter.ai/api/v1',
                    fast: 'google/gemini-2.5-flash',
                    smart: 'anthropic/claude-3.5-sonnet',
                    embed: '',
                  },
                  {
                    label: 'Groq',
                    baseUrl: 'https://api.groq.com/openai/v1',
                    fast: 'llama-3.3-70b-versatile',
                    smart: 'llama-3.3-70b-versatile',
                    embed: '',
                  },
                  {
                    label: 'DeepSeek',
                    baseUrl: 'https://api.deepseek.com/v1',
                    fast: 'deepseek-chat',
                    smart: 'deepseek-chat',
                    embed: '',
                  },
                  {
                    label: 'Ollama Local',
                    baseUrl: 'http://host.docker.internal:11434/v1',
                    fast: 'qwen2.5:14b',
                    smart: 'qwen2.5:14b',
                    embed: 'nomic-embed-text',
                  },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setSettings({
                        ...settings,
                        customApiBaseUrl: preset.baseUrl,
                        customFastModel: preset.fast,
                        customSmartModel: preset.smart,
                        customEmbedModel: preset.embed,
                      })
                    }
                    className="jp-btn-secondary px-2 py-1 text-[11px]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block jp-label mb-1">Base URL (ending in /v1)</label>
                  <input
                    value={settings.customApiBaseUrl || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, customApiBaseUrl: e.target.value })
                    }
                    placeholder="https://api.openai.com/v1"
                    className="w-full jp-input px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block jp-label mb-1">
                    API Key{' '}
                    {settings.hasCustomApiKey && (
                      <span className="text-emerald-400">({settings.customApiKeyMasked})</span>
                    )}
                  </label>
                  <input
                    type="password"
                    value={settings.customApiKey || ''}
                    onChange={(e) => setSettings({ ...settings, customApiKey: e.target.value })}
                    placeholder={
                      settings.hasCustomApiKey
                        ? 'Blank keeps saved key'
                        : 'Paste key (optional for local)'
                    }
                    className="w-full jp-input px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block jp-label mb-1">Fast Model</label>
                  <input
                    value={settings.customFastModel || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, customFastModel: e.target.value })
                    }
                    placeholder="gpt-4o-mini"
                    className="w-full jp-input px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block jp-label mb-1">Smart Model</label>
                  <input
                    value={settings.customSmartModel || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, customSmartModel: e.target.value })
                    }
                    placeholder="Optional"
                    className="w-full jp-input px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block jp-label mb-1">Embed Model</label>
                  <input
                    value={settings.customEmbedModel || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, customEmbedModel: e.target.value })
                    }
                    placeholder="Optional"
                    className="w-full jp-input px-3 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
            </div>
          )}

          {settings.aiProvider === 'mistral' && (
            <div className="space-y-3">
              <div>
                <label className="block jp-label mb-1">
                  Mistral API Key{' '}
                  {settings.hasMistralKey && (
                    <span className="text-emerald-400">({settings.mistralApiKeyMasked})</span>
                  )}
                </label>
                <input
                  type="password"
                  value={settings.mistralApiKey}
                  onChange={(e) => setSettings({ ...settings, mistralApiKey: e.target.value })}
                  placeholder={
                    settings.hasMistralKey ? 'Blank keeps saved key' : 'Paste Mistral API key...'
                  }
                  className="w-full jp-input px-3 py-1.5 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block jp-label mb-1">Fast Model</label>
                  <input
                    value={settings.mistralFastModel}
                    onChange={(e) =>
                      setSettings({ ...settings, mistralFastModel: e.target.value })
                    }
                    className="w-full jp-input px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block jp-label mb-1">Smart Model</label>
                  <input
                    value={settings.mistralSmartModel}
                    onChange={(e) =>
                      setSettings({ ...settings, mistralSmartModel: e.target.value })
                    }
                    className="w-full jp-input px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block jp-label mb-1">Embed Model</label>
                  <input
                    value={settings.mistralEmbedModel}
                    onChange={(e) =>
                      setSettings({ ...settings, mistralEmbedModel: e.target.value })
                    }
                    className="w-full jp-input px-3 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
            </div>
          )}

          {settings.aiProvider === 'gemini' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block jp-label mb-1">
                  Gemini API Key{' '}
                  {settings.hasGeminiKey && (
                    <span className="text-emerald-400">({settings.geminiApiKeyMasked})</span>
                  )}
                </label>
                <input
                  type="password"
                  value={settings.geminiApiKey || ''}
                  onChange={(e) => setSettings({ ...settings, geminiApiKey: e.target.value })}
                  placeholder={
                    settings.hasGeminiKey ? 'Blank keeps saved key' : 'Paste Gemini API key...'
                  }
                  className="w-full jp-input px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block jp-label mb-1">Gemini Model</label>
                <input
                  value={settings.geminiModel || ''}
                  onChange={(e) => setSettings({ ...settings, geminiModel: e.target.value })}
                  placeholder="gemini-2.5-flash"
                  className="w-full jp-input px-3 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={testAiConnectionClick}
              disabled={testingAi}
              className="jp-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5"
            >
              {testingAi ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              )}
              Save &amp; Test Connection
            </button>
          </div>

          {testAiResult && (
            <div
              className={`p-2.5 rounded-lg border text-xs ${
                testAiResult.ok
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
              }`}
            >
              {testAiResult.message}
            </div>
          )}
        </div>

        {/* Card 2: Scope & Filters */}
        <div className="jp-panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                Region &amp; Internship Scope
              </h3>
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.internationalInternshipsEnabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setSettings({
                    ...settings,
                    internationalInternshipsEnabled: enabled,
                    searchScope: enabled
                      ? settings.searchScope === 'domestic'
                        ? 'both'
                        : settings.searchScope
                      : 'domestic',
                  });
                }}
              />
              Enable EU / Intl
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block jp-label mb-1">Search Scope</label>
              <select
                value={settings.searchScope}
                onChange={(e) => {
                  const nextScope = e.target.value as 'domestic' | 'international' | 'both';
                  setSettings({
                    ...settings,
                    searchScope: nextScope,
                    internationalInternshipsEnabled: nextScope !== 'domestic',
                  });
                }}
                className="w-full jp-input px-3 py-2 text-xs"
              >
                <option value="both">Turkey + EU International (Both)</option>
                <option value="international">EU / International Only (Erasmus+)</option>
                <option value="domestic">Turkey Domestic Only</option>
              </select>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.internshipOnly}
                  onChange={(e) =>
                    setSettings({ ...settings, internshipOnly: e.target.checked })
                  }
                />
                Strict Internships / Staj Only
              </label>
            </div>
          </div>

          <div>
            <label className="block jp-label mb-1">Target EU Countries (comma-separated)</label>
            <input
              value={settings.targetCountries.join(', ')}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  targetCountries: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              className="w-full jp-input px-3 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="block jp-label mb-1">
              Direct ATS Slugs (greenhouse:slug, lever:slug, ashby:slug, smartrecruiters:slug)
            </label>
            <textarea
              rows={4}
              value={settings.atsCompanySlugs.join(', ')}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  atsCompanySlugs: e.target.value
                    .split(/[,\n]+/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              className="w-full jp-input px-3 py-2 text-xs font-mono"
            />
          </div>
        </div>

        {/* Card 3: Job Sources & Schedule */}
        <div className="jp-panel p-5 space-y-4">
          <h3 className="text-sm font-semibold text-zinc-100">Sources &amp; Schedule</h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-center gap-2 text-xs text-zinc-200">
              <input
                type="checkbox"
                checked={settings.scanEnabled}
                onChange={(e) => setSettings({ ...settings, scanEnabled: e.target.checked })}
              />
              Two-Tier Cron Scanning
            </label>
            <div className="font-mono text-[11px] text-zinc-500 flex items-center">
              70%+ kept {settings.highMatchRetentionDays ?? 30}d · Pinned permanent
            </div>
            <div>
              <label className="block jp-label mb-1">HTTP Cron</label>
              <input
                value={settings.scanCron}
                onChange={(e) => setSettings({ ...settings, scanCron: e.target.value })}
                className="w-full jp-input px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block jp-label mb-1">Browser DOM Cron</label>
              <input
                value={settings.domScanCron || '35 8,19 * * *'}
                onChange={(e) => setSettings({ ...settings, domScanCron: e.target.value })}
                className="w-full jp-input px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block jp-label mb-1">Base Retention (Days)</label>
              <input
                type="number"
                min={1}
                max={30}
                value={settings.jobRetentionDays}
                onChange={(e) =>
                  setSettings({ ...settings, jobRetentionDays: Number(e.target.value) })
                }
                className="w-full jp-input px-3 py-1.5 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block jp-label mb-1">70%+ Retention (Days)</label>
              <input
                type="number"
                min={7}
                max={90}
                value={settings.highMatchRetentionDays ?? 30}
                onChange={(e) =>
                  setSettings({ ...settings, highMatchRetentionDays: Number(e.target.value) })
                }
                className="w-full jp-input px-3 py-1.5 text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-3">
            {BOARD_GROUPS.map((grp) => (
              <div key={grp.title} className="space-y-1.5">
                <div className="jp-section-kicker">{grp.title}</div>
                <div className="flex flex-wrap gap-1.5">
                  {grp.items.map(([id, label]) => {
                    const active = settings.enabledBoards.includes(id);
                    return (
                      <button
                        type="button"
                        key={id}
                        onClick={() => toggleBoard(id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] border transition ${
                          active
                            ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-medium'
                            : 'bg-[#0c0c0e] border-white/[0.08] text-zinc-400 hover:text-zinc-200 hover:border-white/[0.15]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div>
            <label className="block jp-label mb-1">Search Keywords (comma-separated)</label>
            <input
              value={settings.searchQueries.join(', ')}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  searchQueries: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="Business Administration Intern, İşletme Stajyeri, Finance Intern, Marketing Intern, Management Trainee"
              className="w-full jp-input px-3 py-1.5 text-xs"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block jp-label">
                Excluded Title Keywords (comma-separated, optional)
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSettings({
                      ...settings,
                      excludedKeywords: [
                        'software engineer',
                        'software developer',
                        'yazılım mühendisi',
                        'backend',
                        'frontend',
                        'full stack',
                        'devops',
                        'siber güvenlik',
                        'cybersecurity',
                        'embedded',
                        'gömülü sistem',
                        'it specialist',
                        'it manager',
                        'data engineer',
                        'makine mühendisi',
                        'elektrik mühendisi',
                        'inşaat mühendisi',
                        'mekanik',
                      ],
                    })
                  }
                  className="jp-btn-secondary px-2 py-0.5 text-[10px]"
                >
                  Business Admin Preset
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSettings({
                      ...settings,
                      excludedKeywords: [
                        'sales representative',
                        'satış uzman',
                        'pazarlama uzman',
                        'muhasebe',
                        'accounting',
                        'recruiter',
                        'talent acquisition',
                        'insan kaynakları',
                        'avukat',
                        'müşteri temsilcisi',
                      ],
                    })
                  }
                  className="jp-btn-secondary px-2 py-0.5 text-[10px]"
                >
                  Engineering Preset
                </button>
                <button
                  type="button"
                  onClick={() => setSettings({ ...settings, excludedKeywords: [] })}
                  className="jp-btn-secondary px-2 py-0.5 text-[10px]"
                >
                  Clear
                </button>
              </div>
            </div>
            <input
              value={(settings.excludedKeywords || []).join(', ')}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  excludedKeywords: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="Leave empty for any career field, or add unwanted keywords..."
              className="w-full jp-input px-3 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="block jp-label mb-1">
              Custom Career / University Career-Center / Technopark URLs
            </label>
            <input
              value={settings.customCareerUrls.join(', ')}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  customCareerUrls: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="https://boards.greenhouse.io/company, https://example-university.edu/careers"
              className="w-full jp-input px-3 py-1.5 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block jp-label mb-1">
              Obsidian Brain / Markdown Vault Path (optional)
            </label>
            <input
              value={settings.obsidianBrainDir || ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  obsidianBrainDir: e.target.value,
                })
              }
              placeholder="Leave blank if unused, or e.g. /obsidian-brain or C:/Users/you/Brain"
              className="w-full jp-input px-3 py-1.5 text-xs font-mono"
            />
          </div>
        </div>

        {/* Card 4: Auto-Apply Rules + LinkedIn + SMTP */}
        <div className="space-y-4">
          <div className="jp-panel p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-zinc-400" />
              <h3 className="text-sm font-semibold text-zinc-100">Auto-Apply Engine</h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="flex items-center gap-2 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={settings.autoApplyEnabled}
                  onChange={(e) =>
                    setSettings({ ...settings, autoApplyEnabled: e.target.checked })
                  }
                />
                Scheduled Auto-Apply
              </label>
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={settings.frictionlessAutoApplyOnly ?? true}
                  onChange={(e) =>
                    setSettings({ ...settings, frictionlessAutoApplyOnly: e.target.checked })
                  }
                />
                Hybrid Triage (CAPTCHA-free submit + packet prep)
              </label>
              <label className="flex items-center gap-2 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={settings.linkedinEasyApplyOnly}
                  onChange={(e) =>
                    setSettings({ ...settings, linkedinEasyApplyOnly: e.target.checked })
                  }
                />
                LinkedIn Easy Apply Filter
              </label>
              <label className="flex items-center gap-2 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={settings.emailAutoApplyEnabled}
                  onChange={(e) =>
                    setSettings({ ...settings, emailAutoApplyEnabled: e.target.checked })
                  }
                />
                Allow Direct SMTP Apply
              </label>
              <div>
                <label className="block jp-label mb-1">Execution Mode</label>
                <select
                  value={settings.autoApplyMode}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      autoApplyMode: e.target.value as 'ats_only' | 'all',
                    })
                  }
                  className="w-full jp-input px-2.5 py-1.5 text-xs"
                >
                  <option value="ats_only">ATS + Easy Apply + Email Only</option>
                  <option value="all">All Forms (Include Generic Career Forms)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block jp-label mb-1">Min Match Score (%)</label>
                <input
                  type="number"
                  value={settings.minMatchScore}
                  onChange={(e) =>
                    setSettings({ ...settings, minMatchScore: Number(e.target.value) })
                  }
                  className="w-full jp-input px-3 py-1.5 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block jp-label mb-1">Max Daily Submissions</label>
                <input
                  type="number"
                  value={settings.maxDailyApplies}
                  onChange={(e) =>
                    setSettings({ ...settings, maxDailyApplies: Number(e.target.value) })
                  }
                  className="w-full jp-input px-3 py-1.5 text-xs font-mono tabular-nums"
                />
              </div>
            </div>

            {/* LinkedIn Cookie */}
            <div className="pt-3 border-t border-white/[0.06] space-y-2">
              <div className="jp-label">LinkedIn Session (li_at cookie)</div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={liAtCookie}
                  onChange={(e) => setLiAtCookie(e.target.value)}
                  placeholder="Paste li_at cookie value..."
                  className="flex-1 jp-input px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    setCookieMsg('');
                    try {
                      await apiFetch('/api/browser/linkedin-cookie', {
                        method: 'POST',
                        body: JSON.stringify({ liAt: liAtCookie }),
                      });
                      setLiAtCookie('');
                      setCookieMsg('LinkedIn cookie imported.');
                    } catch (err) {
                      setCookieMsg(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className="jp-btn-secondary px-3 py-1.5 text-xs"
                >
                  Save Cookie
                </button>
              </div>
              {cookieMsg && <p className="text-[11px] text-emerald-400">{cookieMsg}</p>}
            </div>
          </div>

          {/* Email & SMTP */}
          <div className="jp-panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-zinc-400" />
                <h3 className="text-sm font-semibold text-zinc-100">SMTP &amp; Alerts</h3>
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={settings.emailEnabled}
                  onChange={(e) =>
                    setSettings({ ...settings, emailEnabled: e.target.checked })
                  }
                />
                Email Alerts
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                value={settings.smtpHost}
                onChange={(e) => setSettings({ ...settings, smtpHost: e.target.value })}
                placeholder="SMTP Host (smtp.gmail.com)"
                className="jp-input px-3 py-1.5 text-xs font-mono"
              />
              <input
                type="number"
                value={settings.smtpPort}
                onChange={(e) => setSettings({ ...settings, smtpPort: Number(e.target.value) })}
                placeholder="Port (587)"
                className="jp-input px-3 py-1.5 text-xs font-mono tabular-nums"
              />
              <input
                value={settings.smtpUser}
                onChange={(e) => setSettings({ ...settings, smtpUser: e.target.value })}
                placeholder="SMTP User"
                className="jp-input px-3 py-1.5 text-xs"
              />
              <input
                type="password"
                value={settings.smtpPass}
                onChange={(e) => setSettings({ ...settings, smtpPass: e.target.value })}
                placeholder={settings.hasSmtpPass ? '•••••••• (saved)' : 'SMTP App Password'}
                className="jp-input px-3 py-1.5 text-xs"
              />
            </div>

            <div className="flex gap-2">
              <input
                value={settings.notifyEmail}
                onChange={(e) => setSettings({ ...settings, notifyEmail: e.target.value })}
                placeholder="Notification Recipient Email"
                className="flex-1 jp-input px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  setEmailMsg('');
                  try {
                    await apiFetch('/api/settings/test-email', { method: 'POST' });
                    setEmailMsg('Test email sent.');
                  } catch (err) {
                    setEmailMsg(err instanceof Error ? err.message : String(err));
                  }
                }}
                className="jp-btn-secondary px-3 py-1.5 text-xs"
              >
                Test Email
              </button>
            </div>
            {emailMsg && <p className="text-[11px] text-emerald-400">{emailMsg}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
