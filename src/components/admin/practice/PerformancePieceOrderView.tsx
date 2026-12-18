import React, { useState, useEffect, useRef, useMemo } from 'react';
import type { Performance, PracticeCatalog } from '../../../types/rollbook';
import { sheetsService } from '../../../services/sheets';
import { reorderArray } from '../../../utils/adminPracticeGroups';
import { AddPieceToPerformanceModal } from './AddPieceToPerformanceModal';

interface PerformancePieceOrderViewProps {
  performance: Performance;
  catalog: PracticeCatalog;
  onBack: () => void;
  onEditPerformance: () => void;
  onDataChanged: () => void;
}

function formatMonthDay(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length < 3) return dateStr;
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  return `${m}월 ${d}일`;
}

const DragHandleIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <circle cx="5.5" cy="3.5" r="1.3" />
    <circle cx="10.5" cy="3.5" r="1.3" />
    <circle cx="5.5" cy="8" r="1.3" />
    <circle cx="10.5" cy="8" r="1.3" />
    <circle cx="5.5" cy="12.5" r="1.3" />
    <circle cx="10.5" cy="12.5" r="1.3" />
  </svg>
);

export const PerformancePieceOrderView: React.FC<PerformancePieceOrderViewProps> = ({
  performance,
  catalog,
  onBack,
  onEditPerformance,
  onDataChanged,
}) => {
  const [showAddPieceModal, setShowAddPieceModal] = useState(false);
  const [localOverride, setLocalOverride] = useState<{ performanceId: string; pieceIds: string[] } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const serverOrder = useMemo(() => {
    return (catalog.performancePieces || [])
      .filter((pp) => pp.performanceId === performance.id && !pp.isArchived)
      .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0))
      .map((pp) => pp.pieceId);
  }, [performance.id, catalog.performancePieces]);

  const orderedPieceIds =
    localOverride && localOverride.performanceId === performance.id
      ? localOverride.pieceIds
      : serverOrder;

  const pieceMap = useMemo(() => {
    return new Map((catalog.pieces || []).map((p) => [p.id, p]));
  }, [catalog.pieces]);

  const visiblePieceCount = useMemo(() => {
    return orderedPieceIds.reduce((acc, id) => (pieceMap.has(id) ? acc + 1 : acc), 0);
  }, [orderedPieceIds, pieceMap]);

  const isDragDisabled = Boolean(performance.isArchived) || visiblePieceCount <= 1;

  const candidatePieces = useMemo(() => {
    const existing = new Set(orderedPieceIds);
    return (catalog.pieces || []).filter((p) => !p.isArchived && !existing.has(p.id));
  }, [catalog.pieces, orderedPieceIds]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (dragFromIndex === null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        activePointerIdRef.current = null;
        setDragFromIndex(null);
        setDragOverIndex(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dragFromIndex]);

  const triggerDebouncedSave = (newPieceIds: string[]) => {
    setSaveError(null);
    setLocalOverride({ performanceId: performance.id, pieceIds: newPieceIds });
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(async () => {
      try {
        await sheetsService.setPerformancePieces(performance.id, newPieceIds);
        setLocalOverride(null);
        onDataChanged();
      } catch (err: unknown) {
        console.warn('[PerformancePieceOrderView] Failed to save order:', err);
        setLocalOverride(null);
        setSaveError('순서를 저장하지 못했어요. 이전 순서로 되돌렸습니다.');
      }
    }, 300);
  };

  const handleMoveUp = (index: number) => {
    if (performance.isArchived || index <= 0) return;
    const next = reorderArray(orderedPieceIds, index, index - 1);
    triggerDebouncedSave(next);
  };

  const handleMoveDown = (index: number) => {
    if (performance.isArchived || index >= orderedPieceIds.length - 1) return;
    const next = reorderArray(orderedPieceIds, index, index + 1);
    triggerDebouncedSave(next);
  };

  const handleRemovePiece = (pieceId: string) => {
    if (performance.isArchived) return;
    const next = orderedPieceIds.filter((id) => id !== pieceId);
    triggerDebouncedSave(next);
  };

  const handleAddPiece = (pieceId: string) => {
    if (performance.isArchived) return;
    const next = [...orderedPieceIds, pieceId];
    triggerDebouncedSave(next);
    setShowAddPieceModal(false);
  };

  const resolveOverIndex = (clientY: number): number | null => {
    const container = listRef.current;
    if (!container) return null;
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-index]'));
    if (rows.length === 0) return null;

    let closestIdx: number | null = null;
    let closestDistance = Number.POSITIVE_INFINITY;

    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      const idx = Number(row.dataset.index);
      if (Number.isNaN(idx)) continue;
      if (clientY >= rect.top && clientY <= rect.bottom) {
        return idx;
      }
      const center = rect.top + rect.height / 2;
      const dist = Math.abs(clientY - center);
      if (dist < closestDistance) {
        closestDistance = dist;
        closestIdx = idx;
      }
    }
    return closestIdx;
  };

  const cancelDrag = () => {
    activePointerIdRef.current = null;
    setDragFromIndex(null);
    setDragOverIndex(null);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>, idx: number) => {
    if (isDragDisabled) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Synthetic pointer events in tests may not register an active pointer id
    }
    activePointerIdRef.current = e.pointerId;
    setDragFromIndex(idx);
    setDragOverIndex(idx);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragFromIndex === null || activePointerIdRef.current !== e.pointerId) return;
    const targetIdx = resolveOverIndex(e.clientY);
    if (targetIdx !== null && targetIdx !== dragOverIndex) {
      setDragOverIndex(targetIdx);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragFromIndex === null || activePointerIdRef.current !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // Ignore when synthetic pointer event did not capture
    }
    const fromIdx = dragFromIndex;
    const overIdx = dragOverIndex;
    cancelDrag();

    if (overIdx !== null && overIdx !== fromIdx) {
      const next = reorderArray(orderedPieceIds, fromIdx, overIdx);
      triggerDebouncedSave(next);
    }
  };

  const dateFormatted = performance.performanceDate
    ? formatMonthDay(performance.performanceDate)
    : '날짜 미정';

  return (
    <div className="program-order-section">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
        <button
          type="button"
          onClick={onBack}
          style={{
            background: 'transparent',
            border: 'none',
            color: 'var(--brand-primary)',
            fontSize: '14px',
            fontWeight: 600,
            cursor: 'pointer',
            minHeight: '44px',
            display: 'flex',
            alignItems: 'center',
            padding: 0,
          }}
        >
          ← 공연 목록
        </button>
        <button
          type="button"
          onClick={onEditPerformance}
          style={{
            padding: '6px 14px',
            minHeight: '44px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-card)',
            color: 'var(--text-main)',
            fontSize: '13px',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          편집
        </button>
      </div>

      <div style={{ marginBottom: '16px' }}>
        <h3 style={{ margin: '0 0 4px 0', fontSize: '18px', fontWeight: 700 }}>
          {performance.title}
        </h3>
        <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
          {dateFormatted}{performance.venue ? ` · ${performance.venue}` : ''}
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '20px 0 12px 0' }}>
        <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700 }}>
          공연 곡 순서 ({orderedPieceIds.length}곡)
        </h4>
        <button
          type="button"
          disabled={Boolean(performance.isArchived)}
          onClick={() => setShowAddPieceModal(true)}
          style={{
            minHeight: '44px',
            padding: '6px 14px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-card)',
            color: 'var(--brand-primary)',
            fontSize: '13px',
            fontWeight: 700,
            cursor: performance.isArchived ? 'not-allowed' : 'pointer',
            opacity: performance.isArchived ? 0.5 : 1,
          }}
        >
          + 곡 넣기
        </button>
      </div>

      {saveError && (
        <div className="order-save-error" role="alert">
          {saveError}
        </div>
      )}

      <div className="program-order-list" ref={listRef}>
        {orderedPieceIds.length === 0 ? (
          <div style={{ padding: '32px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: '14px' }}>
            이 공연에 등록된 곡이 없습니다.
          </div>
        ) : (
          orderedPieceIds.map((pieceId, idx) => {
            const piece = pieceMap.get(pieceId);
            if (!piece) return null;
            const isFirst = idx === 0;
            const isLast = idx === orderedPieceIds.length - 1;
            const isDragging = dragFromIndex === idx;
            const isDropBefore =
              dragFromIndex !== null && dragOverIndex === idx && dragOverIndex < dragFromIndex;
            const isDropAfter =
              dragFromIndex !== null && dragOverIndex === idx && dragOverIndex > dragFromIndex;

            const rowClassName = [
              'program-order-row',
              isDragging ? 'is-dragging' : '',
              isDropBefore ? 'is-drop-before' : '',
              isDropAfter ? 'is-drop-after' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <div key={pieceId} data-index={idx} className={rowClassName}>
                <button
                  type="button"
                  disabled={isDragDisabled}
                  className="order-drag-handle"
                  aria-label="순서 끌어 옮기기"
                  onPointerDown={(e) => handlePointerDown(e, idx)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={cancelDrag}
                >
                  <DragHandleIcon />
                </button>
                <div className="program-order-index">{idx + 1}</div>
                <div className="program-order-info">
                  <span className="program-order-title">{piece.title}</span>
                  <span className="program-order-composer">
                    {piece.composer || '작곡가 미상'}
                  </span>
                </div>
                <div className="program-order-actions">
                  <button
                    type="button"
                    disabled={isFirst || Boolean(performance.isArchived)}
                    onClick={() => handleMoveUp(idx)}
                    className="order-btn"
                    aria-label="위로 이동"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={isLast || Boolean(performance.isArchived)}
                    onClick={() => handleMoveDown(idx)}
                    className="order-btn"
                    aria-label="아래로 이동"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(performance.isArchived)}
                    onClick={() => handleRemovePiece(pieceId)}
                    className="order-btn remove"
                    aria-label="공연에서 빼기"
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {showAddPieceModal && (
        <AddPieceToPerformanceModal
          candidatePieces={candidatePieces}
          onClose={() => setShowAddPieceModal(false)}
          onSelectPiece={handleAddPiece}
        />
      )}
    </div>
  );
};
