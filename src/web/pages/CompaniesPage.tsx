import React, { useState } from 'react';
import { Building2, Search, Trash2 } from 'lucide-react';
import { apiFetch } from '../api.js';
import {
  AlignedCompanyRecord,
  formatAgeAndRemaining,
  GroupedAlignedCompany,
} from '../types.js';

interface CompaniesPageProps {
  alignedEntries: AlignedCompanyRecord[];
  alignedGrouped: GroupedAlignedCompany[];
  onRefresh: () => Promise<void>;
}

export default function CompaniesPage({
  alignedEntries,
  alignedGrouped,
  onRefresh,
}: CompaniesPageProps) {
  const [companySearch, setCompanySearch] = useState('');
  const [companyView, setCompanyView] = useState<'grouped' | 'roles'>('grouped');

  async function removeAlignedEntry(id: number) {
    await apiFetch(`/api/aligned-companies/${id}`, { method: 'DELETE' });
    await onRefresh();
  }

  const q = companySearch.trim().toLowerCase();
  const filteredGrouped = q
    ? alignedGrouped.filter(
        (g) =>
          g.company.toLowerCase().includes(q) ||
          g.roles.some((r) => r.roleTitle.toLowerCase().includes(q))
      )
    : alignedGrouped;
  const filteredEntries = q
    ? alignedEntries.filter(
        (e) => e.company.toLowerCase().includes(q) || e.roleTitle.toLowerCase().includes(q)
      )
    : alignedEntries;

  return (
    <div className="space-y-4">
      <div className="jp-panel p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Aligned Companies Archive (70%+ Fit)
            </h2>
            <p className="text-xs text-zinc-500">
              Permanent log of high-fit employers and roles retained across pipeline cleanups.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs font-mono tabular-nums">
            <span className="px-2.5 py-1 jp-well text-zinc-400">
              Companies <strong className="text-zinc-100 ml-1">{alignedGrouped.length}</strong>
            </span>
            <span className="px-2.5 py-1 jp-well text-zinc-400">
              Roles <strong className="text-zinc-100 ml-1">{alignedEntries.length}</strong>
            </span>
            <span className="px-2.5 py-1 jp-well text-zinc-400">
              Peak <strong className="text-emerald-400 ml-1">{alignedEntries[0]?.matchScore ?? 0}%</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-0 w-full sm:flex-1 sm:min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={companySearch}
              onChange={(e) => setCompanySearch(e.target.value)}
              placeholder="Filter by company or role title..."
              className="w-full jp-input pl-9 pr-3 py-1.5 text-xs"
            />
          </div>
          <div className="flex items-center bg-[#0c0c0e] p-0.5 rounded-lg border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setCompanyView('grouped')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition ${
                companyView === 'grouped'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              By Company
            </button>
            <button
              type="button"
              onClick={() => setCompanyView('roles')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition ${
                companyView === 'roles'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              All Roles
            </button>
          </div>
        </div>
      </div>

      {companyView === 'grouped' ? (
        <div className="space-y-3">
          {filteredGrouped.length === 0 && (
            <div className="jp-panel p-10 text-center text-xs text-zinc-500">
              No aligned companies recorded yet. Roles scoring 70% or higher archive here automatically.
            </div>
          )}
          {filteredGrouped.map((group) => (
            <div key={group.company} className="jp-panel p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-zinc-400" />
                    <h3 className="text-sm font-semibold text-zinc-100">{group.company}</h3>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-white/[0.07] text-zinc-400">
                      {group.roleCount} {group.roleCount === 1 ? 'role' : 'roles'}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-zinc-500 mt-0.5">
                    Last seen {formatAgeAndRemaining(group.lastSeenAt).ageLabel}
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-lg font-semibold font-mono tabular-nums text-emerald-400">
                    {group.highestScore}%
                  </div>
                  <div className="jp-section-kicker">Peak Fit</div>
                </div>
              </div>

              <div className="space-y-2">
                {group.roles.map((role) => (
                  <div key={role.id} className="jp-well p-3 space-y-1.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-zinc-100">{role.roleTitle}</span>
                        <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-zinc-900 border border-white/[0.07] text-zinc-300">
                          {role.source}
                        </span>
                        {role.location && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#111114] border border-white/[0.06] text-zinc-400">
                            {role.location}
                          </span>
                        )}
                        {role.timesSeen > 1 && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#111114] border border-white/[0.06] text-zinc-500">
                            {role.timesSeen}x
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono tabular-nums text-xs font-semibold text-emerald-400">
                          {role.matchScore}%
                        </span>
                        {role.url && (
                          <a
                            href={role.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] text-zinc-300 hover:text-white underline underline-offset-2"
                          >
                            Open ↗
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => removeAlignedEntry(role.id)}
                          className="text-zinc-600 hover:text-rose-400 transition"
                          title="Remove entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {role.matchSummary && (
                      <p className="text-xs text-zinc-400 leading-relaxed">{role.matchSummary}</p>
                    )}
                    {role.missingSkills.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {role.missingSkills.map((sk, idx) => (
                          <span
                            key={idx}
                            className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-amber-300"
                          >
                            Gap: {sk}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredEntries.length === 0 && (
            <div className="jp-panel p-10 text-center text-xs text-zinc-500">
              No matching 70%+ roles found.
            </div>
          )}
          {filteredEntries.map((role) => (
            <div key={role.id} className="jp-panel p-4 space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-zinc-900 border border-white/[0.07] text-zinc-300">
                      {role.source}
                    </span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#0c0c0e] border border-white/[0.06] text-zinc-500">
                      Seen {role.timesSeen}x
                    </span>
                  </div>
                  <h3 className="text-sm font-medium text-zinc-100 mt-1.5">{role.roleTitle}</h3>
                  <p className="text-xs text-zinc-400">
                    {role.company}
                    {role.location ? ` · ${role.location}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums text-base font-semibold text-emerald-400">
                    {role.matchScore}%
                  </span>
                  {role.url && (
                    <a
                      href={role.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-zinc-300 hover:text-white underline underline-offset-2"
                    >
                      Open ↗
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => removeAlignedEntry(role.id)}
                    className="text-zinc-600 hover:text-rose-400 transition"
                    title="Remove entry"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {role.matchSummary && (
                <p className="text-xs text-zinc-400 leading-relaxed">{role.matchSummary}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
