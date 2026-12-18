import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { sheetsService } from '../services/sheets';
import {
  PREFERENCE_KEYS,
  readPreference,
  readPreferenceState,
  writePreference,
} from '../services/sheetsStorage';
import type { PracticePiece } from '../types/rollbook';
import { getKSTDateString } from '../utils/date';
import {
  buildPerformanceScopes,
  filterPiecesByScope,
  getGuideScopeId,
  getNearestUpcomingScopeId,
  searchPieces,
} from '../utils/practiceScope';
import { PieceDetail } from './studio/PieceDetail';
import { PieceGalleryCard } from './studio/PieceGalleryCard';
import { PieceListItem } from './studio/PieceListItem';
import { ProgramScopeMenu } from './studio/ProgramScopeMenu';
import { PlayAllPickerSheet } from './studio/PlayAllPickerSheet';
import { useAudioPlayer } from './audio/audioPlayerContext';
import { buildPerformanceQueue } from '../utils/practiceQueue';
import { buildPlayAllChoices } from '../utils/playAllChoices';
import type { PlayableTrackItem } from '../utils/audioQueue';
import { buildScoreSuite, getFirstScorablePiece } from '../utils/scoreSuite';
import '../styles/v3/studio.css';

type StudioViewMode = 'gallery' | 'list';

interface StudioViewModePrefs {
  all?: StudioViewMode;
  performance?: StudioViewMode;
  [key: string]: unknown;
}

const isStudioViewMode = (value: unknown): value is StudioViewMode =>
  value === 'gallery' || value === 'list';

const isStudioViewModePrefs = (value: unknown): value is StudioViewModePrefs => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return (
    (!('all' in value) || isStudioViewMode(value.all)) &&
    (!('performance' in value) || isStudioViewMode(value.performance))
  );
};

export interface StudioTabProps {
  selectedPieceId?: string | null;
  onSelectPiece?: (pieceId: string | null) => void;
  onOpenAdmin?: () => void;
  onOpenScore?: (piece: PracticePiece, performanceId?: string) => void;
  onOpenFullPlayer?: () => void;
}

/**
 * 단원 연습실 탭 화면 (MEMBER_UX_V3_SPEC.md §3-1, §3-2).
 * - 공연 드롭다운 (ProgramScopeMenu): 전체 곡 / 다가오는 공연 / 공연 미정 / 지난 공연
 * - 공연 선택 시 "전체 재생" 및 "악보 연속" 버튼 (V25, §3-1, Plan 24)
 * - 곡 이름, 작곡가, 편곡자, 공연명 실시간 검색 (searchPieces)
 * - 공연별 순서 선택 시 1부터 번호 (라벤더 색), 전체 곡/공연 미정은 created_at 내림차순
 * - 기본 범위: 가장 가까운 다가오는 공연(없으면 전체 곡). 직접 고른 범위는 앱을 켠 동안만 기억
 * - 단원 읽기 전용 곡 상세 (PieceDetail)
 */
export const StudioTab: React.FC<StudioTabProps> = ({
  selectedPieceId: controlledPieceId,
  onSelectPiece,
  onOpenScore,
  onOpenFullPlayer,
}) => {
  const audioPlayer = useAudioPlayer();
  const [catalog, setCatalog] = useState(() => sheetsService.getPracticeCatalog());
  const programCards = sheetsService.getProgramCards();
  const config = sheetsService.getConfig();

  const [searchQuery, setSearchQuery] = useState('');
  const [internalPieceId, setInternalPieceId] = useState<string | null>(null);
  const [viewPrefs, setViewPrefs] = useState<StudioViewModePrefs>(() => {
    const state = readPreferenceState(
      PREFERENCE_KEYS.STUDIO_VIEW_MODE,
      isStudioViewModePrefs
    );
    return state.kind === 'ok' ? state.value : {};
  });
  const selectedPieceId = onSelectPiece ? (controlledPieceId ?? null) : internalPieceId;
  const setSelectedPieceId = useCallback(
    (nextId: string | null) => {
      if (onSelectPiece) {
        onSelectPiece(nextId);
      } else {
        setInternalPieceId(nextId);
      }
    },
    [onSelectPiece]
  );

  // 사용자가 직접 고른 범위(앱을 켠 동안만 기억, 켤 때마다 비워진다). 빈 값 = 아직 고르지 않음 → 기본값 사용.
  const [selectedScopeId, setSelectedScopeId] = useState<string>(() => {
    return readPreference<string>(
      PREFERENCE_KEYS.STUDIO_SCOPE,
      (v): v is string => typeof v === 'string',
      ''
    );
  });

  const todayStr = useMemo(() => getKSTDateString(), []);

  // 공연 화면에서 처음 한 번만 보여 주는 작은 말풍선(탭하면 사라지고 다시 뜨지 않는다)
  const [actionsTipSeen, setActionsTipSeen] = useState<boolean>(() =>
    readPreference<boolean>(
      PREFERENCE_KEYS.STUDIO_ACTIONS_TIP_SEEN,
      (v): v is boolean => typeof v === 'boolean',
      false
    )
  );
  const dismissActionsTip = useCallback(() => {
    setActionsTipSeen(true);
    writePreference(PREFERENCE_KEYS.STUDIO_ACTIONS_TIP_SEEN, true);
  }, []);

  // Remote catalog refresh on tab mount
  useEffect(() => {
    let isCancelled = false;
    sheetsService
      .refreshPracticeCatalog()
      .then(() => {
        if (!isCancelled) {
          setCatalog(sheetsService.getPracticeCatalog());
        }
      })
      .catch((err) => {
        console.warn('[StudioTab] refreshPracticeCatalog failed:', err);
      });

    return () => {
      isCancelled = true;
    };
  }, []);

  // Build performance scopes (V18)
  const scopes = useMemo(() => {
    return buildPerformanceScopes(catalog, todayStr);
  }, [catalog, todayStr]);

  // 기본 범위: 가장 가까운 다가오는 공연, 없으면 "전체 곡". 직접 고른 범위가 사라졌으면 기본값으로 되돌린다.
  const defaultScopeId = useMemo(() => getNearestUpcomingScopeId(scopes) ?? 'ALL', [scopes]);
  const effectiveScopeId = useMemo(() => {
    if (selectedScopeId === 'ALL' || selectedScopeId === 'UNASSIGNED') return selectedScopeId;
    if (selectedScopeId && scopes.some((s) => s.id === selectedScopeId)) return selectedScopeId;
    return defaultScopeId;
  }, [scopes, selectedScopeId, defaultScopeId]);

  // 전체 곡 상태에서 공연을 고르도록 안내할 때 이동할 공연
  const guideScopeId = useMemo(() => getGuideScopeId(scopes), [scopes]);

  const handleSelectScope = useCallback((scopeId: string) => {
    setSelectedScopeId(scopeId);
    writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, scopeId);
  }, []);

  // Performance queue for "전체 재생" (V25, §3-1, §3-3-1)
  const isPerformanceScope = effectiveScopeId !== 'ALL' && effectiveScopeId !== 'UNASSIGNED';
  const activeViewMode: StudioViewMode = isPerformanceScope
    ? viewPrefs.performance ?? 'list'
    : viewPrefs.all ?? 'gallery';
  const handleViewModeChange = useCallback(
    (mode: StudioViewMode) => {
      const nextPrefs = {
        ...viewPrefs,
        [isPerformanceScope ? 'performance' : 'all']: mode,
      };
      setViewPrefs(nextPrefs);
      writePreference(PREFERENCE_KEYS.STUDIO_VIEW_MODE, nextPrefs);
    },
    [isPerformanceScope, viewPrefs]
  );

  const perfQueue = useMemo(() => {
    if (!isPerformanceScope) return [];
    return buildPerformanceQueue(effectiveScopeId, catalog, config);
  }, [isPerformanceScope, effectiveScopeId, catalog, config]);

  const canPlayAll = isPerformanceScope && perfQueue.length > 0;

  const perfScoreSuite = useMemo(() => {
    if (!isPerformanceScope) return null;
    return buildScoreSuite(effectiveScopeId, catalog);
  }, [isPerformanceScope, effectiveScopeId, catalog]);

  const firstSuiteScorePiece = useMemo(
    () => getFirstScorablePiece(perfScoreSuite),
    [perfScoreSuite]
  );

  const canOpenScoreSuite = Boolean(isPerformanceScope && firstSuiteScorePiece && onOpenScore);

  const handleOpenScoreSuite = useCallback(() => {
    if (!isPerformanceScope || !firstSuiteScorePiece || !onOpenScore) return;
    dismissActionsTip();
    onOpenScore(firstSuiteScorePiece, effectiveScopeId);
  }, [isPerformanceScope, firstSuiteScorePiece, onOpenScore, effectiveScopeId, dismissActionsTip]);

  // "전체 재생"은 바로 재생하지 않고, 어떤 곡을 어떤 음원으로 재생할지 고르는 창을 먼저 연다.
  const [showPlayAllPicker, setShowPlayAllPicker] = useState(false);

  const playAllChoices = useMemo(() => {
    if (!isPerformanceScope || !showPlayAllPicker) return [];
    return buildPlayAllChoices(effectiveScopeId, catalog, config);
  }, [isPerformanceScope, showPlayAllPicker, effectiveScopeId, catalog, config]);

  const performanceTitle = useMemo(
    () =>
      scopes.find((s) => s.id === effectiveScopeId)?.title ||
      catalog.performances.find((p) => p.id === effectiveScopeId)?.title ||
      '공연',
    [scopes, effectiveScopeId, catalog.performances]
  );

  const handlePlayAll = useCallback(() => {
    if (!isPerformanceScope || perfQueue.length === 0) return;
    dismissActionsTip();
    setShowPlayAllPicker(true);
  }, [isPerformanceScope, perfQueue.length, dismissActionsTip]);

  const handleStartPlayAll = useCallback(
    (queue: PlayableTrackItem[]) => {
      if (queue.length === 0) return;
      audioPlayer.playQueue(
        { kind: 'performance', id: effectiveScopeId, title: performanceTitle },
        queue,
        0,
        'off'
      );
      setShowPlayAllPicker(false);
      onOpenFullPlayer?.();
    },
    [audioPlayer, effectiveScopeId, performanceTitle, onOpenFullPlayer]
  );

  // Filter and sort pieces by scope
  const scopedPieces = useMemo(() => {
    return filterPiecesByScope(catalog.pieces, catalog.performancePieces, effectiveScopeId);
  }, [catalog.pieces, catalog.performancePieces, effectiveScopeId]);

  // Search pieces
  const displayedPieces = useMemo(() => {
    return searchPieces(scopedPieces, catalog.performances, catalog.performancePieces, searchQuery);
  }, [scopedPieces, catalog.performances, catalog.performancePieces, searchQuery]);

  // Map pieceId -> tracks
  const tracksByPieceId = useMemo(() => {
    const map = new Map<string, typeof catalog.tracks>();
    for (const t of catalog.tracks) {
      if (t.isArchived) continue;
      const existing = map.get(t.pieceId);
      if (existing) {
        existing.push(t);
      } else {
        map.set(t.pieceId, [t]);
      }
    }
    return map;
  }, [catalog.tracks]);

  // Connected performance IDs by pieceId
  const connectedPerformanceIdsByPieceId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const pp of catalog.performancePieces) {
      if (pp.isArchived) continue;
      const existing = map.get(pp.pieceId);
      if (existing) {
        existing.push(pp.performanceId);
      } else {
        map.set(pp.pieceId, [pp.performanceId]);
      }
    }
    return map;
  }, [catalog.performancePieces]);

  // Connected program IDs by pieceId (legacy fallback)
  const connectedProgramIdsByPieceId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const pp of catalog.programPieces) {
      if (pp.isArchived) continue;
      const existing = map.get(pp.pieceId);
      if (existing) {
        existing.push(pp.programId);
      } else {
        map.set(pp.pieceId, [pp.programId]);
      }
    }
    return map;
  }, [catalog.programPieces]);

  // Selected piece for detail view
  const selectedPiece = useMemo(() => {
    if (!selectedPieceId) return null;
    return catalog.pieces.find((p) => p.id === selectedPieceId) || null;
  }, [catalog.pieces, selectedPieceId]);

  // Piece Detail View
  if (selectedPiece) {
    return (
      <div className="tab-container studio-tab studio-container">
        <PieceDetail
          piece={selectedPiece}
          tracks={tracksByPieceId.get(selectedPiece.id) || []}
          catalog={catalog}
          programCards={programCards}
          connectedProgramIds={connectedProgramIdsByPieceId.get(selectedPiece.id) || []}
          performances={catalog.performances}
          connectedPerformanceIds={connectedPerformanceIdsByPieceId.get(selectedPiece.id) || []}
          config={config}
          mediaPublicBaseUrl={config.mediaPublicBaseUrl}
          activePerformanceId={isPerformanceScope ? effectiveScopeId : undefined}
          onBack={() => setSelectedPieceId(null)}
          onOpenScore={onOpenScore}
        />
      </div>
    );
  }

  // Piece List View
  return (
    <div className="tab-container studio-tab studio-container">
      {/* 1. Header */}
      <header className="studio-header">
        <h2 className="studio-title">연습실</h2>
        <a
          href="https://drive.google.com/drive/u/0/folders/1GNl2Cz9JjzOavmtBiFZXcbuvxFlmdY_U"
          target="_blank"
          rel="noopener noreferrer"
          className="studio-drive-link"
          aria-label="악보 모음 구글 드라이브 열기 (새 창)"
        >
          <svg className="studio-drive-icon" width="16" height="16" viewBox="0 0 87.3 78" fill="none" aria-hidden="true">
            <path d="M6.6 66.85L10.45 73.5C11.25 74.9 12.4 76 13.75 76.8L27.5 53H0C0 54.55 0.4 56.1 1.2 57.5L6.6 66.85Z" fill="#0066DA" />
            <path d="M43.65 25L29.9 1.2C28.55 2 27.4 3.1 26.6 4.5L1.2 48.5C0.4 49.9 0 51.45 0 53H27.5L43.65 25Z" fill="#00AC47" />
            <path d="M73.55 76.8C74.9 76 76.05 74.9 76.85 73.5L86.1 57.5C86.9 56.1 87.3 54.55 87.3 53H59.8L73.55 76.8Z" fill="#EA4335" />
            <path d="M43.65 25L57.4 1.2C56.05 0.4 54.5 0 52.9 0H34.4C32.8 0 31.25 0.4 29.9 1.2L43.65 25Z" fill="#00832D" />
            <path d="M59.8 53H27.5L13.75 76.8C15.1 77.6 16.65 78 18.25 78H69.05C70.65 78 72.2 77.6 73.55 76.8L59.8 53Z" fill="#2684FC" />
            <path d="M73.4 26.5L60.7 4.5C59.9 3.1 58.75 2 57.4 1.2L43.65 25L59.8 53H87.3C87.3 51.45 86.9 49.9 86.1 48.5L73.4 26.5Z" fill="#FFBA00" />
          </svg>
          <span>악보 모음</span>
          <svg className="studio-drive-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="7" y1="17" x2="17" y2="7" />
            <polyline points="7 7 17 7 17 17" />
          </svg>
        </a>
      </header>

      {/* 2. Search Bar */}
      <div className="studio-search-wrap">
        <span className="studio-search-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        </span>
        <input
          type="search"
          className="studio-search-input"
          placeholder="곡 이름·작곡가 검색"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="곡 검색"
        />
        {searchQuery && (
          <button
            type="button"
            className="studio-search-clear"
            onClick={() => setSearchQuery('')}
            aria-label="검색어 지우기"
          >
            ×
          </button>
        )}
      </div>

      <div className="studio-view-mode-row">
        <div className="studio-view-mode-toggle" role="group" aria-label="보기 방식">
          <button
            type="button"
            className="studio-view-mode-button"
            aria-label="갤러리"
            aria-pressed={activeViewMode === 'gallery'}
            onClick={() => handleViewModeChange('gallery')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
            </svg>
          </button>
          <button
            type="button"
            className="studio-view-mode-button"
            aria-label="리스트"
            aria-pressed={activeViewMode === 'list'}
            onClick={() => handleViewModeChange('list')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M9 5h12M9 12h12M9 19h12" />
              <circle cx="4" cy="5" r="1" />
              <circle cx="4" cy="12" r="1" />
              <circle cx="4" cy="19" r="1" />
            </svg>
          </button>
        </div>
      </div>

      {/* 3. Program Scope Dropdown, Score Suite & Play All */}
      <div className="studio-scope-row">
        <ProgramScopeMenu
          scopes={scopes}
          selectedScopeId={effectiveScopeId}
          onSelectScope={handleSelectScope}
        />
        {(canOpenScoreSuite || canPlayAll) && (
          <div className="studio-scope-actions">
            {canOpenScoreSuite && (
              <button
                type="button"
                className="studio-score-suite-btn"
                onClick={handleOpenScoreSuite}
                aria-label={perfScoreSuite && perfScoreSuite.items.length > 1 ? '모음곡 악보 연속 보기' : '악보 보기'}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                </svg>
                <span>{perfScoreSuite && perfScoreSuite.items.length > 1 ? '악보 연속' : '악보 보기'}</span>
              </button>
            )}
            {canPlayAll && (
              <button
                type="button"
                className="studio-play-all-btn"
                onClick={handlePlayAll}
                aria-label="전체 재생"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                <span>전체 재생</span>
              </button>
            )}
          </div>
        )}
        {(canOpenScoreSuite || canPlayAll) && !actionsTipSeen && (
          <button type="button" className="studio-actions-tip" onClick={dismissActionsTip}>
            곡을 골라 이어 듣고, 악보도 이어 볼 수 있어요
          </button>
        )}
      </div>

      {effectiveScopeId === 'ALL' && guideScopeId && !searchQuery && (
        <div className="studio-scope-hint" role="note">
          <span>공연을 고르면 전체 재생·악보 연속을 쓸 수 있어요.</span>
          <button
            type="button"
            className="studio-scope-hint-btn"
            onClick={() => handleSelectScope(guideScopeId)}
          >
            공연 보기
          </button>
        </div>
      )}

      {/* 4. Empty State */}
      {displayedPieces.length === 0 && (
        <div
          style={{
            padding: '32px 16px',
            backgroundColor: 'var(--bg-card)',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--border-subtle)',
            textAlign: 'center',
            color: 'var(--text-muted)',
            fontSize: '15px',
          }}
        >
          {searchQuery ? '검색 결과가 없습니다.' : '등록된 연습곡이 없습니다.'}
        </div>
      )}

      {/* 5. Piece List */}
      <div className={`studio-piece-list${activeViewMode === 'gallery' ? ' is-gallery' : ''}`}>
        {displayedPieces.map(({ piece, orderNumber }) => (
          activeViewMode === 'gallery' ? (
            <PieceGalleryCard
              key={piece.id}
              piece={piece}
              tracks={tracksByPieceId.get(piece.id) || []}
              todayStr={todayStr}
              onClick={() => setSelectedPieceId(piece.id)}
            />
          ) : (
            <PieceListItem
              key={piece.id}
              piece={piece}
              tracks={tracksByPieceId.get(piece.id) || []}
              orderNumber={orderNumber}
              todayStr={todayStr}
              onClick={() => setSelectedPieceId(piece.id)}
            />
          )
        ))}
      </div>

      {showPlayAllPicker && isPerformanceScope && (
        <PlayAllPickerSheet
          performanceTitle={performanceTitle}
          choices={playAllChoices}
          onClose={() => setShowPlayAllPicker(false)}
          onStart={handleStartPlayAll}
        />
      )}
    </div>
  );
};
