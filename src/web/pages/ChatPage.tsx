import React, { useLayoutEffect, useRef, useState } from 'react';
import { Loader2, MessageSquare, Send } from 'lucide-react';
import { apiFetch } from '../api.js';
import { MemoryItem } from '../types.js';

interface ChatPageProps {
  messages: Array<{ id: number; role: string; content: string; mode: string }>;
  setMessages: React.Dispatch<
    React.SetStateAction<Array<{ id: number; role: string; content: string; mode: string }>>
  >;
  memories: MemoryItem[];
  onMemoriesUpdated: () => Promise<void>;
}

const QUICK_PROMPTS = [
  'Scan Turkish and EU sources for internships now',
  'Run auto-apply queue on ready high-match jobs',
  'List jobs currently ready for auto-apply',
  'Interview me to sharpen my technical profile',
];

export default function ChatPage({
  messages,
  setMessages,
  memories,
  onMemoriesUpdated,
}: ChatPageProps) {
  const [chatInput, setChatInput] = useState('');
  const [chatMode, setChatMode] = useState<'chat' | 'interview'>('chat');
  const [chatBusy, setChatBusy] = useState(false);
  const [lastLearned, setLastLearned] = useState<string[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, chatBusy]);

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
    setMessages((prev) => [...prev, { id: Date.now(), role: 'user', content: text, mode: chatMode }]);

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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 h-[calc(100vh-8.5rem)]">
      <div className="lg:col-span-3 flex flex-col jp-panel overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-zinc-400" />
            <span className="text-sm font-medium text-zinc-100">
              {chatMode === 'interview' ? 'Discovery Interview' : 'Career Twin Assistant'}
            </span>
          </div>
          <div className="flex items-center gap-0.5 bg-[#0c0c0e] p-0.5 rounded-lg border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setChatMode('chat')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition ${
                chatMode === 'chat' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Commands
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
              <p className="text-zinc-100 font-medium">Career Twin Assistant</p>
              <p className="text-xs text-zinc-500">
                Issue pipeline commands, query stored roles, or switch to Interview Mode to capture verified project details.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {QUICK_PROMPTS.map((q) => (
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
                className={`max-w-[82%] rounded-xl px-4 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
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
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Processing...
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
                ? 'Answer the question... (Enter to send)'
                : 'Issue a command or share project details...'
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
          <h2 className="text-sm font-medium text-zinc-100">Memory Context</h2>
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
  );
}
