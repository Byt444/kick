import React, { useCallback, useEffect, useRef, useState } from 'react';
import { I18nProvider, useI18n, type PageId } from './client/i18n/translations.ts';
import { AppStreamStateProvider, useAppStreamState } from './client/state/AppStreamState.tsx';
import { apiRequest, setCsrfToken } from './client/services/api.ts';
import { useSocket } from './client/hooks/useSocket.ts';
import { DashboardLayout, type ActiveChannelSummary, type ClientUser } from './client/layouts/DashboardLayout.tsx';
import { LoadingBlock, ToastHost, type ToastItem } from './client/components/UiPrimitives.tsx';
import { AuthScreen } from './client/pages/AuthScreen.tsx';
import { OverviewPage } from './client/pages/OverviewPage.tsx';
import { StreamerRoomPage } from './client/pages/StreamerRoomPage.tsx';
import { StreamReportsPage } from './client/pages/StreamReportsPage.tsx';
import { KickConnectionPage } from './client/pages/KickConnectionPage.tsx';
import { TargetChannelPage } from './client/pages/TargetChannelPage.tsx';
import { ModeratorsPage } from './client/pages/ModeratorsPage.tsx';
import { ModeratorAnalyticsPage } from './client/pages/ModeratorAnalyticsPage.tsx';
import { ModerationLogsPage } from './client/pages/ModerationLogsPage.tsx';
import { ChatManagementPage, type ChatMessageItem } from './client/pages/ChatManagementPage.tsx';
import { AutoModPage } from './client/pages/AutoModPage.tsx';
import { StreamModesPage } from './client/pages/StreamModesPage.tsx';
import { CategoriesPage } from './client/pages/CategoriesPage.tsx';
import { UserManagementPage } from './client/pages/UserManagementPage.tsx';
import { SettingsPage } from './client/pages/SettingsPage.tsx';
import { AuditLogsPage } from './client/pages/AuditLogsPage.tsx';

function AppShell() {
  const { t, lang } = useI18n();
  const { setStreamStartTime } = useAppStreamState();
  const [bootLoading, setBootLoading] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [user, setUser] = useState<ClientUser | null>(null);
  const [activePage, setActivePage] = useState<PageId>('overview');
  const [activeChannel, setActiveChannel] = useState<ActiveChannelSummary | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [liveMessages, setLiveMessages] = useState<ChatMessageItem[]>([]);
  const [prefillCategory, setPrefillCategory] = useState<{ categoryId: string; name: string } | null>(null);

  const syncActiveChannel = useCallback(
    (channel: ActiveChannelSummary | null) => {
      setActiveChannel(channel);
      if (channel?.isLive && channel.streamStartedAt) {
        setStreamStartTime(channel.streamStartedAt);
      } else {
        setStreamStartTime(null);
      }
    },
    [setStreamStartTime]
  );

  const pushToast = useCallback((tone: ToastItem['tone'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const loadActiveChannelSummary = useCallback(async () => {
    try {
      const res = await apiRequest<{ activeChannel: ActiveChannelSummary | null }>('/api/target-channel');
      syncActiveChannel(res.activeChannel);
    } catch {

    }
  }, [syncActiveChannel]);

  const bootstrap = useCallback(async () => {
    try {
      const status = await apiRequest<{
        initialized: boolean;
        authenticated: boolean;
        user: ClientUser | null;
        csrfToken: string | null;
      }>('/api/auth/status');

      setInitialized(status.initialized);
      setCsrfToken(status.csrfToken);
      setUser(status.authenticated ? status.user : null);
      if (status.authenticated) {
        await loadActiveChannelSummary();
      }
    } finally {
      setBootLoading(false);
    }
  }, [loadActiveChannelSummary]);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bumpRefresh = useCallback(() => {
    if (refreshTimerRef.current) return;
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      setRefreshSignal((v) => v + 1);
    }, 500);
  }, []);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, []);

  const { connected: socketConnected } = useSocket(Boolean(user), {
    onChatMessage: (raw) => {
      const msg = raw as unknown as ChatMessageItem;
      setLiveMessages((prev) => {
        if (prev.some((m) => m.messageId === msg.messageId)) return prev;
        return [...prev.slice(-199), msg];
      });
    },
    onChatDeleted: (evt) => {
      setLiveMessages((prev) =>
        prev.map((m) =>
          m.messageId === evt.messageId
            ? { ...m, isDeleted: true, deletedBy: evt.deletedBy }
            : m
        )
      );
    },
    onChatCleared: () => {
      setLiveMessages([]);
      bumpRefresh();
    },
    onModerationEvent: () => bumpRefresh(),
    onModeratorActivity: () => bumpRefresh(),
    onModeratorAlert: (mod) => {
      pushToast('warning', `Inactivity alert: ${String(mod.username || mod.kickUserId || 'Moderator')}`);
      bumpRefresh();
    },
    onStreamModeChanged: () => bumpRefresh(),
    onStreamReportCreated: () => {
      pushToast(
        'success',
        lang === 'ar'
          ? 'انتهى البث وتم حفظ تقرير البث وكشف حضور المودات تلقائياً في التقارير'
          : 'Stream ended — report & moderator attendance sheet saved to Stream Reports'
      );
      bumpRefresh();
    },
    onKickConnection: () => bumpRefresh(),
    onTargetChannelUpdated: () => {
      loadActiveChannelSummary();
      bumpRefresh();
    },
  });

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {

    }
    setCsrfToken(null);
    setUser(null);
    syncActiveChannel(null);
    setLiveMessages([]);
    setActivePage('overview');
  };

  const hasPerm = (perm: string) => Boolean(user && (user.role === 'OWNER' || user.permissions.includes(perm)));

  if (bootLoading) {
    return (
      <div className="min-h-screen bg-[#090807] flex items-center justify-center">
        <LoadingBlock label={t.loading} />
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        initialized={initialized}
        onAuthenticated={({ user: loggedInUser, csrfToken }) => {
          setCsrfToken(csrfToken);
          setInitialized(true);
          setUser(loggedInUser);
          loadActiveChannelSummary();
        }}
      />
    );
  }

  return (
    <>
      <DashboardLayout
        user={user}
        activePage={activePage}
        onNavigate={setActivePage}
        activeChannel={activeChannel}
        onChannelUpdated={syncActiveChannel}
        refreshSignal={refreshSignal}
        socketConnected={socketConnected}
        onLogout={handleLogout}
      >
        {activePage === 'overview' && (
          <OverviewPage
            canSendChat={hasPerm('chat:send')}
            onNavigate={setActivePage}
            onToast={pushToast}
            refreshSignal={refreshSignal}
          />
        )}
        {activePage === 'streamer-room' && (
          <StreamerRoomPage
            canActivateModes={hasPerm('modes:activate')}
            canSendChat={hasPerm('chat:send')}
            liveMessages={liveMessages}
            onChannelUpdated={syncActiveChannel}
            onNavigate={setActivePage}
            onToast={pushToast}
            refreshSignal={refreshSignal}
          />
        )}
        {activePage === 'reports' && (
          <StreamReportsPage
            canManage={hasPerm('moderators:manage')}
            onToast={pushToast}
            refreshSignal={refreshSignal}
          />
        )}
        {activePage === 'kick-connection' && (
          <KickConnectionPage onToast={pushToast} refreshSignal={refreshSignal} />
        )}
        {activePage === 'target-channel' && (
          <TargetChannelPage
            onToast={pushToast}
            onChannelChanged={loadActiveChannelSummary}
            refreshSignal={refreshSignal}
          />
        )}
        {activePage === 'moderators' && (
          <ModeratorsPage
            canManage={hasPerm('moderators:manage')}
            onNavigate={setActivePage}
            onToast={pushToast}
            refreshSignal={refreshSignal}
          />
        )}
        {activePage === 'moderator-analytics' && (
          <ModeratorAnalyticsPage
            onNavigate={setActivePage}
            refreshSignal={refreshSignal}
          />
        )}
        {activePage === 'moderation-logs' && (
          <ModerationLogsPage
            canExport={hasPerm('logs:export')}
            refreshSignal={refreshSignal}
          />
        )}
        {activePage === 'chat' && (
          <ChatManagementPage
            canSend={hasPerm('chat:send')}
            canDelete={hasPerm('chat:delete')}
            canModerate={hasPerm('moderation:ban')}
            liveMessages={liveMessages}
            onSyncMessages={setLiveMessages}
            onNavigate={setActivePage}
            onToast={pushToast}
          />
        )}
        {activePage === 'automod' && (
          <AutoModPage
            canManage={hasPerm('moderation:ban')}
            onNavigate={setActivePage}
            onToast={pushToast}
            refreshSignal={refreshSignal}
          />
        )}
        {activePage === 'stream-modes' && (
          <StreamModesPage
            canManage={hasPerm('modes:manage')}
            canActivate={hasPerm('modes:activate')}
            prefillCategory={prefillCategory}
            onClearPrefill={() => setPrefillCategory(null)}
            onToast={pushToast}
            refreshSignal={refreshSignal}
          />
        )}
        {activePage === 'categories' && (
          <CategoriesPage
            canSync={hasPerm('categories:sync')}
            canApply={hasPerm('modes:activate')}
            onChannelChanged={loadActiveChannelSummary}
            onNavigate={setActivePage}
            onToast={pushToast}
            onAssignToMode={(cat) => {
              setPrefillCategory(cat);
              setActivePage('stream-modes');
            }}
          />
        )}
        {activePage === 'users' && (
          <UserManagementPage currentUser={user} onToast={pushToast} />
        )}
        {activePage === 'settings' && (
          <SettingsPage
            canManage={hasPerm('settings:manage')}
            isOwner={user?.role === 'OWNER'}
            onToast={pushToast}
          />
        )}
        {activePage === 'audit-logs' && <AuditLogsPage />}
      </DashboardLayout>
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <I18nProvider initialLang="ar">
      <AppStreamStateProvider>
        <AppShell />
      </AppStreamStateProvider>
    </I18nProvider>
  );
}
