import React, { useState, useMemo } from 'react';
import type { Performance, PracticeCatalog, ProgramCard, Schedule } from '../../../types/rollbook';
import { getKSTDateString } from '../../../utils/date';
import {
  computeCalendarDDay,
  partitionAdminPerformances,
  summarizePerformanceReadiness,
} from '../../../utils/adminPracticeGroups';
import { PerformanceEditSheet } from './PerformanceEditSheet';
import { PerformancePieceOrderView } from './PerformancePieceOrderView';

interface PerformanceSectionProps {
  catalog: PracticeCatalog;
  programCards?: ProgramCard[];
  schedules?: Schedule[];
  onDataChanged: () => void;
}

function formatMonthDay(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length < 3) return dateStr;
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  return `${m}월 ${d}일`;
}

function formatDDayLabel(targetDate: string, todayStr: string): string {
  const diff = computeCalendarDDay(targetDate, todayStr);
  if (diff === 0) return 'D-Day';
  if (diff > 0) return `D-${diff}`;
  return `D+${Math.abs(diff)}`;
}

const FolderIcon: React.FC = () => (
  <svg
    className="performance-folder-icon"
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  </svg>
);

export const PerformanceSection: React.FC<PerformanceSectionProps> = ({
  catalog,
  programCards = [],
  schedules = [],
  onDataChanged,
}) => {
  const [selectedPerformanceId, setSelectedPerformanceId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [editingPerformance, setEditingPerformance] = useState<Performance | null | undefined>(undefined);

  const todayStr = useMemo(() => getKSTDateString(), []);

  const { upcoming, folders, past, archived } = useMemo(
    () => partitionAdminPerformances(catalog.performances || [], todayStr),
    [catalog.performances, todayStr]
  );

  const selectedPerformance = useMemo(() => {
    if (!selectedPerformanceId) return null;
    return (catalog.performances || []).find((p) => p.id === selectedPerformanceId) || null;
  }, [selectedPerformanceId, catalog.performances]);

  if (selectedPerformance) {
    return (
      <div className="program-order-section">
        <PerformancePieceOrderView
          performance={selectedPerformance}
          catalog={catalog}
          onBack={() => setSelectedPerformanceId(null)}
          onEditPerformance={() => setEditingPerformance(selectedPerformance)}
          onDataChanged={onDataChanged}
        />

        {editingPerformance !== undefined && (
          <PerformanceEditSheet
            performance={editingPerformance}
            onClose={() => setEditingPerformance(undefined)}
            onSaved={onDataChanged}
          />
        )}
      </div>
    );
  }

  const renderPerfCard = (
    perf: Performance,
    variant: 'upcoming' | 'folder' | 'past' | 'archived'
  ) => {
    const summary = summarizePerformanceReadiness(perf.id, catalog, programCards, schedules);
    const dateFormatted = perf.performanceDate ? formatMonthDay(perf.performanceDate) : undefined;
    const metaParts = [dateFormatted, perf.venue].filter(Boolean);
    const metaText = metaParts.length > 0 ? metaParts.join(' · ') : '날짜 미정';
    const dDayText =
      variant === 'upcoming' && perf.performanceDate
        ? formatDDayLabel(perf.performanceDate, todayStr)
        : null;
    const isToday = dDayText === 'D-Day';

    const cardClassName = [
      'performance-card',
      variant === 'folder' ? 'is-folder' : '',
      variant === 'past' ? 'is-past' : '',
      variant === 'archived' ? 'is-archived' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button
        key={perf.id}
        type="button"
        onClick={() => setSelectedPerformanceId(perf.id)}
        className={cardClassName}
      >
        <div className="performance-card-header">
          <div className="performance-card-title-wrap">
            {variant === 'folder' && <FolderIcon />}
            <span className="performance-card-title">{perf.title}</span>
          </div>
          {dDayText && (
            <span className={`performance-dday-badge${isToday ? ' is-today' : ''}`}>
              {dDayText}
            </span>
          )}
          {perf.isArchived && (
            <span className="performance-archived-tag">[보관됨]</span>
          )}
        </div>
        <div className="performance-card-meta">{metaText}</div>
        <div className="performance-card-stats">
          곡 {summary.pieceCount}개 · 악보 {summary.scoreCount}/{summary.pieceCount} · 음원{' '}
          {summary.audioCount}/{summary.pieceCount} · 연결 일정 {summary.linkedScheduleCount}건
        </div>
      </button>
    );
  };

  const hasAnyActive = upcoming.length > 0 || folders.length > 0 || past.length > 0;

  return (
    <div className="program-order-section">
      <div className="performance-toolbar">
        <button
          type="button"
          onClick={() => setShowArchived(!showArchived)}
          className="performance-archive-toggle"
        >
          {showArchived ? '활성 공연 보기' : `보관함 (${archived.length})`}
        </button>

        <button
          type="button"
          onClick={() => setEditingPerformance(null)}
          className="performance-add-btn"
        >
          + 공연
        </button>
      </div>

      {showArchived ? (
        archived.length === 0 ? (
          <div className="performance-empty-state">보관된 공연이 없습니다.</div>
        ) : (
          <div className="performance-card-grid">
            {archived.map((p) => renderPerfCard(p, 'archived'))}
          </div>
        )
      ) : !hasAnyActive ? (
        <div className="performance-empty-state">
          등록된 공연이 없습니다. 오른쪽 위 &apos;+ 공연&apos; 버튼으로 추가해 보세요.
        </div>
      ) : (
        <div className="performance-sections-stack">
          {upcoming.length > 0 && (
            <section className="performance-group-section" aria-label="예정된 공연">
              <h3 className="performance-group-title">예정된 공연 ({upcoming.length})</h3>
              <div className="performance-card-grid">
                {upcoming.map((p) => renderPerfCard(p, 'upcoming'))}
              </div>
            </section>
          )}

          {folders.length > 0 && (
            <section className="performance-group-section" aria-label="상시 폴더">
              <h3 className="performance-group-title">상시 폴더 · 날짜 미정 ({folders.length})</h3>
              <div className="performance-card-grid">
                {folders.map((p) => renderPerfCard(p, 'folder'))}
              </div>
            </section>
          )}

          {past.length > 0 && (
            <details className="performance-past-details">
              <summary className="performance-past-summary">
                지난 공연 ({past.length})
              </summary>
              <div className="performance-card-grid is-past">
                {past.map((p) => renderPerfCard(p, 'past'))}
              </div>
            </details>
          )}
        </div>
      )}

      {editingPerformance !== undefined && (
        <PerformanceEditSheet
          performance={editingPerformance}
          onClose={() => setEditingPerformance(undefined)}
          onSaved={onDataChanged}
        />
      )}
    </div>
  );
};
