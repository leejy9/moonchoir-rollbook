import { useEffect, useRef, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { SuperAdminDashboard } from './components/admin/SuperAdminDashboard';
import { AdminPinModal } from './components/AdminPinModal';
import { AppHeader } from './components/AppHeader';
import { BindingModal } from './components/BindingModal';
import { BottomNav } from './components/BottomNav';
import { HomeTab } from './components/HomeTab';
import { ScheduleDetailSheet } from './components/ScheduleDetailSheet';
import { ProfileTab } from './components/ProfileTab';
import { StudioTab } from './components/StudioTab';
import {
  resetStudioTour,
  SCORE_TOUR_STORAGE_KEY,
} from './components/studio/studioTourStorage';
import { ScoreViewer } from './components/studio/ScoreViewer';
import { QRScannerModal } from './components/QRScannerModal';
import { RSVPModal } from './components/RSVPModal';
import { SyncStatus } from './components/SyncStatus';
import { useHashRoute } from './hooks/useHashRoute';
import {
  clearDeviceProfile,
  getBoundDeviceProfile,
  getMemberSessionToken,
  isAdminLoggedIn,
  isSuperAdminLoggedIn,
  touchAdminSession,
  touchSuperAdminSession,
  updateBoundDeviceProfile,
} from './services/auth';
import { sheetsService } from './services/sheets';
import {
  getActiveSupabaseRealtime,
  getBackupPollingIntervalMs,
  startSupabaseRealtime,
  stopSupabaseRealtime,
} from './services/realtime/supabaseRealtime';
import {
  applyThemeToDocument,
  getDisplayModePreference,
  getSystemPrefersDark,
  getThemeModePreference,
  resolveIsDark,
  saveDisplayModePreference,
  saveThemeModePreference,
  subscribeSystemDarkMode,
  type DisplayMode,
  type ThemeMode,
} from './services/displayMode';
import type { BoundDeviceProfile, PracticePiece } from './types/rollbook';
import { canShowAdminEntry } from './utils/adminEntry';
import { parseRoute, type MemberTab } from './utils/route';
import { AudioPlayerProvider } from './components/audio/AudioPlayerProvider';
import { useAudioPlayer } from './components/audio/audioPlayerContext';
import { MiniPlayer } from './components/audio/MiniPlayer';
import { usePullRefreshGuard } from './hooks/usePullRefreshGuard';
import { FullPlayer } from './components/audio/FullPlayer';
import { useBlockingOverlay, useIsAnyOverlayOpen } from './hooks/useBlockingOverlay';
import { seenStateStore, useSeenState } from './services/seenStateStore';
import { MEMBER_AUTH_REQUIRED_EVENT } from './services/backend/memberAuthGate';
import { resolveMemberIdentity } from './utils/memberIdentity';
import { resolveMergedMemberIds } from './utils/attendanceStats';
import { findMyVote } from './utils/myVote';
import { pickUnseenStickers } from './utils/seenState';
import type { EvaluatedSticker } from './utils/praiseStickerDefinitions';
import { useMemberActivityModel } from './components/profile/useMemberActivityModel';
import { useNewsItems } from './components/news/useNewsItems';
import { NewsSheet } from './components/news/NewsSheet';
import {
  StickerCelebration,
  nextCelebration,
  type CelebrationAction,
} from './components/celebration/StickerCelebration';
import { PinSetupSheet } from './components/auth/PinSetupSheet';

function MainApp() {
  const { closePlayer, currentTrack, activeVideo } = useAudioPlayer();

  // Device binding state
  const [profile, setProfile] = useState<BoundDeviceProfile | null>(() => getBoundDeviceProfile());
  const [hasConfirmedRosterSync, setHasConfirmedRosterSync] = useState(false);
  const [showBindingModal, setShowBindingModal] = useState(false);

  // Hash-based routing state
  const { route, navigate } = useHashRoute();
  const pendingHashRef = useRef<string | null>(null);

  useEffect(() => {
    if (profile === null && typeof window !== 'undefined') {
      const raw = window.location.hash.trim().replace(/^#\/?/, '');
      if (raw && raw !== 'home' && raw !== 'today') {
        pendingHashRef.current = window.location.hash;
      }
    }
  }, [profile]);

  const [displayMode, setDisplayMode] = useState<DisplayMode>(getDisplayModePreference);
  const [themeMode, setThemeMode] = useState<ThemeMode>(getThemeModePreference);
  const [systemPrefersDark, setSystemPrefersDark] = useState(getSystemPrefersDark);
  const isDarkMode = resolveIsDark(themeMode, systemPrefersDark);

  // 시스템 다크 모드 변경을 항상 받아 두고, '시스템' 선택일 때만 반영한다. 바깥(html·body)에도 같은 테마를 적용한다
  useEffect(() => subscribeSystemDarkMode(setSystemPrefersDark), []);
  useEffect(() => {
    applyThemeToDocument(isDarkMode);
  }, [isDarkMode]);

  // Modal states
  const [showAdminPinModal, setShowAdminPinModal] = useState(false);
  const [showSuperAdminPinModal, setShowSuperAdminPinModal] = useState(false);
  useBlockingOverlay(showAdminPinModal || showSuperAdminPinModal);
  const isAnyOverlayOpen = useIsAnyOverlayOpen();

  // Refresh trigger for re-rendering when data changes
  const [refreshKey, setRefreshKey] = useState(0);
  const [activityRefreshSignal, setActivityRefreshSignal] = useState(0);
  const [newsOpen, setNewsOpen] = useState(false);
  const [newsWindowDays, setNewsWindowDays] = useState(14);
  const [openStickerBoardSignal, setOpenStickerBoardSignal] = useState(0);
  const [openMemberProfileSignal, setOpenMemberProfileSignal] = useState(0);
  const [pinBannerDismissed, setPinBannerDismissed] = useState(false);
  const [manualPinSetupOpen, setManualPinSetupOpen] = useState(false);
  const [summaryStickers, setSummaryStickers] = useState<EvaluatedSticker[] | null>(null);
  const triggerRefresh = () => setRefreshKey((k) => k + 1);

  // Automatic remote sync on initial load
  useEffect(() => {
    let isCancelled = false;
    sheetsService.refreshRemoteData({ force: true }).then((synced) => {
      if (synced && !isCancelled) {
        setHasConfirmedRosterSync(true);
        triggerRefresh();
      }
    });

    return () => {
      isCancelled = true;
    };
  }, []);

  // 시트에서 새 데이터를 받아오면(또는 상태가 바뀌면) 화면을 다시 그린다
  useEffect(() => sheetsService.subscribeSync(() => setRefreshKey((k) => k + 1)), []);

  // Supabase 실시간 리스너 연결 및 해제
  useEffect(() => {
    startSupabaseRealtime();
    return () => {
      stopSupabaseRealtime();
    };
  }, []);

  // 다른 사람이 바꾼 내용을 보려면: 앱으로 돌아오거나 네트워크가 복구될 때 새로 받아온다
  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        getActiveSupabaseRealtime()?.checkAndReconnect();
        void sheetsService.refreshRemoteData({ force: true });
      }
    };
    const refreshWhenOnline = () => {
      getActiveSupabaseRealtime()?.checkAndReconnect();
      void sheetsService.refreshRemoteData({ force: true });
    };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    window.addEventListener('online', refreshWhenOnline);

    // Supabase 환경: 실시간 웹소켓 연결 시 5분, 연결 끊김 시 30초 간격으로 백업 동기화
    let lastBackupFetchAt = Date.now();
    const backupTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') {
        return;
      }
      const isConnected = getActiveSupabaseRealtime()?.getIsConnected() ?? false;
      const intervalMs = getBackupPollingIntervalMs(isConnected);
      if (Date.now() - lastBackupFetchAt >= intervalMs) {
        lastBackupFetchAt = Date.now();
        void sheetsService.refreshRemoteData({ force: true });
      }
    }, 10000);

    return () => {
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      window.removeEventListener('online', refreshWhenOnline);
      clearInterval(backupTimer);
    };
  }, []);

  // 관리자 진입 또는 모달/오버레이 오픈 시에만 최신 데이터를 동기화합니다 (단순 탭 전환은 로컬 캐시 사용).
  const overlayKind = route.area === 'member' ? route.overlay?.kind : undefined;
  // 풀스크린 플레이어가 열려 있는 동안은 당겨서 새로고침(음악이 끊김)을 막는다. 재생 중일 때는 플레이어 쪽에서 막는다.
  usePullRefreshGuard(overlayKind === 'player');
  const isManagementArea = route.area === 'admin' || route.area === 'superAdmin';

  useEffect(() => {
    if (isManagementArea || overlayKind) {
      void sheetsService.refreshRemoteData();
    }
  }, [isManagementArea, overlayKind]);

  const activeSchedules = sheetsService.getSchedulesForMember(profile?.memberId);

  // Overlay 대상 일정이 없거나 비공개/숨김 대상인 경우 모달을 열지 않고 오버레이를 닫는다
  useEffect(() => {
    if (route.area === 'member' && route.overlay) {
      if (route.overlay.kind === 'qr' || route.overlay.kind === 'rsvp') {
        const targetId = route.overlay.scheduleId;
        const exists = activeSchedules.some((s) => s.id === targetId);
        if (!exists) {
          navigate({ type: 'CLOSE' });
        }
      }
    }
  }, [route, activeSchedules, navigate]);

  useEffect(() => {
    if (route.area !== 'admin' && route.area !== 'superAdmin') return;

    let lastPersistedActivity = Date.now();
    const returnHomeIfExpired = () => {
      if (route.area === 'admin' && !isAdminLoggedIn()) {
        navigate({ type: 'RESET' });
        triggerRefresh();
        return true;
      }
      if (route.area === 'superAdmin' && !isSuperAdminLoggedIn()) {
        navigate({ type: 'RESET' });
        triggerRefresh();
        return true;
      }
      return false;
    };
    const handleActivity = () => {
      if (returnHomeIfExpired()) return;
      if (Date.now() - lastPersistedActivity >= 30_000) {
        if (route.area === 'admin') touchAdminSession();
        if (route.area === 'superAdmin') touchSuperAdminSession();
        lastPersistedActivity = Date.now();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') returnHomeIfExpired();
    };

    const activityEvents: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    activityEvents.forEach((eventName) =>
      window.addEventListener(eventName, handleActivity, { passive: true })
    );
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', returnHomeIfExpired);
    const timer = window.setInterval(returnHomeIfExpired, 30_000);

    return () => {
      activityEvents.forEach((eventName) =>
        window.removeEventListener(eventName, handleActivity)
      );
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', returnHomeIfExpired);
      window.clearInterval(timer);
    };
  }, [route.area, navigate]);

  // Synchronize bound profile with remote/local member data if part or name changed in Sheets
  useEffect(() => {
    if (!profile || !hasConfirmedRosterSync) return;
    const members = sheetsService.getMembers(true);
    const current = members.find((m) => m.id === profile.memberId);
    if (!current) {
      clearDeviceProfile();
      queueMicrotask(() => {
        navigate({ type: 'RESET' });
        setProfile(null);
      });
      return;
    }
    if (current.part !== profile.part || current.name !== profile.name) {
      const updated = updateBoundDeviceProfile({
        name: current.name,
        part: current.part,
      });
      if (updated) {
        queueMicrotask(() => {
          setProfile(updated);
        });
      }
    }
  }, [hasConfirmedRosterSync, navigate, profile, refreshKey]);

  const memberOverlay = route.area === 'member' ? route.overlay : undefined;

  const qrSchedule =
    memberOverlay?.kind === 'qr'
      ? activeSchedules.find((s) => s.id === memberOverlay.scheduleId) ?? null
      : null;

  const targetRsvpSchedule =
    memberOverlay?.kind === 'rsvp'
      ? activeSchedules.find((s) => s.id === memberOverlay.scheduleId) ?? null
      : null;

  // If user has not bound a device yet, show binding prompt
  const isBound = profile !== null;

  // 로그아웃 상태 전환(기기 프로필 삭제 → 로그인 화면). 사용자가 로그아웃할 때와 서버가 재로그인을 요구할 때 함께 쓴다.
  const resetToLoggedOut = () => {
    closePlayer();
    seenStateStore.reset();
    setSummaryStickers(null);
    setPinBannerDismissed(false);
    setManualPinSetupOpen(false);
    clearDeviceProfile();
    setProfile(null);
    navigate({ type: 'RESET' });
  };
  const resetToLoggedOutRef = useRef(resetToLoggedOut);
  resetToLoggedOutRef.current = resetToLoggedOut;

  // 서버가 단원 로그인을 요구하면(MEMBER_AUTH_REQUIRED) PIN 로그인 화면으로 이동한다.
  useEffect(() => {
    const onAuthRequired = () => resetToLoggedOutRef.current();
    window.addEventListener(MEMBER_AUTH_REQUIRED_EVENT, onAuthRequired);
    return () => window.removeEventListener(MEMBER_AUTH_REQUIRED_EVENT, onAuthRequired);
  }, []);

  const handleDeviceBound = (newProfile: BoundDeviceProfile) => {
    seenStateStore.reset();
    setSummaryStickers(null);
    setProfile(newProfile);
    setShowBindingModal(false);
    triggerRefresh();
    if (pendingHashRef.current) {
      const savedHash = pendingHashRef.current;
      pendingHashRef.current = null;
      const parsed = parseRoute(savedHash);
      if (parsed.area === 'member') {
        navigate({ type: 'TAB', tab: parsed.tab });
        if (parsed.tab === 'studio' && parsed.studioPieceId) {
          navigate({ type: 'STUDIO_PIECE', pieceId: parsed.studioPieceId });
        }
        if (parsed.overlay) {
          navigate({ type: 'OPEN', overlay: parsed.overlay });
        }
      }
    }
  };

  const handleOpenAdmin = () => {
    if (isAdminLoggedIn()) {
      navigate({ type: 'ADMIN' });
    } else {
      setShowAdminPinModal(true);
    }
  };

  const handleOpenScore = (piece: PracticePiece, performanceId?: string) => {
    if (performanceId || piece.scoreStorageKey) {
      navigate({
        type: 'OPEN',
        overlay: {
          kind: 'score',
          pieceId: piece.id,
          ...(performanceId ? { performanceId } : {}),
        },
      });
    } else if (piece.scoreUrl) {
      window.open(piece.scoreUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleOpenSuperAdmin = () => {
    if (isSuperAdminLoggedIn()) {
      navigate({ type: 'SUPER' });
    } else {
      setShowSuperAdminPinModal(true);
    }
  };

  const handleSelectTab = (tab: MemberTab) => {
    navigate({ type: 'TAB', tab });
  };

  const handleDisplayModeChange = (mode: DisplayMode) => {
    saveDisplayModePreference(mode);
    setDisplayMode(mode);
  };

  const handleThemeModeChange = (mode: ThemeMode) => {
    saveThemeModePreference(mode);
    setThemeMode(mode);
  };

  const activityModel = useMemberActivityModel(profile, activityRefreshSignal);
  const identity = resolveMemberIdentity(activityModel.currentMember.id, activityModel.members);
  const seenState = useSeenState();

  const news = useNewsItems({
    enabled: Boolean(isBound && profile),
    canonicalId: identity.canonicalId,
    aliasIds: identity.aliasIds,
    currentMember: activityModel.currentMember,
    members: activityModel.members,
    schedules: activityModel.schedules,
    rsvpVotes: activityModel.rsvpVotes,
    evaluatedStickers: activityModel.evaluatedStickers,
    isStickerDataReady: activityModel.isDataReady,
    lastSyncedAt: activityModel.lastSyncedAt,
    nowMs: activityModel.currentNow.getTime(),
    windowDays: newsWindowDays,
    onFirstRunSummary: (earned) => setSummaryStickers(earned),
  });

  const unseenStickers =
    isBound && activityModel.isDataReady && seenState.status === 'ready'
      ? pickUnseenStickers(activityModel.evaluatedStickers, seenState.seen)
      : [];
  const alreadySeenEarnedCount = activityModel.evaluatedStickers.filter(
    (s) => s.earned && seenState.seen?.stickers.has(s.id)
  ).length;

  // Phase 1 DB 미적용 환경(hasPin === undefined)에서는 알림을 띄우지 않는다.
  const needsPinSetup = Boolean(
    isBound &&
      hasConfirmedRosterSync &&
      (activityModel.currentMember.hasPin === false ||
        activityModel.currentMember.pinMustReset === true)
  );
  const showPinSetupBanner =
    needsPinSetup &&
    !pinBannerDismissed &&
    route.area === 'member' &&
    !route.overlay &&
    !isAnyOverlayOpen &&
    !newsOpen;
  const showPinSetupSheet =
    Boolean(isBound && route.area === 'member') && (showPinSetupBanner || manualPinSetupOpen);

  const canShowCelebration =
    isBound &&
    route.area === 'member' &&
    !route.overlay &&
    !isAnyOverlayOpen &&
    !newsOpen &&
    !showPinSetupSheet;

  const handleCelebrationAction = (action: CelebrationAction) => {
    if (summaryStickers) {
      setSummaryStickers(null);
      if (action === 'OPEN_BOARD') {
        navigate({ type: 'TAB', tab: 'profile' });
        setOpenStickerBoardSignal((s) => s + 1);
      }
      return;
    }
    const next = nextCelebration(unseenStickers, action);
    if (next.markIds.length > 0 && identity.canonicalId) {
      void seenStateStore.markSeen(
        identity.canonicalId,
        next.markIds.map((id) => ({ kind: 'sticker' as const, scope: id }))
      );
    }
    if (next.openBoard) {
      navigate({ type: 'TAB', tab: 'profile' });
      setOpenStickerBoardSignal((s) => s + 1);
    }
  };

  // 설정 버튼은 표시 여부일 뿐 권한이 아니다(#/admin은 PIN을 묻는다). 동기화 때 다시 그려진다.
  const showAdminEntry = profile
    ? canShowAdminEntry(profile.memberId, sheetsService.getMembers(true), isAdminLoggedIn())
    : false;

  return (
    <div
      className={`app-shell ${route.area === 'admin' ? 'admin-mode' : ''}`}
      data-display-mode={displayMode}
      data-theme={isDarkMode ? 'dark' : 'light'}
    >
      {/* If not bound, force initial binding modal */}
      {!isBound && (
        <BindingModal onSuccess={handleDeviceBound} />
      )}

      {/* Member Header */}
      {isBound && route.area === 'member' && (
        <AppHeader
          onOpenAdmin={handleOpenAdmin}
          onOpenSuperAdmin={handleOpenSuperAdmin}
          showAdminEntry={showAdminEntry}
          showNews={true}
          newsUnreadCount={news.unread.length}
          onOpenNews={() => setNewsOpen(true)}
        />
      )}

      {/* Member Content wrapped in main */}
      {isBound && route.area === 'member' && (
        <main className="app-member-main">
          {showPinSetupSheet && (
            <PinSetupSheet
              memberName={activityModel.currentMember.name || profile?.name || ''}
              pinMustReset={activityModel.currentMember.pinMustReset === true}
              isAuthEnforced={sheetsService.getConfig().memberAuthEnforced === 'true'}
              onComplete={(updated) => {
                setProfile(updated);
                setPinBannerDismissed(true);
                setManualPinSetupOpen(false);
                triggerRefresh();
              }}
              onDismiss={() => {
                setPinBannerDismissed(true);
                setManualPinSetupOpen(false);
              }}
              onAlreadySet={() => {
                setPinBannerDismissed(true);
                setManualPinSetupOpen(false);
                triggerRefresh();
              }}
            />
          )}
          {route.tab === 'home' && profile && (
            <HomeTab
              profile={profile}
              month={route.month}
              selectedDate={route.overlay?.kind === 'scheduleSheet' ? route.overlay.date : undefined}
              onNavigate={navigate}
              onOpenQRScanner={(scheduleId) => {
                navigate({ type: 'OPEN', overlay: { kind: 'qr', scheduleId } });
              }}
              onOpenRSVP={(sch) => {
                navigate({ type: 'OPEN', overlay: { kind: 'rsvp', scheduleId: sch.id } });
              }}
              onOpenDetail={(sch) =>
                navigate({
                  type: 'OPEN',
                  overlay: { kind: 'scheduleSheet', date: sch.date, scheduleId: sch.id },
                })
              }
              refreshTrigger={refreshKey}
            />
          )}

          {route.tab === 'studio' && profile && (
            <StudioTab
              selectedPieceId={route.studioPieceId ?? null}
              onSelectPiece={(pieceId) => {
                navigate({ type: 'STUDIO_PIECE', pieceId: pieceId ?? undefined });
              }}
              onOpenAdmin={handleOpenAdmin}
              onOpenFullPlayer={() => {
                navigate({ type: 'OPEN', overlay: { kind: 'player' } });
              }}
              onOpenScore={handleOpenScore}
              isTourBlocked={Boolean(route.overlay) || isAnyOverlayOpen || newsOpen || showPinSetupSheet}
            />
          )}

          {route.tab === 'profile' && profile && (
            <ProfileTab
              profile={profile}
              displayMode={displayMode}
              themeMode={themeMode}
              onChangeDisplayMode={handleDisplayModeChange}
              onChangeThemeMode={handleThemeModeChange}
              onChangeBinding={() => setShowBindingModal(true)}
              onLogout={async () => {
                const token = getMemberSessionToken();
                if (token) {
                  void sheetsService.memberLogout(token);
                }
                resetToLoggedOut();
              }}
              onOpenRSVP={(sch) => {
                navigate({ type: 'OPEN', overlay: { kind: 'rsvp', scheduleId: sch.id } });
              }}
              onOpenQRScanner={(sch) => {
                if (sch) {
                  navigate({ type: 'OPEN', overlay: { kind: 'qr', scheduleId: sch.id } });
                } else {
                  navigate({ type: 'TAB', tab: 'home' });
                }
              }}
              refreshTrigger={refreshKey}
              model={activityModel}
              openStickerBoardSignal={openStickerBoardSignal}
              onStickerBoardOpened={() => setOpenStickerBoardSignal(0)}
              openMemberProfileSignal={openMemberProfileSignal}
              onMemberProfileOpened={() => setOpenMemberProfileSignal(0)}
              onProfileUpdated={(updated) => {
                setProfile(updated);
                triggerRefresh();
              }}
              onOpenPinSetup={() => setManualPinSetupOpen(true)}
              onReplayStudioTour={() => {
                resetStudioTour();
                resetStudioTour(SCORE_TOUR_STORAGE_KEY);
                navigate({ type: 'TAB', tab: 'studio' });
              }}
            />
          )}
        </main>
      )}

      {/* Admin Dashboards */}
      {isBound && route.area === 'admin' && (
        <AdminDashboard
          onBackToHome={() => {
            navigate({ type: 'RESET' });
            triggerRefresh();
          }}
          onDataChanged={triggerRefresh}
          refreshTrigger={refreshKey}
        />
      )}

      {route.area === 'superAdmin' && (
        <SuperAdminDashboard
          onBackToHome={() => {
            navigate({ type: 'RESET' });
            triggerRefresh();
          }}
          onDataChanged={triggerRefresh}
          refreshTrigger={refreshKey}
        />
      )}

      {/* Mini Audio Player (Fixed above BottomNav) */}
      {isBound && route.area === 'member' && (
        <MiniPlayer
          inScoreViewer={route.overlay?.kind === 'score'}
          onOpenFullPlayer={() => {
            navigate({ type: 'OPEN', overlay: { kind: 'player' } });
          }}
        />
      )}

      {/* Full Screen Audio Player Overlay */}
      {isBound && route.area === 'member' && route.overlay?.kind === 'player' && (
        <FullPlayer
          piece={(() => {
            const pid = activeVideo?.track.pieceId || currentTrack?.track.pieceId;
            return pid ? sheetsService.getPracticeCatalog().pieces.find((p) => p.id === pid) || null : null;
          })()}
          siblingTracks={(() => {
            const pid = activeVideo?.track.pieceId || currentTrack?.track.pieceId;
            return pid ? sheetsService.getPracticeCatalog().tracks.filter((t) => t.pieceId === pid) : [];
          })()}
          config={sheetsService.getConfig()}
          onClose={() => navigate({ type: 'CLOSE' })}
          onOpenScore={handleOpenScore}
        />
      )}

      {/* Score Viewer Overlay */}
      {isBound && route.area === 'member' && route.overlay?.kind === 'score' && (
        <ScoreViewer
          pieceId={route.overlay.pieceId}
          performanceId={route.overlay.performanceId}
          onChangePiece={(nextPieceId) => {
            if (route.area === 'member' && route.overlay?.kind === 'score') {
              navigate({
                type: 'REPLACE_OVERLAY',
                overlay: {
                  kind: 'score',
                  pieceId: nextPieceId,
                  ...(route.overlay.performanceId
                    ? { performanceId: route.overlay.performanceId }
                    : {}),
                },
              });
            }
          }}
          onClose={() => navigate({ type: 'CLOSE' })}
        />
      )}

      {/* Member Bottom Navigation (Only visible when bound in member area) */}
      {isBound && route.area === 'member' && (
        <BottomNav
          currentTab={route.tab}
          onSelectTab={handleSelectTab}
          profileBadge={needsPinSetup}
        />
      )}

      <SyncStatus />

      {/* Overlay Modals */}
      {isBound && profile && route.area === 'member' && route.overlay?.kind === 'scheduleSheet' && (
        <ScheduleDetailSheet
          isOpen={true}
          date={route.overlay.date}
          scheduleId={route.overlay.scheduleId}
          schedules={activeSchedules}
          member={activityModel.currentMember}
          onClose={() => navigate({ type: 'CLOSE' })}
          onOpenQRScanner={(scheduleId) =>
            navigate({ type: 'REPLACE_OVERLAY', overlay: { kind: 'qr', scheduleId } })
          }
          onOpenRSVP={(sch) =>
            navigate({ type: 'REPLACE_OVERLAY', overlay: { kind: 'rsvp', scheduleId: sch.id } })
          }
        />
      )}

      {showBindingModal && isBound && (
        <BindingModal
          onSuccess={handleDeviceBound}
          onClose={() => setShowBindingModal(false)}
        />
      )}



      {route.area === 'member' && route.overlay?.kind === 'qr' && qrSchedule && profile && (
        <QRScannerModal
          schedule={qrSchedule}
          profile={profile}
          onClose={() => navigate({ type: 'CLOSE' })}
          onSuccess={() => {
            navigate({ type: 'CLOSE' });
            setActivityRefreshSignal((s) => s + 1);
            triggerRefresh();
          }}
        />
      )}

      {route.area === 'member' && route.overlay?.kind === 'rsvp' && targetRsvpSchedule && profile && (
        <RSVPModal
          schedule={targetRsvpSchedule}
          profile={profile}
          currentVote={findMyVote(
            sheetsService.getRSVPVotes(targetRsvpSchedule.id),
            resolveMergedMemberIds(profile.memberId, sheetsService.getMembers(true))
          )}
          onClose={() => navigate({ type: 'CLOSE' })}
          onSuccess={() => {
            navigate({ type: 'CLOSE' });
            triggerRefresh();
          }}
        />
      )}

      {showAdminPinModal && (
        <AdminPinModal
          onSuccess={() => {
            setShowAdminPinModal(false);
            navigate({ type: 'ADMIN' });
          }}
          onClose={() => setShowAdminPinModal(false)}
        />
      )}

      {showSuperAdminPinModal && (
        <AdminPinModal
          isSuperAdminMode={true}
          onSuccess={() => {
            setShowSuperAdminPinModal(false);
            navigate({ type: 'SUPER' });
          }}
          onClose={() => setShowSuperAdminPinModal(false)}
        />
      )}

      {newsOpen && isBound && route.area === 'member' && (
        <NewsSheet
          canonicalId={identity.canonicalId}
          unread={news.unread}
          read={news.read}
          stickers={activityModel.evaluatedStickers}
          windowDays={newsWindowDays}
          onShowMore={() => setNewsWindowDays((d) => Math.min(90, d + 14))}
          onSelectItem={(item) => {
            setNewsOpen(false);
            if (item.target.type === 'schedule') {
              const targetScheduleId = item.target.scheduleId;
              const sch = activityModel.schedules.find((s) => s.id === targetScheduleId);
              if (sch) {
                navigate({
                  type: 'OPEN',
                  overlay: { kind: 'scheduleSheet', date: sch.date, scheduleId: sch.id },
                });
              }
            } else if (item.target.type === 'rsvp') {
              navigate({ type: 'OPEN', overlay: { kind: 'rsvp', scheduleId: item.target.scheduleId } });
            } else if (item.target.type === 'sticker') {
              navigate({ type: 'TAB', tab: 'profile' });
              setOpenStickerBoardSignal((s) => s + 1);
            }
          }}
          onClose={() => setNewsOpen(false)}
        />
      )}

      {canShowCelebration && summaryStickers && summaryStickers.length > 0 && (
        <StickerCelebration
          mode="summary"
          queue={[]}
          alreadySeenCount={0}
          summaryStickers={summaryStickers}
          onAction={handleCelebrationAction}
        />
      )}

      {canShowCelebration && (!summaryStickers || summaryStickers.length === 0) && unseenStickers.length > 0 && (
        <StickerCelebration
          mode="single"
          queue={unseenStickers}
          alreadySeenCount={alreadySeenEarnedCount}
          onAction={handleCelebrationAction}
        />
      )}
    </div>
  );
}

export function App() {
  return (
    <AudioPlayerProvider>
      <MainApp />
    </AudioPlayerProvider>
  );
}

export default App;
