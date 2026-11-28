import React, { useState } from 'react';
import { Globe, Loader2 } from 'lucide-react';
import { apiFetch, getToken } from '../api.js';
import { ApplicationLog } from '../types.js';

export default function FormFillerPage() {
  const [fillUrl, setFillUrl] = useState('');
  const [fillInstructions, setFillInstructions] = useState('');
  const [fillAutoSubmit, setFillAutoSubmit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ApplicationLog | null>(null);
  const [detectedStrategy, setDetectedStrategy] = useState('');
  const [error, setError] = useState('');

  async function runFillUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!fillUrl.trim() || busy) return;
    setBusy(true);
    setResult(null);
    setError('');
    try {
      const res = await apiFetch<{ application: ApplicationLog; detectedStrategy?: string }>(
        '/api/fill-url',
        {
          method: 'POST',
          body: JSON.stringify({
            url: fillUrl.trim(),
            instructions: fillInstructions.trim() || undefined,
            autoSubmit: fillAutoSubmit,
          }),
        }
      );
      setResult(res.application);
      setDetectedStrategy(res.detectedStrategy || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <form onSubmit={runFillUrl} className="jp-panel p-5 space-y-4 h-fit">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Universal Form Runner</h2>
          <p className="text-xs text-zinc-500 mt-1">
            Execute multi-step Playwright form filling against Greenhouse, Lever, Ashby, Workable, SmartRecruiters, or company career URLs.
          </p>
        </div>

        <div>
          <label className="block jp-label mb-1">Target Application URL</label>
          <input
            type="url"
            required
            value={fillUrl}
            onChange={(e) => setFillUrl(e.target.value)}
            placeholder="https://boards.greenhouse.io/company/jobs/12345"
            className="w-full jp-input px-3 py-2 text-xs font-mono"
          />
        </div>

        <div>
          <label className="block jp-label mb-1">Additional Instructions</label>
          <textarea
            rows={3}
            value={fillInstructions}
            onChange={(e) => setFillInstructions(e.target.value)}
            placeholder="e.g. Applying via mandatory internship (Zorunlu Staj) / Erasmus+..."
            className="w-full jp-input px-3 py-2 text-xs"
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={fillAutoSubmit}
            onChange={(e) => setFillAutoSubmit(e.target.checked)}
          />
          Auto-submit after filling (uncheck for Dry-Run preview screenshot)
        </label>

        {error && <p className="text-xs text-rose-400">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="w-full jp-btn-primary py-2 text-xs flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
          {busy ? 'Executing Form Runner...' : fillAutoSubmit ? 'Fill & Submit' : 'Dry-Run Fill'}
        </button>
      </form>

      <div className="jp-panel p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-100">Execution Trace</h3>
          {detectedStrategy && (
            <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-zinc-900 border border-white/[0.08] text-zinc-300">
              {detectedStrategy}
            </span>
          )}
        </div>

        {!result ? (
          <p className="text-xs text-zinc-500">
            Run a target URL to inspect mapped fields, step trace, and verification screenshots.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono px-2 py-0.5 rounded bg-zinc-900 border border-white/[0.08] text-zinc-200 uppercase text-[10px]">
                {result.status}
              </span>
              <span className="text-zinc-400">{result.notes}</span>
            </div>

            {result.stepsLog?.length > 0 && (
              <div className="jp-well p-3 space-y-1">
                <div className="jp-section-kicker">Steps Executed</div>
                {result.stepsLog.map((s, idx) => (
                  <div key={idx} className="font-mono text-[11px] text-zinc-300">
                    {idx + 1}. {s}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1 max-h-52 overflow-y-auto">
              {Object.entries(result.filledFields).map(([k, v]) => (
                <div key={k} className="p-2 jp-well text-xs">
                  <span className="font-mono text-[11px] text-zinc-500">{k}: </span>
                  <span className="text-zinc-200">{v}</span>
                </div>
              ))}
            </div>

            {result.afterScreenshot && (
              <div>
                <div className="jp-label mb-1">Result Screenshot</div>
                <img
                  src={`/files/screenshots/${result.afterScreenshot}?token=${encodeURIComponent(getToken())}`}
                  alt="After fill"
                  className="rounded-lg border border-white/[0.08] w-full"
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
