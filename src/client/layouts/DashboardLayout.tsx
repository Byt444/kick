import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  ClipboardList,
  Compass,
  FileSearch,
  FileText,
  FolderKanban,
  Globe,
  Link2,
  LogOut,
  Menu,
  MessageSquare,
  MonitorPlay,
  Radio,
  Settings,
  Shield,
  Sliders,
  Users,
  X,
} from 'lucide-react';
import { useI18n, type PageId } from '../i18n/translations.ts';
import { HeaderStreamStatusWidget } from '../components/HeaderStreamStatusWidget.tsx';

export const MANSOURKO_LOGO_URL = '/assets/logo.jpeg';

export interface ClientUser {
  id: number;
  username: string;
  displayName: string;
  role: 'OWNER' | 'ADMIN' | 'MODERATOR' | 'VIEWER';
  permissions: string[];
}

export interface ActiveChannelSummary {
  broadcasterUserId: string;
  slug: string;
  channelName: string;
  streamTitle?: string | null;
  isLive: boolean;
  viewerCount?: number | null;
  streamStartedAt?: string | null;
  categoryName: string | null;
  lastSyncedAt?: string | null;
}

interface NavGroup {
  labelKey: 'navGroupOperations' | 'navGroupModeration' | 'navGroupStream' | 'navGroupAdmin';
  items: Array<{ id: PageId; icon: React.ComponentType<{ className?: string }>; permission?: string }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    labelKey: 'navGroupOperations',
    items: [
      { id: 'overview', icon: Activity },
      { id: 'streamer-room', icon: MonitorPlay },
      { id: 'reports', icon: FileText },
      { id: 'kick-connection', icon: Link2 },
      { id: 'target-channel', icon: Radio },
    ],
  },
  {
    labelKey: 'navGroupModeration',
    items: [
      { id: 'moderators', icon: Shield },
      { id: 'moderator-analytics', icon: BarChart3 },
      { id: 'moderation-logs', icon: ClipboardList },
      { id: 'chat', icon: MessageSquare },
      { id: 'automod', icon: Bot },
    ],
  },
  {
    labelKey: 'navGroupStream',
    items: [
      { id: 'stream-modes', icon: Sliders },
      { id: 'categories', icon: FolderKanban },
    ],
  },
  {
    labelKey: 'navGroupAdmin',
    items: [
      { id: 'users', icon: Users, permission: 'users:view' },
      { id: 'settings', icon: Settings, permission: 'settings:view' },
      { id: 'audit-logs', icon: FileSearch, permission: 'audit:view' },
    ],
  },
];

export function DashboardLayout({
  user,
  activePage,
  onNavigate,
  activeChannel,
  onChannelUpdated,
  refreshSignal,
  socketConnected,
  onLogout,
  children,
}: {
  user: ClientUser;
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  activeChannel: ActiveChannelSummary | null;
  onChannelUpdated?: (channel: ActiveChannelSummary) => void;
  refreshSignal?: number;
  socketConnected: boolean;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const { t, toggleLang } = useI18n();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const hasPerm = (perm?: string) => {
    if (!perm) return true;
    if (user.role === 'OWNER') return true;
    return user.permissions.includes(perm);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#13110F]">
      <div className="h-16 px-4 flex items-center justify-between border-b border-[#2A241E] bg-[#161411] shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('overview');
            setMobileMenuOpen(false);
          }}
          className="flex items-center gap-3 min-w-0 text-start cursor-pointer group"
        >
          <div className="w-9 h-9 rounded-lg overflow-hidden border border-[#634C36] bg-[#0C0B0A] shrink-0 shadow-xs">
            <img
              src={MANSOURKO_LOGO_URL}
              alt="MANSOURKO MK Emblem"
              className="w-full h-full object-cover object-center scale-[3.1] group-hover:scale-[3.25] transition-transform duration-200"
            />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-sm tracking-tight text-[#FAF6F0] truncate">MANSOURKO</div>
            <div className="text-[10px] font-mono tracking-[0.18em] text-[#E5BC92] truncate">CONTROL</div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-[#B0A69B] hover:text-[#FAF6F0]"
          aria-label={t.close}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-4">
        {NAV_GROUPS.map((group, groupIdx) => {
          const visibleItems = group.items.filter((item) => hasPerm(item.permission));
          if (visibleItems.length === 0) return null;
          return (
            <div
              key={group.labelKey}
              className={groupIdx > 0 ? 'pt-3.5 border-t border-[#241F1A]' : ''}
            >
              <div className="px-2.5 mb-2 text-[11px] font-semibold text-[#9A8C7D] tracking-wide">
                {t[group.labelKey]}
              </div>
              <div className="space-y-1">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-[13px] font-medium transition-colors text-start cursor-pointer ${
                        isActive
                          ? 'bg-[#231D17] text-[#F2CFA8] border border-[#52402D] shadow-xs'
                          : 'text-[#CFC7BD] hover:bg-[#1C1815] hover:text-[#FAF6F0] border border-transparent'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#E5BC92]' : 'text-[#8C8073]'}`} />
                      <span className="truncate">{t.nav[item.id]}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="p-4 border-t border-[#2A241E] bg-[#161411] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="font-medium text-[#FAF6F0] truncate">{user.displayName}</div>
            <div className="text-[11px] text-[#B0A69B] truncate">
              @{user.username} · {t.roles[user.role] || user.role}
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            title={t.logout}
            className="p-2 rounded-lg text-[#B0A69B] hover:text-[#FCA5A5] hover:bg-[#261A1B] transition-colors shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[#9A8F83]">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              socketConnected ? 'bg-[#34D399]' : 'bg-[#FBBF24]'
            }`}
          />
          <span className="truncate">{socketConnected ? t.socketConnected : t.socketDisconnected}</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0C0B0A] text-[#F4EFE8] flex">

      <aside className="hidden lg:block w-[264px] shrink-0 border-e border-[#2A241E] sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[264px] max-w-[82vw] h-full border-e border-[#2A241E] shadow-2xl">
            {renderSidebarContent()}
          </div>
          <button
            type="button"
            className="flex-1 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
            aria-label={t.close}
          />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-6 border-b border-[#2A241E] bg-[#11100E]/92 backdrop-blur-md sticky top-0 z-30 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ms-2 rounded-lg text-[#B0A69B] hover:text-[#FAF6F0] hover:bg-[#1E1B18]"
              aria-label="Menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-[#B0A69B] min-w-0">
              <Compass className="w-4 h-4 text-[#D4A373] shrink-0 hidden sm:block" />
              <span className="text-[13px] font-semibold text-[#FAF6F0] truncate max-w-[120px] sm:max-w-[180px]">
                {t.nav[activePage]}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 min-w-0 flex-1">
            <HeaderStreamStatusWidget
              activeChannel={activeChannel}
              onChannelUpdated={onChannelUpdated}
              onNavigate={onNavigate}
              refreshSignal={refreshSignal}
            />

            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1A1714] hover:bg-[#24201B] text-[#EAE2D8] border border-[#342D26] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-[#E5BC92]" />
              <span className="hidden sm:inline">{t.langToggle}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
