import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  FileCheck2,
  FileText,
  Loader2,
  MessageSquare,
  PenTool,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../api.js';
import {
  AssistantDocType,
  JobRecord,
  MemoryItem,
  ObsidianSyncStatus,
  SavedAssistantDocument,
} from '../types.js';

interface ContextPreviewPayload {
  job: JobRecord | null;
  suggestedLanguage: 'tr' | 'en';
  matchedMemories: Array<{
    id: number;
    category: string;
    title: string;
    source: string;
    snippet: string;
  }>;
  holdGuardrails: string[];
  styleProfile: {
    formality: string;
    avgSentenceWords: number;
    sentenceCadence: string;
    englishSampleCount: number;
    turkishSampleCount: number;
    brainStyleRulesCount: number;
    englishTraitSummary: string;
    turkishTraitSummary: string;
  };
  obsidianStatus: ObsidianSyncStatus;
  missingSignals: string[];
}

interface ChatPageProps {
  messages: Array<{ id: number; role: string; content: string; mode: string }>;
  setMessages: React.Dispatch<
    React.SetStateAction<Array<{ id: number; role: string; content: string; mode: string }>>
  >;
  memories: MemoryItem[];
  jobs: JobRecord[];
  initialJobId?: number | null;
  onMemoriesUpdated: () => Promise<void>;
  onJobUpdated?: () => Promise<void>;
}

const DOC_TYPES: Array<{
  id: AssistantDocType;
  label: string;
  hint: string;
}> = [
  {
    id: 'internship_motivation',
    label: 'Internship Motivation Letter',
    hint: 'Tailored staj / Erasmus+ traineeship motivation letter',
  },
  {
    id: 'cover_letter',
    label: 'Job Cover Letter',
    hint: 'Full-time or part-time application cover letter',
  },
  {
    id: 'application_email',
    label: 'Customized Application Email',
    hint: 'Ready-to-send email with Subject/Konu + concise body',
  },
  {
    id: 'company_intro',
    label: 'Company Introduction',
    hint: 'Short LinkedIn / recruiter / career-portal intro (60–115w)',
  },
  {
    id: 'question_answer',
    label: 'Application Question Answers',
    hint: 'Direct first-person answers to open Ashby/Greenhouse prompts',
  },
  {
    id: 'cv_summary',
    label: 'CV Summary & Bio',
    hint: '2–4 sentence factual CV header summary & professional intro',
  },
  {
    id: 'freeform',
    label: 'General Writing Request',
    hint: 'Custom career writing outside standard templates',
  },
];

const QUICK_REFINEMENTS = [
  'Make it ~25% shorter and tighter',
  'Make the tone more conversational and less formal',
  'Emphasize concrete technical mechanisms and hands-on work',
  'Rewrite naturally in Turkish',
  'Rewrite naturally in English',
];

const QUICK_CHAT_PROMPTS = [
  'Scan Turkish and EU sources for internships now',
  'List jobs currently ready for auto-apply',
  'Interview me to capture missing project details',
];

export default function ChatPage({
  messages,
  setMessages,
  memories,
  jobs,
  initialJobId,
  onMemoriesUpdated,
  onJobUpdated,
}: ChatPageProps) {
  const [workspaceView, setWorkspaceView] = useState<'studio' | 'chat'>('studio');

  // Writing Studio state
  const [sourceMode, setSourceMode] = useState<'pipeline' | 'custom'>(
    initialJobId || jobs.length > 0 ? 'pipeline' : 'custom'
  );
  const [selectedJobId, setSelectedJobId] = useState<number | null>(
    initialJobId ?? (jobs[0]?.id || null)
  );
  const [jobSearch, setJobSearch] = useState('');
  const [customCompany, setCustomCompany] = useState('');
  const [customRole, setCustomRole] = useState('');
  const [customJobDescription, setCustomJobDescription] = useState('');

  const [docType, setDocType] = useState<AssistantDocType>('internship_motivation');
  const [language, setLanguage] = useState<'auto' | 'en' | 'tr'>('auto');
  const [applicationQuestions, setApplicationQuestions] = useState('');
  const [extraInstructions, setExtraInstructions] = useState('');

  const [contextPreview, setContextPreview] = useState<ContextPreviewPayload | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);

  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftLang, setDraftLang] = useState<'tr' | 'en'>('en');
  const [usedFacts, setUsedFacts] = useState<string[]>([]);
  const [missingFacts, setMissingFacts] = useState<string[]>([]);
  const [refinementText, setRefinementText] = useState('');
  const [activeSavedDocId, setActiveSavedDocId] = useState<number | null>(null);

  const [generating, setGenerating] = useState(false);
  const [savingDoc, setSavingDoc] = useState(false);
  const [copied, setCopied] = useState(false);
  const [studioMsg, setStudioMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [savedDocs, setSavedDocs] = useState<SavedAssistantDocument[]>([]);
  const [docFilterScope, setDocFilterScope] = useState<'job' | 'all'>('all');

  // Chat & Interview state
  const [chatInput, setChatInput] = useState('');
  const [chatMode, setChatMode] = useState<'chat' | 'interview'>('chat');
  const [chatBusy, setChatBusy] = useState(false);
  const [lastLearned, setLastLearned] = useState<string[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (initialJobId) {
      setSourceMode('pipeline');
      setSelectedJobId(initialJobId);
      setWorkspaceView('studio');
    }
  }, [initialJobId]);

  useEffect(() => {
    loadSavedDocuments();
  }, []);

  useEffect(() => {
    const activeJob =
      sourceMode === 'pipeline' && selectedJobId
        ? jobs.find((j) => j.id === selectedJobId) || null
        : null;
    if (activeJob) {
      if (activeJob.isInternship && docType === 'cover_letter') {
        setDocType('internship_motivation');
      } else if (!activeJob.isInternship && docType === 'internship_motivation') {
        setDocType('cover_letter');
      }
      if (
        activeJob.missingQuestions &&
        activeJob.missingQuestions.length > 0 &&
        !applicationQuestions.trim()
      ) {
        setApplicationQuestions(activeJob.missingQuestions.map((q) => q.label).join('\n\n'));
      }
    }
  }, [selectedJobId, sourceMode]);

  useEffect(() => {
    let cancelled = false;
    async function loadPreview() {
      setLoadingContext(true);
      try {
        const res = await apiFetch<ContextPreviewPayload>('/api/assistant/context', {
          method: 'POST',
          body: JSON.stringify({
            jobId: sourceMode === 'pipeline' ? selectedJobId : null,
            customJobText:
              sourceMode === 'custom'
                ? `${customRole} ${customCompany}\n${customJobDescription}`
                : undefined,
            queryText: `${applicationQuestions} ${extraInstructions}`.trim(),
          }),
        });
        if (!cancelled) setContextPreview(res);
      } catch {
        // Ignore transient preview error
      } finally {
        if (!cancelled) setLoadingContext(false);
      }
    }
    const timer = setTimeout(loadPreview, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sourceMode, selectedJobId, customCompany, customRole, customJobDescription]);

  async function loadSavedDocuments() {
    try {
      const res = await apiFetch<{ documents: SavedAssistantDocument[] }>(
        '/api/assistant/documents'
      );
      setSavedDocs(res.documents || []);
    } catch {
      // Ignore load error
    }
  }

  async function handleGenerate(feedbackOverride?: string) {
    setGenerating(true);
    setStudioMsg(null);
    const feedback = (feedbackOverride ?? refinementText).trim();
    try {
      const res = await apiFetch<{
        docType: AssistantDocType;
        title: string;
        company: string;
        roleTitle: string;
        language: 'tr' | 'en';
        content: string;
        missingFacts: string[];
        usedFacts: string[];
      }>('/api/assistant/generate', {
        method: 'POST',
        body: JSON.stringify({
          docType,
          jobId: sourceMode === 'pipeline' ? selectedJobId : null,
          customCompany: sourceMode === 'custom' ? customCompany : undefined,
          customRole: sourceMode === 'custom' ? customRole : undefined,
          customJobDescription: sourceMode === 'custom' ? customJobDescription : undefined,
          applicationQuestions,
          extraInstructions,
          language,
          previousDraft: feedback && draftContent.trim() ? draftContent : undefined,
          refinementFeedback: feedback || undefined,
        }),
      });
      setDraftTitle(res.title);
      setDraftContent(res.content);
      setDraftLang(res.language);
      setUsedFacts(res.usedFacts || []);
      setMissingFacts(res.missingFacts || []);
      if (feedback) setRefinementText('');
      setActiveSavedDocId(null);
    } catch (err) {
      setStudioMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveDocument(attachToJob = false) {
    if (!draftContent.trim()) return;
    setSavingDoc(true);
    setStudioMsg(null);
    try {
      const activeJob =
        sourceMode === 'pipeline' && selectedJobId
          ? jobs.find((j) => j.id === selectedJobId) || null
          : null;

      if (activeSavedDocId && !attachToJob) {
        const res = await apiFetch<{
          document: SavedAssistantDocument;
          documents: SavedAssistantDocument[];
        }>(`/api/assistant/documents/${activeSavedDocId}`, {
          method: 'PUT',
          body: JSON.stringify({
            title: draftTitle || 'Saved Draft',
            content: draftContent,
            language: draftLang,
            jobId: activeJob ? activeJob.id : null,
          }),
        });
        setSavedDocs(res.documents);
        setStudioMsg({ ok: true, text: 'Updated saved document.' });
      } else {
        const res = await apiFetch<{
          document: SavedAssistantDocument;
          documents: SavedAssistantDocument[];
          attachedPdfFileName?: string;
        }>('/api/assistant/documents', {
          method: 'POST',
          body: JSON.stringify({
            jobId: activeJob ? activeJob.id : null,
            docType,
            title:
              draftTitle ||
              `${DOC_TYPES.find((d) => d.id === docType)?.label || 'Draft'}${
                activeJob ? ` — ${activeJob.company}` : customCompany ? ` — ${customCompany}` : ''
              }`,
            company: activeJob?.company || customCompany,
            roleTitle: activeJob?.title || customRole,
            language: draftLang,
            content: draftContent,
            promptContext: `${applicationQuestions}\n${extraInstructions}`.trim(),
            attachToJob,
          }),
        });
        setSavedDocs(res.documents);
        setActiveSavedDocId(res.document.id);
        if (attachToJob && onJobUpdated) {
          await onJobUpdated();
        }
        setStudioMsg({
          ok: true,
          text: attachToJob
            ? `Saved & attached to ${activeJob?.company || 'job'} (${res.attachedPdfFileName || 'PDF built'}).`
            : 'Saved document to library.',
        });
      }
    } catch (err) {
      setStudioMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingDoc(false);
    }
  }

  async function handleDeleteSavedDoc(id: number) {
    try {
      const res = await apiFetch<{ documents: SavedAssistantDocument[] }>(
        `/api/assistant/documents/${id}`,
        { method: 'DELETE' }
      );
      setSavedDocs(res.documents || []);
      if (activeSavedDocId === id) setActiveSavedDocId(null);
    } catch {
      // Ignore delete error
    }
  }

  function loadDocIntoEditor(doc: SavedAssistantDocument) {
    setDocType(doc.docType);
    setDraftTitle(doc.title);
    setDraftContent(doc.content);
    setDraftLang(doc.language);
    setActiveSavedDocId(doc.id);
    if (doc.jobId && jobs.some((j) => j.id === doc.jobId)) {
      setSourceMode('pipeline');
      setSelectedJobId(doc.jobId);
    } else if (doc.company || doc.roleTitle) {
      setSourceMode('custom');
      setCustomCompany(doc.company);
      setCustomRole(doc.roleTitle);
    }
    setStudioMsg({ ok: true, text: `Loaded "${doc.title}" into editor.` });
  }

  function copyDraft() {
    if (!draftContent.trim()) return;
    navigator.clipboard.writeText(draftContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // Chat effects & submit
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, chatBusy, workspaceView]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [chatInput]);

  async function sendChat(overrideText?: string) {
    const text = (overrideText ?? chatInput).trim();
    if (!text || chatBusy) return;
    if (!overrideText) setChatInput('');
    setChatBusy(true);
    setMessages((prev) => [
      ...prev,
      { id: Date.now(), role: 'user', content: text, mode: chatMode },
    ]);

    try {
      const res = await apiFetch<{ reply: string; learnedMemories: MemoryItem[] }>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: text, mode: chatMode }),
      });
      setMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, role: 'assistant', content: res.reply, mode: chatMode },
      ]);
      if (res.learnedMemories?.length) {
        setLastLearned(res.learnedMemories.map((m) => m.title));
        await onMemoriesUpdated();
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          content: `Error: ${err instanceof Error ? err.message : String(err)}`,
          mode: chatMode,
        },
      ]);
    } finally {
      setChatBusy(false);
    }
  }

  const filteredPipelineJobs = jobs.filter((j) => {
    if (!jobSearch.trim()) return true;
    const q = jobSearch.toLowerCase();
    return (
      j.title.toLowerCase().includes(q) ||
      j.company.toLowerCase().includes(q) ||
      j.location.toLowerCase().includes(q)
    );
  });

  const activePipelineJob =
    sourceMode === 'pipeline' && selectedJobId
      ? jobs.find((j) => j.id === selectedJobId) || null
      : null;

  const visibleSavedDocs =
    docFilterScope === 'job' && activePipelineJob
      ? savedDocs.filter((d) => d.jobId === activePipelineJob.id)
      : savedDocs;

  const wordCount = draftContent.trim() ? draftContent.trim().split(/\s+/).length : 0;

  return (
    <div className="space-y-4">
      {/* Top Mode Switcher */}
      <div className="jp-panel p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            Career Writing Studio &amp; Assistant
          </h2>
          <p className="text-xs text-zinc-500">
            Fact-grounded writing powered by your Obsidian Brain and separated Writing-Style Profile.
          </p>
        </div>

        <div className="flex items-center gap-1 bg-[#0c0c0e] p-1 rounded-lg border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setWorkspaceView('studio')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition ${
              workspaceView === 'studio'
                ? 'bg-zinc-100 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            Writing Studio
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceView('chat')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition ${
              workspaceView === 'chat'
                ? 'bg-zinc-100 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Chat &amp; Interview
          </button>
        </div>
      </div>

      {workspaceView === 'studio' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 5 Cols: Target Selection, Capability Config, and Brain/Style Grounding */}
          <div className="lg:col-span-5 space-y-4">
            {/* 1. Target Context */}
            <div className="jp-panel p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="jp-section-kicker">1 · Target Application Context</span>
                <div className="flex items-center gap-1 bg-[#0c0c0e] p-0.5 rounded-md border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setSourceMode('pipeline')}
                    className={`px-2 py-0.5 rounded text-[11px] transition ${
                      sourceMode === 'pipeline'
                        ? 'bg-zinc-800 text-zinc-100 font-medium'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Pipeline Job ({jobs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSourceMode('custom')}
                    className={`px-2 py-0.5 rounded text-[11px] transition ${
                      sourceMode === 'custom'
                        ? 'bg-zinc-800 text-zinc-100 font-medium'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Custom / Outside Pipeline
                  </button>
                </div>
              </div>

              {sourceMode === 'pipeline' ? (
                jobs.length === 0 ? (
                  <div className="jp-well p-3 text-xs text-zinc-500">
                    No jobs in pipeline yet. Switch to &ldquo;Custom / Outside Pipeline&rdquo; or run a scan first.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      value={jobSearch}
                      onChange={(e) => setJobSearch(e.target.value)}
                      placeholder="Filter pipeline jobs by company, title, or city..."
                      className="w-full jp-input px-2.5 py-1.5 text-xs"
                    />
                    <select
                      value={selectedJobId ?? ''}
                      onChange={(e) =>
                        setSelectedJobId(e.target.value ? Number(e.target.value) : null)
                      }
                      className="w-full jp-input px-2.5 py-2 text-xs"
                    >
                      {filteredPipelineJobs.slice(0, 150).map((j) => (
                        <option key={j.id} value={j.id}>
                          [{j.matchScore}%] {j.company} — {j.title} ({j.location || 'Unspecified'})
                        </option>
                      ))}
                    </select>

                    {activePipelineJob && (
                      <div className="jp-well p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-zinc-100 truncate">
                            {activePipelineJob.title}
                          </span>
                          <span className="font-mono text-[10px] text-emerald-400 shrink-0">
                            {activePipelineJob.language?.toUpperCase() || 'EN'} ·{' '}
                            {activePipelineJob.matchScore}%
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          {activePipelineJob.company} · {activePipelineJob.location}
                        </div>
                        {activePipelineJob.description && (
                          <p className="text-[11px] text-zinc-500 line-clamp-3 pt-1 border-t border-white/[0.05]">
                            {activePipelineJob.description.slice(0, 320)}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block jp-label mb-1">Company (optional)</label>
                      <input
                        value={customCompany}
                        onChange={(e) => setCustomCompany(e.target.value)}
                        placeholder="e.g. Alan, ASELSAN, Cloudflare"
                        className="w-full jp-input px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block jp-label mb-1">Role Title (optional)</label>
                      <input
                        value={customRole}
                        onChange={(e) => setCustomRole(e.target.value)}
                        placeholder="e.g. Cybersecurity Intern"
                        className="w-full jp-input px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block jp-label mb-1">
                      Job Description / Company Context (optional)
                    </label>
                    <textarea
                      rows={4}
                      value={customJobDescription}
                      onChange={(e) => setCustomJobDescription(e.target.value)}
                      placeholder="Paste the job posting, company summary, or requirements here..."
                      className="w-full jp-input px-2.5 py-1.5 text-xs leading-relaxed"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 2. Writing Capability & Prompt Controls */}
            <div className="jp-panel p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="jp-section-kicker">2 · Document Type &amp; Controls</span>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as 'auto' | 'en' | 'tr')}
                  className="jp-input px-2 py-1 text-[11px]"
                >
                  <option value="auto">
                    Auto Language (
                    {contextPreview?.suggestedLanguage === 'tr' ? 'Detected TR' : 'Detected EN'})
                  </option>
                  <option value="en">English (EN)</option>
                  <option value="tr">Türkçe (TR)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {DOC_TYPES.map((dt) => {
                  const active = docType === dt.id;
                  return (
                    <button
                      key={dt.id}
                      type="button"
                      onClick={() => setDocType(dt.id)}
                      title={dt.hint}
                      className={`text-left px-2.5 py-2 rounded-lg border text-xs transition ${
                        active
                          ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-medium'
                          : 'bg-[#0c0c0e] border-white/[0.08] text-zinc-300 hover:border-white/[0.18]'
                      }`}
                    >
                      <div className="truncate">{dt.label}</div>
                    </button>
                  );
                })}
              </div>

              {(docType === 'question_answer' || applicationQuestions.trim().length > 0) && (
                <div>
                  <label className="block jp-label mb-1">
                    Application Questions (one or more open-ended questions)
                  </label>
                  <textarea
                    rows={3}
                    value={applicationQuestions}
                    onChange={(e) => setApplicationQuestions(e.target.value)}
                    placeholder={
                      '1. Why do you think you would excel in this role?\n2. What excites you about our engineering culture?'
                    }
                    className="w-full jp-input px-2.5 py-1.5 text-xs leading-relaxed"
                  />
                </div>
              )}

              <div>
                <label className="block jp-label mb-1">
                  Custom Angle / Instructions {docType === 'freeform' ? '(Required)' : '(Optional)'}
                </label>
                <textarea
                  rows={2}
                  value={extraInstructions}
                  onChange={(e) => setExtraInstructions(e.target.value)}
                  placeholder="e.g. Mention zorunlu staj insurance, keep under 180 words, focus on Linux & networking..."
                  className="w-full jp-input px-2.5 py-1.5 text-xs leading-relaxed"
                />
              </div>

              <button
                type="button"
                disabled={generating}
                onClick={() => handleGenerate('')}
                className="w-full jp-btn-primary py-2.5 text-xs flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {generating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PenTool className="w-3.5 h-3.5" />
                )}
                {generating ? 'Drafting in Your Voice...' : 'Generate Tailored Document'}
              </button>
            </div>

            {/* 3. Factual Brain & Writing-Style Inspector */}
            <div className="jp-panel p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-zinc-400" />
                  <span className="jp-section-kicker">3 · Grounding &amp; Voice Separation</span>
                </div>
                {loadingContext && <Loader2 className="w-3 h-3 animate-spin text-zinc-500" />}
              </div>

              {contextPreview && (
                <div className="space-y-2.5 text-xs">
                  {/* Style Profile Summary */}
                  <div className="jp-well p-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-zinc-200">Writing-Style Profile</span>
                      <span className="font-mono text-[10px] text-zinc-400">
                        {contextPreview.styleProfile.englishSampleCount} EN ·{' '}
                        {contextPreview.styleProfile.turkishSampleCount} TR samples
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Register: <span className="text-zinc-300">{contextPreview.styleProfile.formality}</span> ·
                      Avg sentence:{' '}
                      <span className="font-mono text-zinc-300">
                        ~{contextPreview.styleProfile.avgSentenceWords}w
                      </span>
                      {contextPreview.styleProfile.brainStyleRulesCount > 0 && (
                        <span>
                          {' '}
                          · {contextPreview.styleProfile.brainStyleRulesCount} Brain style rule(s)
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Missing Signals */}
                  {contextPreview.missingSignals.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 space-y-1">
                      {contextPreview.missingSignals.map((sig, i) => (
                        <div key={i} className="flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                          <span>{sig}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Matched Factual Memories */}
                  <div className="space-y-1">
                    <div className="text-[11px] text-zinc-400 flex items-center justify-between">
                      <span>Matched Factual Knowledge ({contextPreview.matchedMemories.length})</span>
                      <span className="font-mono text-[10px] text-zinc-500">
                        {contextPreview.obsidianStatus.available ? 'Obsidian Synced' : 'Local DB'}
                      </span>
                    </div>
                    <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                      {contextPreview.matchedMemories.slice(0, 8).map((m) => (
                        <div key={m.id} className="jp-well px-2.5 py-1.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-zinc-200 truncate">{m.title}</span>
                            <span className="font-mono text-[9px] uppercase text-zinc-500 shrink-0">
                              {m.category}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Hold Guardrails */}
                  {contextPreview.holdGuardrails.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-zinc-900/80 border border-white/[0.06] text-[11px] text-zinc-400">
                      <div className="flex items-center gap-1.5 text-zinc-300 font-medium mb-1">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                        Hold-Vault Exclusions Active ({contextPreview.holdGuardrails.length})
                      </div>
                      <div className="text-[10px] text-zinc-500 line-clamp-2">
                        Unfinished / non-publishable Brain notes are automatically excluded from claims.
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right 7 Cols: Editable Document Workspace + Saved Documents Library */}
          <div className="lg:col-span-7 space-y-4">
            <div className="jp-panel p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="Document Title (auto-filled on generation)..."
                  className="min-w-0 w-full sm:flex-1 sm:min-w-[220px] jp-input px-3 py-1.5 text-xs font-medium"
                />
                <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-500">
                  <span>{draftLang.toUpperCase()}</span>
                  <span>·</span>
                  <span>{wordCount} words</span>
                </div>
              </div>

              {studioMsg && (
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    studioMsg.ok
                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                  }`}
                >
                  {studioMsg.text}
                </div>
              )}

              {missingFacts.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 space-y-1">
                  <div className="text-xs font-medium text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Missing / Unverified Details (Omitted — Never Fabricated)
                  </div>
                  <ul className="text-[11px] text-amber-200/90 list-disc list-inside space-y-0.5">
                    {missingFacts.map((mf, idx) => (
                      <li key={idx}>{mf}</li>
                    ))}
                  </ul>
                </div>
              )}

              <textarea
                rows={15}
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                placeholder="Select a pipeline job or paste custom role details on the left, pick a document type, and click Generate Tailored Document. You can also edit or write directly here."
                className="w-full jp-input p-3.5 text-sm leading-relaxed font-sans resize-y min-h-[300px]"
              />

              {usedFacts.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[10px] font-mono uppercase text-zinc-500">
                    Grounded in:
                  </span>
                  {usedFacts.map((uf, i) => (
                    <span
                      key={i}
                      className="text-[10px] px-2 py-0.5 rounded bg-zinc-900 border border-white/[0.07] text-zinc-300"
                    >
                      {uf}
                    </span>
                  ))}
                </div>
              )}

              {/* Iterative Refinement Bar */}
              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_REFINEMENTS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={generating || !draftContent.trim()}
                      onClick={() => handleGenerate(preset)}
                      className="jp-btn-secondary px-2 py-1 text-[11px] disabled:opacity-40"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <div className="flex gap-2">
                  <input
                    value={refinementText}
                    onChange={(e) => setRefinementText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && refinementText.trim() && draftContent.trim()) {
                        e.preventDefault();
                        handleGenerate();
                      }
                    }}
                    placeholder="Refine current draft (e.g. 'Add a sentence on my Linux lab work' or 'Drop the second paragraph')..."
                    className="flex-1 jp-input px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={generating || !draftContent.trim()}
                    onClick={() => handleGenerate()}
                    className="jp-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
                    Regenerate
                  </button>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                <button
                  type="button"
                  disabled={!draftContent.trim()}
                  onClick={copyDraft}
                  className="jp-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-40"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copied ? 'Copied' : 'Copy Text'}
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingDoc || !draftContent.trim()}
                    onClick={() => handleSaveDocument(false)}
                    className="jp-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {activeSavedDocId ? 'Update Saved Doc' : 'Save Document'}
                  </button>

                  {activePipelineJob && (
                    <button
                      type="button"
                      disabled={savingDoc || !draftContent.trim()}
                      onClick={() => handleSaveDocument(true)}
                      className="jp-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      Save &amp; Attach PDF to Job
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Saved Documents Library */}
            <div className="jp-panel p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-zinc-400" />
                  <h3 className="text-sm font-medium text-zinc-100">
                    Saved Application Documents ({visibleSavedDocs.length})
                  </h3>
                </div>
                {activePipelineJob && (
                  <div className="flex items-center gap-1 bg-[#0c0c0e] p-0.5 rounded-md border border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => setDocFilterScope('job')}
                      className={`px-2 py-0.5 rounded text-[11px] transition ${
                        docFilterScope === 'job'
                          ? 'bg-zinc-800 text-zinc-100 font-medium'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Selected Job
                    </button>
                    <button
                      type="button"
                      onClick={() => setDocFilterScope('all')}
                      className={`px-2 py-0.5 rounded text-[11px] transition ${
                        docFilterScope === 'all'
                          ? 'bg-zinc-800 text-zinc-100 font-medium'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      All ({savedDocs.length})
                    </button>
                  </div>
                )}
              </div>

              {visibleSavedDocs.length === 0 ? (
                <p className="text-xs text-zinc-500 py-2">
                  No saved documents yet. Save useful motivation letters, emails, or Q&amp;A responses above to associate them with applications.
                </p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {visibleSavedDocs.map((doc) => (
                    <div
                      key={doc.id}
                      className="jp-well p-3 flex items-start justify-between gap-3 hover:border-white/[0.15] transition"
                    >
                      <button
                        type="button"
                        onClick={() => loadDocIntoEditor(doc)}
                        className="text-left min-w-0 flex-1 space-y-0.5"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-zinc-900 border border-white/[0.08] text-zinc-300">
                            {doc.language}
                          </span>
                          <span className="text-xs font-medium text-zinc-100 truncate">
                            {doc.title}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500 line-clamp-2">{doc.content}</p>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => navigator.clipboard.writeText(doc.content)}
                          className="jp-btn-secondary p-1.5"
                          title="Copy"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSavedDoc(doc.id)}
                          className="jp-btn-secondary p-1.5 text-zinc-400 hover:text-rose-400"
                          title="Delete"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Chat & Interview View */
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 lg:h-[calc(100vh-12rem)]">
          <div className="lg:col-span-3 flex flex-col jp-panel overflow-hidden h-[65dvh] min-h-[420px] lg:h-full">
            <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-zinc-400" />
                <span className="text-sm font-medium text-zinc-100">
                  {chatMode === 'interview' ? 'Profile Discovery Interview' : 'Conversational Assistant'}
                </span>
              </div>
              <div className="flex items-center gap-0.5 bg-[#0c0c0e] p-0.5 rounded-lg border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setChatMode('chat')}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition ${
                    chatMode === 'chat'
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Assistant Chat
                </button>
                <button
                  type="button"
                  onClick={() => setChatMode('interview')}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition ${
                    chatMode === 'interview'
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Interview Mode
                </button>
              </div>
            </div>

            <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              {messages.length === 0 && (
                <div className="text-center text-zinc-400 text-sm py-12 max-w-lg mx-auto space-y-3">
                  <p className="text-zinc-100 font-medium">Conversational Career Assistant</p>
                  <p className="text-xs text-zinc-500">
                    Chat in English or Turkish to run pipeline commands, discuss career strategy, or switch to Interview Mode to capture verified project memories.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-2">
                    {QUICK_CHAT_PROMPTS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => sendChat(q)}
                        className="text-[11px] px-3 py-1.5 jp-btn-secondary"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[82%] rounded-xl px-4 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-zinc-100 text-zinc-950 font-medium'
                        : 'bg-[#0c0c0e] text-zinc-200 border border-white/[0.08]'
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              ))}
              {chatBusy && (
                <div className="flex items-center gap-2 text-xs text-zinc-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Thinking...
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendChat();
              }}
              className="p-3 border-t border-white/[0.06] flex gap-2 items-end"
            >
              <textarea
                ref={inputRef}
                rows={2}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    sendChat();
                  }
                }}
                placeholder={
                  chatMode === 'interview'
                    ? 'Share concrete details about your experience... (Enter to send)'
                    : 'Ask a career question, write in EN or TR, or issue a pipeline command...'
                }
                className="flex-1 resize-none jp-input px-3.5 py-2.5 text-sm leading-relaxed min-h-[48px] max-h-56 overflow-y-auto"
              />
              <button
                type="submit"
                disabled={chatBusy}
                className="jp-btn-primary px-4 h-[48px] text-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" /> Send
              </button>
            </form>
          </div>

          <div className="jp-panel p-4 space-y-4 overflow-y-auto">
            <div>
              <h2 className="text-sm font-medium text-zinc-100">Memory Bank</h2>
              <p className="text-xs text-zinc-500 mt-0.5 font-mono tabular-nums">
                {memories.length} indexed memories
              </p>
            </div>
            {lastLearned.length > 0 && (
              <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 space-y-1">
                <div className="jp-section-kicker text-emerald-300">Captured</div>
                {lastLearned.map((t, i) => (
                  <div key={i} className="text-xs text-emerald-200">
                    · {t}
                  </div>
                ))}
              </div>
            )}
            <div className="space-y-1.5">
              <div className="jp-section-kicker">Recent Entries</div>
              {memories.slice(0, 8).map((m) => (
                <div key={m.id} className="p-2.5 jp-well text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                    {m.category}
                  </span>
                  <div className="font-medium text-zinc-200 mt-0.5">{m.title}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
