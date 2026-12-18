import React, { useCallback, useMemo, useRef, useState } from 'react';
import { sheetsService } from '../../services/sheets';
import { PREFERENCE_KEYS, readPreferenceState, writePreference } from '../../services/sheetsStorage';
import { MAX_SCALE, MIN_SCALE } from '../../utils/pinchZoom';
import { buildScoreSuite, resolveSuiteNeighbors } from '../../utils/scoreSuite';
import {
  DEFAULT_SCORE_VIEW_OPTIONS,
  isScoreViewOptions,
  resolveSpreadBounds,
  type ScoreViewOptions,
} from '../../utils/scoreViewOptions';
import { useOptionalAudioPlayer } from '../audio/audioPlayerContext';
import { ScoreSuitePicker } from './ScoreSuitePicker';
import { ScoreViewOptionsMenu } from './ScoreViewOptionsMenu';
import { StudioTour, type StudioTourStep } from './StudioTour';
import { SCORE_TOUR_STORAGE_KEY } from './studioTourStorage';
import { useScorePdfViewer } from './useScorePdfViewer';
import '../../styles/v3/score.css';

export interface ScoreViewerProps {
  pieceId: string;
  performanceId?: string;
  onChangePiece?: (pieceId: string) => void;
  onClose: () => void;
}

export const ScoreViewer: React.FC<ScoreViewerProps> = ({
  pieceId,
  performanceId,
  onChangePiece,
  onClose,
}) => {
  const audioPlayer = useOptionalAudioPlayer();
  const currentTrack = audioPlayer?.currentTrack;
  const playingPieceId = currentTrack?.track.pieceId;
  const queueSource = audioPlayer?.queueSource;
  const catalog = sheetsService.getPracticeCatalog();
  const piece = catalog.pieces.find((p) => p.id === pieceId);
  const config = sheetsService.getConfig();

  const suite = useMemo(
    () => buildScoreSuite(performanceId, catalog),
    [performanceId, catalog]
  );
  const { currentIndex, prevItem, nextItem } = useMemo(
    () => resolveSuiteNeighbors(suite, pieceId),
    [suite, pieceId]
  );
  const isSuiteMode = Boolean(suite && currentIndex >= 0 && onChangePiece);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [entryPage, setEntryPage] = useState<'first' | 'last'>('first');
  const [scoreOptions, setScoreOptions] = useState<ScoreViewOptions>(() => {
    const saved = readPreferenceState(PREFERENCE_KEYS.SCORE_VIEW_OPTIONS, isScoreViewOptions);
    return saved.kind === 'ok' ? saved.value : DEFAULT_SCORE_VIEW_OPTIONS;
  });
  const prevPlayingPieceIdRef = useRef(playingPieceId);
  const pageTurnHandlerRef = useRef<(direction: 'prev' | 'next') => void>(() => {});
  const handlePdfPageTurn = useCallback(
    (direction: 'prev' | 'next') => pageTurnHandlerRef.current(direction),
    []
  );
  const handleOptionsChange = useCallback((nextOptions: ScoreViewOptions) => {
    setScoreOptions(nextOptions);
    writePreference(PREFERENCE_KEYS.SCORE_VIEW_OPTIONS, nextOptions);
  }, []);
  const closeOptions = useCallback(() => setOptionsOpen(false), []);

  const storageUrl = piece?.scoreStorageKey
    ? `${config.mediaPublicBaseUrl || ''}/${piece.scoreStorageKey}`
    : null;

  const containerRef = useRef<HTMLDivElement>(null);
  const viewerDivRef = useRef<HTMLDivElement>(null);
  const suiteTriggerRef = useRef<HTMLButtonElement>(null);
  const zoomControlsRef = useRef<HTMLDivElement>(null);
  const optionsButtonRef = useRef<HTMLButtonElement>(null);
  const optionsMenuRef = useRef<HTMLDivElement>(null);

  const {
    loading,
    error,
    numPages,
    currentPage,
    zoomRatio,
    spreadMode,
    handleZoomIn,
    handleZoomOut,
    handleResetZoom,
    goToPage,
  } = useScorePdfViewer({
    storageUrl,
    containerRef,
    viewerDivRef,
    initialPage: entryPage,
    fitMode: scoreOptions.fitMode,
    navMode: scoreOptions.navMode,
    spreadMode: scoreOptions.spreadMode,
    onPageTurn: handlePdfPageTurn,
  });

  const switchSuitePiece = useCallback(
    (targetPieceId: string, pageTarget: 'first' | 'last' = 'first') => {
      if (!onChangePiece || targetPieceId === pieceId) return;
      setEntryPage(pageTarget);
      onChangePiece(targetPieceId);
    },
    [onChangePiece, pieceId]
  );

  React.useEffect(() => {
    const previousPlayingPieceId = prevPlayingPieceIdRef.current;
    prevPlayingPieceIdRef.current = playingPieceId;

    if (
      !isSuiteMode ||
      !scoreOptions.syncWithAudio ||
      !playingPieceId ||
      playingPieceId === previousPlayingPieceId ||
      playingPieceId === pieceId ||
      (queueSource?.kind === 'performance' && queueSource.id !== performanceId) ||
      !suite?.items.some((item) => item.piece.id === playingPieceId)
    ) {
      return;
    }

    switchSuitePiece(playingPieceId, 'first');
  }, [
    isSuiteMode,
    performanceId,
    pieceId,
    playingPieceId,
    queueSource,
    scoreOptions.syncWithAudio,
    suite,
    switchSuitePiece,
  ]);

  const pageBounds = resolveSpreadBounds(numPages, currentPage, spreadMode);

  const handlePrevNav = useCallback(() => {
    if (pageBounds.prevTargetPage !== null) {
      goToPage(pageBounds.prevTargetPage, 'prev');
      return;
    }
    if (isSuiteMode && prevItem) {
      switchSuitePiece(prevItem.piece.id, 'last');
    }
  }, [goToPage, isSuiteMode, pageBounds.prevTargetPage, prevItem, switchSuitePiece]);

  const handleNextNav = useCallback(() => {
    if (pageBounds.nextTargetPage !== null) {
      goToPage(pageBounds.nextTargetPage, 'next');
      return;
    }
    if (isSuiteMode && nextItem) {
      switchSuitePiece(nextItem.piece.id, 'first');
    }
  }, [goToPage, isSuiteMode, nextItem, pageBounds.nextTargetPage, switchSuitePiece]);

  React.useEffect(() => {
    pageTurnHandlerRef.current = (direction) => {
      if (direction === 'prev') handlePrevNav();
      else handleNextNav();
    };
  }, [handleNextNav, handlePrevNav]);

  const handleOpenExternal = () => {
    const url = piece?.scoreUrl || storageUrl;
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  };

  const canGoPrev = pageBounds.prevTargetPage !== null || Boolean(isSuiteMode && prevItem);
  const canGoNext = pageBounds.nextTargetPage !== null || Boolean(isSuiteMode && nextItem);
  const prevIsPieceSwitch =
    pageBounds.prevTargetPage === null && Boolean(isSuiteMode && prevItem);
  const nextIsPieceSwitch =
    pageBounds.nextTargetPage === null && Boolean(isSuiteMode && nextItem);
  const zoomPercent = Math.round(zoomRatio * 100);
  const scoreTourSteps = useMemo<StudioTourStep[]>(
    () => [
      {
        id: 'score-suite-picker',
        title: '곡 목록',
        description: '공연의 다른 곡으로 바로 이동해요.',
        getTarget: () => suiteTriggerRef.current,
        available: isSuiteMode,
      },
      {
        id: 'score-zoom-controls',
        title: '크기 조절',
        description: '악보를 줄이거나 키워요.',
        getTarget: () => zoomControlsRef.current,
      },
      {
        id: 'score-view-options',
        title: '보기 설정',
        description: '눌러서 악보 보는 방법을 바꿔요.',
        getTarget: () => optionsButtonRef.current,
        onExit: (reason) => {
          if (reason === 'next') setOptionsOpen(true);
        },
      },
      {
        id: 'score-view-options-menu',
        title: '보기 설정 4가지',
        description: [
          '넘김: 세로로 스크롤하거나 페이지를 넘겨요.',
          '쪽: 한 쪽 또는 두 쪽씩 봐요.',
          '맞춤: 한 쪽 전체 또는 화면 폭에 맞춰요.',
          ...(isSuiteMode ? ['음원 따라가기: 재생 중인 곡을 악보가 따라가요.'] : []),
        ].join('\n'),
        getTarget: () => optionsMenuRef.current,
        onExit: () => setOptionsOpen(false),
      },
    ],
    [isSuiteMode]
  );

  return (
    <div className="score-viewer-overlay" role="dialog" aria-modal="true" aria-label="악보 보기">
      {/* 1. Header */}
      <header className="score-viewer-header">
        <div className="score-viewer-header-left">
          <button
            type="button"
            className="score-viewer-back-btn"
            onClick={onClose}
            aria-label="닫기"
          >
            ‹
          </button>
          {isSuiteMode && suite ? (
            <button
              type="button"
              ref={suiteTriggerRef}
              className="score-viewer-suite-trigger"
              onClick={() => setPickerOpen(true)}
              aria-label={`모음곡 곡 선택 (${currentIndex + 1}/${suite.items.length})`}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <circle cx="3" cy="6" r="1" fill="currentColor" />
                <circle cx="3" cy="12" r="1" fill="currentColor" />
                <circle cx="3" cy="18" r="1" fill="currentColor" />
              </svg>
              <span className="score-viewer-suite-count">
                {currentIndex + 1}/{suite.items.length}
              </span>
              <span className="score-viewer-title">{piece?.title || '악보'}</span>
              <span className="score-viewer-suite-caret" aria-hidden="true">
                ▾
              </span>
            </button>
          ) : (
            <h2 className="score-viewer-title">{piece?.title || '악보'}</h2>
          )}
        </div>
        <div className="score-viewer-header-right">
          <div ref={zoomControlsRef} className="score-viewer-zoom-controls">
            <button
              type="button"
              className="score-viewer-zoom-btn"
              onClick={handleZoomOut}
              disabled={zoomRatio <= MIN_SCALE + 0.02}
              aria-label="축소"
            >
              −
            </button>
            <button
              type="button"
              className="score-viewer-zoom-btn"
              onClick={handleZoomIn}
              disabled={zoomRatio >= MAX_SCALE - 0.02}
              aria-label="확대"
            >
              +
            </button>
          </div>
          <button
            type="button"
            ref={optionsButtonRef}
            className="score-viewer-zoom-btn score-viewer-options-btn"
            onClick={() => setOptionsOpen((open) => !open)}
            aria-label="보기 설정"
            aria-expanded={optionsOpen}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="19" cy="12" r="1.8" />
            </svg>
          </button>
        </div>
      </header>
      {optionsOpen && (
        <ScoreViewOptionsMenu
          options={scoreOptions}
          isSuiteMode={isSuiteMode}
          onChange={handleOptionsChange}
          onClose={closeOptions}
          targetRef={optionsMenuRef}
        />
      )}

      {/* 2. PDF Viewer Container */}
      <div className="score-viewer-body">
        {loading && (
          <div className="score-viewer-loading score-viewer-loading-overlay">
            악보를 불러오는 중...
          </div>
        )}

        {error && !loading && (
          <div className="score-viewer-error">
            <p className="score-viewer-error-text">
              {isSuiteMode && !storageUrl && piece?.scoreUrl
                ? '외부 링크로 연결된 악보예요'
                : isSuiteMode && !storageUrl
                ? '이 곡에는 등록된 악보가 없어요'
                : '악보를 열 수 없어요'}
            </p>
            <div className="score-viewer-error-actions">
              {(piece?.scoreUrl || storageUrl) && (
                <button
                  type="button"
                  className="score-viewer-error-btn"
                  onClick={handleOpenExternal}
                >
                  새 탭에서 열기
                </button>
              )}
              {isSuiteMode && prevItem && (
                <button
                  type="button"
                  className="score-viewer-suite-fallback-btn"
                  onClick={() => switchSuitePiece(prevItem.piece.id, 'last')}
                >
                  ‹ 이전 곡
                </button>
              )}
              {isSuiteMode && nextItem && (
                <button
                  type="button"
                  className="score-viewer-suite-fallback-btn primary"
                  onClick={() => switchSuitePiece(nextItem.piece.id, 'first')}
                >
                  다음 곡 ›
                </button>
              )}
            </div>
          </div>
        )}

        <div
          ref={containerRef}
          className="score-viewer-pdf-container"
          style={{ visibility: loading || error ? 'hidden' : 'visible' }}
        >
          <div ref={viewerDivRef} className="pdfViewer" />
        </div>
      </div>

      {/* 3. Bottom Pagination & Continuous Suite Controls */}
      {!loading && (!error || isSuiteMode) && (numPages > 0 || isSuiteMode) && (
        <footer className="score-viewer-bottom-bar">
          <button
            type="button"
            className={`score-viewer-nav-btn ${prevIsPieceSwitch ? 'suite-step' : ''}`}
            onClick={handlePrevNav}
            disabled={!canGoPrev}
            aria-label={prevIsPieceSwitch ? '이전 곡' : '이전 쪽'}
          >
            {prevIsPieceSwitch ? '‹ 이전 곡' : '‹'}
          </button>
          <span className="score-viewer-page-info">
            {pageBounds.label}
            {numPages > 0 && (
              <button
                type="button"
                className="score-viewer-zoom-label"
                onClick={handleResetZoom}
                aria-label="기본 배율로 재맞춤"
                title="기본 배율(100%)로 돌아가기"
              >
                {`${zoomPercent}%`}
              </button>
            )}
          </span>
          <button
            type="button"
            className={`score-viewer-nav-btn ${nextIsPieceSwitch ? 'suite-step' : ''}`}
            onClick={handleNextNav}
            disabled={!canGoNext}
            aria-label={nextIsPieceSwitch ? '다음 곡' : '다음 쪽'}
          >
            {nextIsPieceSwitch ? '다음 곡 ›' : '›'}
          </button>
        </footer>
      )}

      {/* Suite Piece Picker Sheet */}
      {pickerOpen && isSuiteMode && suite && (
        <ScoreSuitePicker
          suite={suite}
          currentPieceId={pieceId}
          playingPieceId={playingPieceId}
          onSelectPiece={(nextId) => switchSuitePiece(nextId, 'first')}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {/* Spacer when mini player is active */}
      {currentTrack && <div className="score-viewer-mini-spacer" />}
      <StudioTour
        steps={scoreTourSteps}
        enabled={!pickerOpen}
        storageKey={SCORE_TOUR_STORAGE_KEY}
      />
    </div>
  );
};
