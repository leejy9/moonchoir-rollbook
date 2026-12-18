import React from 'react';
import type { AppConfig, PracticeCatalog, PracticePiece, ProgramCard, Schedule } from '../../../types/rollbook';
import { ProgramScopeMenu } from '../../studio/ProgramScopeMenu';
import { buildPerformanceScopes, filterPiecesByScope, searchPieces } from '../../../utils/practiceScope';
import { getKSTDateString } from '../../../utils/date';
import { isVideoTrack } from '../../../utils/youtubeUrl';
import {
  filterAdminPiecesByQuickChip,
  type AdminPieceQuickChip,
} from '../../../utils/adminPracticeGroups';
import { useUploadQueue } from '../../../services/media/uploadQueue';

interface PieceListSectionProps {
  catalog: PracticeCatalog;
  programCards?: ProgramCard[];
  schedules?: Schedule[];
  config: AppConfig;
  currentScopeId: string;
  onSelectScope: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  showArchived: boolean;
  onToggleArchived: () => void;
  onSelectPiece: (piece: PracticePiece) => void;
  onAddNewPiece: () => void;
}

const QUICK_CHIPS: ReadonlyArray<{ id: AdminPieceQuickChip; label: string }> = [
  { id: 'ALL', label: '전체' },
  { id: 'NO_SCORE', label: '악보 없음' },
  { id: 'NO_AUDIO', label: '음원 없음' },
  { id: 'UNASSIGNED', label: '공연 미배정' },
];

export const PieceListSection: React.FC<PieceListSectionProps> = ({
  catalog,
  currentScopeId,
  onSelectScope,
  searchQuery,
  onSearchChange,
  showArchived,
  onToggleArchived,
  onSelectPiece,
  onAddNewPiece,
}) => {
  const { haltedJobs, dismissHaltedJob } = useUploadQueue();
  const [showHaltedList, setShowHaltedList] = React.useState(false);
  const [quickChip, setQuickChip] = React.useState<AdminPieceQuickChip>('ALL');

  // 1. Performance scopes (V3-15)
  const scopes = React.useMemo(() => {
    return buildPerformanceScopes(catalog, getKSTDateString());
  }, [catalog]);

  // Check if a piece is unassigned to any performance link (V3-15/V3-16 invariant)
  const unassignedPieceIds = React.useMemo(() => {
    const assigned = new Set(
      (catalog.performancePieces || [])
        .filter((pp) => !pp.isArchived)
        .map((pp) => pp.pieceId)
    );
    return new Set((catalog.pieces || []).filter((p) => !assigned.has(p.id)).map((p) => p.id));
  }, [catalog.performancePieces, catalog.pieces]);

  // Map pieceId -> affiliated active performance titles
  const performanceTitlesByPieceId = React.useMemo(() => {
    const perfMap = new Map(
      (catalog.performances || [])
        .filter((p) => !p.isArchived)
        .map((p) => [p.id, p.title])
    );
    const map = new Map<string, string[]>();
    for (const link of catalog.performancePieces || []) {
      if (link.isArchived) continue;
      const title = perfMap.get(link.performanceId);
      if (!title) continue;
      const list = map.get(link.pieceId);
      if (list) {
        if (!list.includes(title)) list.push(title);
      } else {
        map.set(link.pieceId, [title]);
      }
    }
    return map;
  }, [catalog.performances, catalog.performancePieces]);

  // 2. Filter pieces by archive toggle, scope, search, and quick chip
  const filteredPieces = React.useMemo(() => {
    let pieces = catalog.pieces || [];
    if (!showArchived) {
      pieces = pieces.filter((p) => !p.isArchived);
    }
    const scoped = filterPiecesByScope(pieces, catalog.performancePieces, currentScopeId);
    const searched = searchPieces(scoped, catalog.performances, catalog.performancePieces, searchQuery || '');
    if (quickChip === 'ALL') return searched;
    const allowedIds = new Set(
      filterAdminPiecesByQuickChip(
        searched.map((item) => item.piece),
        catalog.tracks || [],
        unassignedPieceIds,
        quickChip
      ).map((p) => p.id)
    );
    return searched.filter((item) => allowedIds.has(item.piece.id));
  }, [catalog, showArchived, currentScopeId, searchQuery, quickChip, unassignedPieceIds]);

  return (
    <div className="piece-list-section">
      {haltedJobs.length > 0 && (
        <div className="halted-uploads-banner">
          <div>
            <span className="halted-uploads-text">
              멈춘 업로드 {haltedJobs.length}개
            </span>
            {showHaltedList && (
              <ul style={{ margin: '8px 0 0 0', paddingLeft: '18px', fontSize: '12px' }}>
                {haltedJobs.map((j) => (
                  <li key={j.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0' }}>
                    <span>{j.title} ({j.fileName})</span>
                    <button
                      type="button"
                      onClick={() => dismissHaltedJob(j.id)}
                      style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-muted)' }}
                    >
                      × 닫기
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            className="halted-uploads-btn"
            onClick={() => setShowHaltedList(!showHaltedList)}
          >
            {showHaltedList ? '접기' : '펼치기'}
          </button>
        </div>
      )}

      <div className="piece-list-controls">
        <input
          type="search"
          className="piece-search-input"
          placeholder="곡 이름·작곡가·공연"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
        />

        <ProgramScopeMenu
          scopes={scopes}
          selectedScopeId={currentScopeId}
          onSelectScope={onSelectScope}
        />

        <button
          type="button"
          className={`piece-archive-toggle-btn ${showArchived ? 'active' : ''}`}
          onClick={onToggleArchived}
        >
          {showArchived ? '보관함 닫기' : '보관함'}
        </button>
      </div>

      <div className="piece-quick-chips" role="group" aria-label="자료 상태 필터">
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip.id}
            type="button"
            aria-pressed={quickChip === chip.id}
            className={`piece-quick-chip${quickChip === chip.id ? ' active' : ''}`}
            onClick={() => setQuickChip(chip.id)}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="admin-piece-list">
        {filteredPieces.length === 0 ? (
          <div style={{ padding: '32px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
            연습곡이 없습니다.
          </div>
        ) : (
          filteredPieces.map(({ piece, orderNumber }) => {
            const isUnassigned = unassignedPieceIds.has(piece.id);
            const pieceTracks = (catalog.tracks || []).filter((t) => t.pieceId === piece.id && !t.isArchived);
            const audioCount = pieceTracks.filter((t) => !isVideoTrack(t)).length;
            const videoCount = pieceTracks.filter(isVideoTrack).length;
            const hasScore = Boolean(piece.scoreStorageKey || piece.scoreUrl);
            const perfTitles = performanceTitlesByPieceId.get(piece.id) || [];
            const visiblePerfs = perfTitles.slice(0, 2);
            const extraPerfCount = perfTitles.length - visiblePerfs.length;

            return (
              <div
                key={piece.id}
                className="admin-piece-row"
                onClick={() => onSelectPiece(piece)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') onSelectPiece(piece);
                }}
              >
                <div className="admin-piece-info">
                  <div className="admin-piece-title-row">
                    {orderNumber !== undefined && (
                      <span style={{ color: 'var(--brand-primary)', fontWeight: 700, marginRight: '4px' }}>
                        {orderNumber}.
                      </span>
                    )}
                    <span className="admin-piece-title">{piece.title}</span>
                    {isUnassigned && <span className="unassigned-tag">공연 미정</span>}
                    {piece.isArchived && (
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        [보관됨]
                      </span>
                    )}
                  </div>

                  <div className="admin-piece-meta">
                    {piece.composer || piece.arranger
                      ? [piece.composer, piece.arranger ? `편곡 ${piece.arranger}` : ''].filter(Boolean).join(' · ')
                      : '작곡가 미상'}
                  </div>

                  <div className="piece-badges-row">
                    {visiblePerfs.map((title) => (
                      <span key={title} className="piece-perf-badge">
                        {title}
                      </span>
                    ))}
                    {extraPerfCount > 0 && (
                      <span className="piece-perf-badge is-more">+{extraPerfCount}</span>
                    )}

                    {hasScore ? (
                      piece.scoreUrl ? (
                        <a
                          href={piece.scoreUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="piece-status-chip has-asset"
                        >
                          악보
                        </a>
                      ) : (
                        <span className="piece-status-chip has-asset">악보</span>
                      )
                    ) : (
                      <span className="piece-status-chip missing">악보 없음</span>
                    )}

                    {audioCount > 0 ? (
                      <span className="piece-status-chip has-asset">음원 {audioCount}</span>
                    ) : (
                      <span className="piece-status-chip missing">음원 없음</span>
                    )}

                    {videoCount > 0 && (
                      <span className="piece-status-chip neutral">영상 {videoCount}</span>
                    )}
                  </div>
                </div>

                <div style={{ color: 'var(--text-muted)', fontSize: '18px' }}>
                  ›
                </div>
              </div>
            );
          })
        )}
      </div>

      <button
        type="button"
        className="admin-fab-btn"
        onClick={onAddNewPiece}
        aria-label="새 연습곡 등록 (곡 추가)"
      >
        + 곡
      </button>
    </div>
  );
};
