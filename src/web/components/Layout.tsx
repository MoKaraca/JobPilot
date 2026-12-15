import React, { useState } from 'react';
import {
  AlertCircle,
  Bell,
  Brain,
  Briefcase,
  Building2,
  Globe,
  LayoutDashboard,
  MessageSquare,
  RefreshCw,
  Settings,
} from 'lucide-react';
import {
  AutomationSettings,
  HealthPayload,
  NotificationItem,
  Tab,
} from '../types.js';

interface LayoutProps {
  tab: Tab;
  setTab: (tab: Tab) => void;
  health: HealthPayload | null;
  settings: AutomationSettings | null;
  notifications: NotificationItem[];
  onMarkNotificationsRead: () => void;
  onToggleInternational: (
    enabled: boolean,
    searchScope?: 'domestic' | 'international' | 'both',
    internshipOnly?: boolean
  ) => Promise<void>;
  onQuickScan: () => Promise<void>;
  scanBusy: boolean;
  badges: {
    new24h: number;
    needsAttention: number;
    companies: number;
  };
  children: React.ReactNode;
}

const TAB_TITLES: Record<Tab, { title: string; subtitle: string }> = {
  dashboard: { title: 'Overview', subtitle: 'Pipeline status, triage queue & scanner telemetry' },
  jobs: { title: 'Pipeline', subtitle: 'Discovered roles, match scoring & assisted application' },
  companies: { title: 'Companies', subtitle: 'Permanent archive of 70%+ aligned employers' },
  brain: { title: 'Profile & Brain', subtitle: 'Verified identity, static CVs & Obsidian sync' },
  chat: { title: 'Assistant', subtitle: 'Career twin Q&A and discovery interview' },
  fill: { title: 'Form Runner', subtitle: 'Direct URL Playwright multi-step auto-filler' },
  settings: { title: 'Settings', subtitle: 'AI provider, search scope, boards & schedules' },
};

export default function Layout({
  tab,
  setTab,
  health,
  settings,
  notifications,
  onMarkNotificationsRead,
  onToggleInternational,
  onQuickScan,
  scanBusy,
  badges,
  children,
}: LayoutProps) {
  const [showNotifs, setShowNotifs] = useState(false);
  const unreadCount = notifications.filter((n) => !n.read).length;

  const navGroups: Array<{
    group: string;
    items: Array<{
      id: Tab;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      badgeCount?: number;
      badgeTone?: 'amber' | 'emerald' | 'neutral';
    }>;
  }> = [
    {
      group: 'Workspace',
      items: [
        {
          id: 'dashboard',
          label: 'Overview',
          icon: LayoutDashboard,
          badgeCount: badges.needsAttention || undefined,
          badgeTone: 'amber',
        },
        {
          id: 'jobs',
          label: 'Pipeline',
          icon: Briefcase,
          badgeCount: badges.new24h || undefined,
          badgeTone: 'emerald',
        },
        {
          id: 'companies',
          label: 'Companies',
          icon: Building2,
          badgeCount: badges.companies || undefined,
          badgeTone: 'neutral',
        },
        { id: 'fill', label: 'Form Runner', icon: Globe },
      ],
    },
    {
      group: 'Intelligence',
      items: [
        { id: 'brain', label: 'Profile & Brain', icon: Brain },
        { id: 'chat', label: 'Assistant', icon: MessageSquare },
      ],
    },
    {
      group: 'System',
      items: [{ id: 'settings', label: 'Settings', icon: Settings }],
    },
  ];

  const allNavItems = navGroups.flatMap((g) => g.items);

  const effectiveIntl =
    Boolean(settings?.internationalInternshipsEnabled) ||
    (!settings?.internshipOnly && settings?.searchScope !== 'domestic');

  const activeScope: 'domestic' | 'both' | 'international' = effectiveIntl
    ? settings?.searchScope === 'international'
      ? 'international'
      : settings?.searchScope === 'domestic'
        ? 'domestic'
        : 'both'
    : 'domestic';

  const internshipOnly = Boolean(settings?.internshipOnly);

  const todayTokens =
    (health?.aiUsage?.today?.promptTokens || 0) +
    (health?.aiUsage?.today?.completionTokens || 0);

  const providerName =
    health?.aiInfo?.provider === 'mistral'
      ? 'Mistral'
      : health?.aiInfo?.provider === 'openai_compatible'
        ? 'Custom API'
        : 'Gemini';

  const currentHeader = TAB_TITLES[tab];

  function renderBadge(count?: number, tone?: 'amber' | 'emerald' | 'neutral') {
    if (!count) return null;
    const cls =
      tone === 'amber'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/25'
        : tone === 'emerald'
          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'
          : 'bg-zinc-800 text-zinc-300 border-white/10';
    return (
      <span className={`font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded border ${cls}`}>
        {count}
      </span>
    );
  }

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100 flex">
      {/* Fixed Left Navigation Rail */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0c0c0e] border-r border-white/[0.06] z-40">
        {/* Brand */}
        <div className="h-14 px-4 border-b border-white/[0.06] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-zinc-100 text-zinc-950 flex items-center justify-center shrink-0">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="5" height="5" rx="1" fill="currentColor" />
                <rect x="9" y="2" width="5" height="5" rx="1" fill="currentColor" fillOpacity="0.35" />
                <rect x="2" y="9" width="5" height="5" rx="1" fill="currentColor" fillOpacity="0.35" />
                <rect x="9" y="9" width="5" height="5" rx="1" fill="currentColor" />
              </svg>
            </div>
            <span className="font-semibold text-sm tracking-tight text-zinc-100">JobPilot</span>
          </div>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.07] text-zinc-400">
            v2.6
          </span>
        </div>

        {/* Grouped Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {navGroups.map((group) => (
            <div key={group.group} className="space-y-1">
              <div className="px-2.5 pb-1 jp-section-kicker">{group.group}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[13px] transition border ${
                      active
                        ? 'bg-white/[0.07] border-white/[0.09] text-zinc-100 font-medium'
                        : 'bg-transparent border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.03]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-zinc-100' : 'text-zinc-500'}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {renderBadge(item.badgeCount, item.badgeTone)}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* System Status Footer */}
        <div className="p-3 border-t border-white/[0.06] space-y-1.5">
          <button
            type="button"
            onClick={() => setTab('settings')}
            className="w-full p-2 rounded-lg bg-[#111114] border border-white/[0.06] hover:border-white/[0.12] text-left transition space-y-0.5"
          >
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-200">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    health?.aiConfigured ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                {health?.aiConfigured ? providerName : 'AI Unconfigured'}
              </span>
              {todayTokens > 0 && (
                <span className="font-mono tabular-nums text-[10px] text-zinc-500">
                  {todayTokens.toLocaleString()}t
                </span>
              )}
            </div>
            <div className="font-mono text-[10px] text-zinc-500 truncate pl-3">
              {health?.aiConfigured ? health.aiInfo?.fastModel || 'Ready' : 'Configure API key'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTab('brain')}
            className="w-full px-2 py-1.5 rounded-lg hover:bg-white/[0.03] text-left transition flex items-center justify-between"
          >
            <span className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  health?.obsidianBrain?.available ? 'bg-emerald-400' : 'bg-zinc-600'
                }`}
              />
              {health?.obsidianBrain?.available ? 'Brain Synced' : 'Local Baseline'}
            </span>
            <span className="font-mono tabular-nums text-[10px] text-zinc-500">
              {health?.obsidianBrain?.available
                ? `${health.obsidianBrain.syncedNotes.length}n`
                : `${health?.cvCount || 0} CV`}
            </span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Top Command Header */}
        <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#09090b]/85 backdrop-blur-md">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
            {/* Current Section Title */}
            <div className="flex items-baseline gap-2.5 min-w-0">
              <span className="lg:hidden font-semibold text-sm text-zinc-100 mr-1">JobPilot</span>
              <h1 className="text-sm font-semibold text-zinc-100 tracking-tight truncate">
                {currentHeader.title}
              </h1>
              <span className="hidden md:inline text-xs text-zinc-500 truncate">
                {currentHeader.subtitle}
              </span>
            </div>

            {/* Right Controls */}
            <div className="flex items-center gap-2 shrink-0">
              {/* 3-Way Segmented Scope Switcher */}
              <div
                className="hidden sm:flex items-center bg-[#0c0c0e] p-0.5 rounded-lg border border-white/[0.08]"
                role="group"
                aria-label="Search region scope"
              >
                {(
                  [
                    ['domestic', 'Turkey'],
                    ['both', 'TR + EU'],
                    ['international', 'EU Only'],
                  ] as const
                ).map(([scopeKey, label]) => {
                  const isActive = activeScope === scopeKey;
                  return (
                    <button
                      key={scopeKey}
                      type="button"
                      onClick={() =>
                        onToggleInternational(scopeKey !== 'domestic', scopeKey)
                      }
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition ${
                        isActive
                          ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* Role Mode Toggle */}
              <button
                type="button"
                onClick={() =>
                  onToggleInternational(
                    activeScope !== 'domestic',
                    activeScope,
                    !internshipOnly
                  )
                }
                title={
                  internshipOnly
                    ? 'Strict Internships / Staj Only (click to show all roles)'
                    : 'All Roles (click to filter to Internships Only)'
                }
                className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                  internshipOnly
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                    : 'bg-[#0c0c0e] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    internshipOnly ? 'bg-emerald-400' : 'bg-zinc-500'
                  }`}
                />
                {internshipOnly ? 'Internships' : 'All Roles'}
              </button>

              {/* Notifications */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    const next = !showNotifs;
                    setShowNotifs(next);
                    if (next && unreadCount > 0) onMarkNotificationsRead();
                  }}
                  aria-label="Notifications"
                  className="p-2 rounded-lg jp-btn-secondary relative"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {unreadCount > 0 && (
                    <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-rose-400" />
                  )}
                </button>

                {showNotifs && (
                  <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-80 jp-panel shadow-2xl p-3 space-y-2 max-h-[70vh] sm:max-h-96 overflow-y-auto z-50">
                    <div className="flex items-center justify-between px-1">
                      <span className="jp-section-kicker">Notifications</span>
                      <button
                        type="button"
                        onClick={() => setShowNotifs(false)}
                        className="text-[11px] text-zinc-400 hover:text-zinc-100"
                      >
                        Close
                      </button>
                    </div>
                    {notifications.length === 0 && (
                      <p className="text-xs text-zinc-500 px-1 py-2">No notifications yet.</p>
                    )}
                    {notifications.map((n) => (
                      <div key={n.id} className="p-2.5 jp-well text-xs space-y-0.5">
                        <div className="font-medium text-zinc-100">{n.title}</div>
                        <div className="text-zinc-400 text-[11px] whitespace-pre-line">
                          {n.message}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Primary Scan CTA */}
              <button
                type="button"
                onClick={onQuickScan}
                disabled={scanBusy}
                className="jp-btn-primary px-2.5 sm:px-3 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanBusy ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{scanBusy ? 'Scanning...' : 'Scan Sources'}</span>
                <span className="sm:hidden">{scanBusy ? 'Scan...' : 'Scan'}</span>
              </button>
            </div>
          </div>

          {/* Mobile / Tablet Quick Scope & Role Mode Controls */}
          <div className="md:hidden border-t border-white/[0.05] px-3 py-1.5 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
            <div
              className="flex items-center bg-[#0c0c0e] p-0.5 rounded-lg border border-white/[0.08] shrink-0"
              role="group"
              aria-label="Mobile search region scope"
            >
              {(
                [
                  ['domestic', 'Turkey'],
                  ['both', 'TR + EU'],
                  ['international', 'EU Only'],
                ] as const
              ).map(([scopeKey, label]) => {
                const isActive = activeScope === scopeKey;
                return (
                  <button
                    key={scopeKey}
                    type="button"
                    onClick={() => onToggleInternational(scopeKey !== 'domestic', scopeKey)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition whitespace-nowrap ${
                      isActive
                        ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() =>
                onToggleInternational(activeScope !== 'domestic', activeScope, !internshipOnly)
              }
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition shrink-0 whitespace-nowrap ${
                internshipOnly
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                  : 'bg-[#0c0c0e] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  internshipOnly ? 'bg-emerald-400' : 'bg-zinc-500'
                }`}
              />
              {internshipOnly ? 'Internships' : 'All Roles'}
            </button>
          </div>

          {/* Mobile / Tablet Navigation Strip */}
          <div className="lg:hidden border-t border-white/[0.05] px-3 py-1.5 flex items-center gap-1 overflow-x-auto no-scrollbar">
            {allNavItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs whitespace-nowrap shrink-0 transition border ${
                    active
                      ? 'bg-white/[0.08] border-white/[0.1] text-zinc-100 font-medium'
                      : 'bg-transparent border-transparent text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                  {item.badgeCount ? (
                    <span className="font-mono text-[10px] text-zinc-400">({item.badgeCount})</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </header>

        {!health?.aiConfigured && (
          <div className="bg-amber-500/[0.08] border-b border-amber-500/20 text-amber-200 text-xs px-4 py-2 flex items-center justify-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              No AI API provider configured. Add your API key or custom OpenAI-compatible endpoint in{' '}
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="underline font-medium text-zinc-100 hover:text-white"
              >
                Settings
              </button>{' '}
              to enable job scoring and cover-letter generation.
            </span>
          </div>
        )}

        <main className="flex-1 max-w-[1360px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 pb-24 lg:pb-6">
          {children}
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav
          aria-label="Mobile primary navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0c0c0e]/95 backdrop-blur-md border-t border-white/[0.08] px-1 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] grid grid-cols-5 gap-0.5"
        >
          {(
            [
              { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, badge: badges.needsAttention },
              { id: 'jobs', label: 'Pipeline', icon: Briefcase, badge: badges.new24h },
              { id: 'chat', label: 'Studio', icon: MessageSquare },
              { id: 'brain', label: 'Brain', icon: Brain },
              { id: 'settings', label: 'Settings', icon: Settings },
            ] as Array<{
              id: Tab;
              label: string;
              icon: React.ComponentType<{ className?: string }>;
              badge?: number;
            }>
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg text-[10px] transition ${
                  active ? 'text-zinc-100 bg-white/[0.08] font-medium' : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                <div className="relative">
                  <Icon className="w-4 h-4" />
                  {item.badge ? (
                    <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-emerald-500 text-[#09090b] font-mono text-[9px] font-bold flex items-center justify-center">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                </div>
                <span className="truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
