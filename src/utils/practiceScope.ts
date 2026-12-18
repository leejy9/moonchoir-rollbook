import type {
  Performance,
  PracticeCatalog,
  PracticePerformancePiece,
  PracticePiece,
  PracticeProgramPiece,
  ProgramCard,
} from '../types/rollbook';

export interface ProgramScopeItem {
  id: string; // 'ALL' | performanceId | 'UNASSIGNED' | `DIVIDER_${number}`
  title: string;
  dateStr?: string; // e.g. '12월 14일'
  pieceCount: number;
  isPast?: boolean;
  isDivider?: boolean;
}

export type PerformanceScopeItem = ProgramScopeItem;

export interface ScopedPieceItem {
  piece: PracticePiece;
  orderNumber?: number; // 1-based index if viewing a specific performance scope
}

/**
 * Format YYYY-MM-DD date string to 'M월 D일'
 */
function formatMonthDay(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length < 3) return dateStr;
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  return `${m}월 ${d}일`;
}

/**
 * 칩 표시용 공연 이름: 앞의 4자리 연도와 공백(예: "2026 ")만 떼고 반환한다.
 * 뗀 뒤 비어 있으면 원래 이름을 유지한다.
 */
export function formatScopeChipLabel(title: string): string {
  const stripped = title.replace(/^\d{4}\s+/, '');
  return stripped || title;
}

/**
 * Build structured performance scope dropdown items (MEMBER_UX_V3_SPEC §3-1, V18).
 * Order:
 * 1. 전체 곡
 * 2. 구분선
 * 3. 다가오는 공연 (날짜 오름차순, 날짜 미정은 맨 뒤)
 * 4. 공연 미정 (0개면 생략)
 * 5. 구분선 (지난 공연이 있을 때만)
 * 6. 지난 공연 (날짜 내림차순, 흐리게)
 *
 * Rule:
 * - 날짜는 performanceDate만 쓰고, 일정·시즌 카드·performanceCategories는 이 계산에 쓰지 않는다.
 * - 공연 미정 = 보관되지 않은 공연 연결이 없는 곡.
 * - 시즌 카드는 연습실 범위에 나오지 않는다.
 */
export function buildPerformanceScopes(
  catalog: PracticeCatalog,
  todayStr: string
): ProgramScopeItem[] {
  const activePieces = catalog.pieces.filter((p) => !p.isArchived);
  const activePiecesMap = new Map(activePieces.map((p) => [p.id, p]));
  const unarchivedLinks = (catalog.performancePieces || []).filter(
    (pp) => !pp.isArchived && activePiecesMap.has(pp.pieceId)
  );

  // Group unarchived links by performanceId
  const linksByPerfId = new Map<string, PracticePerformancePiece[]>();
  const piecesWithLinks = new Set<string>();

  for (const link of unarchivedLinks) {
    piecesWithLinks.add(link.pieceId);
    const existing = linksByPerfId.get(link.performanceId);
    if (existing) {
      existing.push(link);
    } else {
      linksByPerfId.set(link.performanceId, [link]);
    }
  }

  // Active unarchived performances
  const unarchivedPerfs = (catalog.performances || []).filter((p) => !p.isArchived);

  interface PerfWithMeta {
    perf: Performance;
    rawDate?: string;
    dateStr?: string;
    pieceCount: number;
    isPast: boolean;
  }

  const upcomingPerfs: PerfWithMeta[] = [];
  const pastPerfs: PerfWithMeta[] = [];

  for (const perf of unarchivedPerfs) {
    const perfLinks = linksByPerfId.get(perf.id) || [];
    const distinctPieceIds = new Set(perfLinks.map((l) => l.pieceId));
    const pieceCount = distinctPieceIds.size;

    // "곡이 하나도 연결되지 않은 공연은 메뉴에 넣지 않는다."
    if (pieceCount === 0) continue;

    const rawDate =
      perf.performanceDate && perf.performanceDate.trim() !== '' ? perf.performanceDate : undefined;
    const isPast = rawDate !== undefined && rawDate < todayStr;
    const dateStr = rawDate ? formatMonthDay(rawDate) : undefined;

    const meta: PerfWithMeta = {
      perf,
      rawDate,
      dateStr,
      pieceCount,
      isPast,
    };

    if (isPast) {
      pastPerfs.push(meta);
    } else {
      upcomingPerfs.push(meta);
    }
  }

  // Sort upcoming: ascending by date. Undefined rawDate goes to the end.
  upcomingPerfs.sort((a, b) => {
    if (!a.rawDate && !b.rawDate) return a.perf.title.localeCompare(b.perf.title);
    if (!a.rawDate) return 1;
    if (!b.rawDate) return -1;
    return a.rawDate.localeCompare(b.rawDate) || a.perf.title.localeCompare(b.perf.title);
  });

  // Sort past: descending by date
  pastPerfs.sort((a, b) => {
    if (!a.rawDate && !b.rawDate) return a.perf.title.localeCompare(b.perf.title);
    if (!a.rawDate) return 1;
    if (!b.rawDate) return -1;
    return b.rawDate.localeCompare(a.rawDate) || a.perf.title.localeCompare(b.perf.title);
  });

  // Unassigned pieces: active pieces with 0 unarchived performance links
  const unassignedPieces = activePieces.filter((p) => !piecesWithLinks.has(p.id));
  const unassignedCount = unassignedPieces.length;

  const result: ProgramScopeItem[] = [];

  // 1. 전체 곡
  result.push({
    id: 'ALL',
    title: '전체 곡',
    pieceCount: activePieces.length,
  });

  // 2. 구분선
  result.push({
    id: 'DIVIDER_1',
    title: '',
    pieceCount: 0,
    isDivider: true,
  });

  // 3. 다가오는 공연
  for (const item of upcomingPerfs) {
    result.push({
      id: item.perf.id,
      title: item.perf.title,
      dateStr: item.dateStr,
      pieceCount: item.pieceCount,
      isPast: false,
    });
  }

  // 4. 공연 미정 (0개면 생략)
  if (unassignedCount > 0) {
    result.push({
      id: 'UNASSIGNED',
      title: '공연 미정',
      pieceCount: unassignedCount,
    });
  }

  // 5. 구분선 & 지난 공연 (있을 때만)
  if (pastPerfs.length > 0) {
    result.push({
      id: 'DIVIDER_2',
      title: '',
      pieceCount: 0,
      isDivider: true,
    });

    for (const item of pastPerfs) {
      result.push({
        id: item.perf.id,
        title: item.perf.title,
        dateStr: item.dateStr,
        pieceCount: item.pieceCount,
        isPast: true,
      });
    }
  }

  return result;
}

/**
 * Backward compatibility alias for buildPerformanceScopes
 */
export function buildProgramScopes(
  catalog: PracticeCatalog,
  _programCards?: unknown,
  _schedules?: unknown,
  _config?: unknown,
  todayStr: string = ''
): ProgramScopeItem[] {
  return buildPerformanceScopes(catalog, todayStr);
}

function isPerformanceScopeItem(item: ProgramScopeItem): boolean {
  return !item.isDivider && item.id !== 'ALL' && item.id !== 'UNASSIGNED';
}

/**
 * 연습실을 열 때 기본으로 보여 줄 공연: 날짜가 있고 아직 지나지 않은 가장 가까운 공연.
 * 없으면 null(호출부가 "전체 곡"으로 되돌린다). 날짜 미정 공연은 가까운 공연으로 치지 않는다.
 */
export function getNearestUpcomingScopeId(scopes: ProgramScopeItem[]): string | null {
  const found = scopes.find((s) => isPerformanceScopeItem(s) && !s.isPast && Boolean(s.dateStr));
  return found ? found.id : null;
}

/**
 * "전체 곡" 안내의 [공연 보기] 버튼이 고를 공연: 가까운 다가오는 공연, 없으면 가장 최근 지난 공연.
 * 고를 공연이 하나도 없으면 null.
 */
export function getGuideScopeId(scopes: ProgramScopeItem[]): string | null {
  const nearest = getNearestUpcomingScopeId(scopes);
  if (nearest) return nearest;
  const recentPast = scopes.find((s) => isPerformanceScopeItem(s) && s.isPast);
  if (recentPast) return recentPast.id;
  const anyPerf = scopes.find((s) => isPerformanceScopeItem(s));
  return anyPerf ? anyPerf.id : null;
}

/**
 * Filter and sort pieces according to selected scope (MEMBER_UX_V3_SPEC §3-1).
 */
export function filterPiecesByScope(
  pieces: PracticePiece[],
  links: (PracticePerformancePiece | PracticeProgramPiece)[],
  selectedScopeId: string
): ScopedPieceItem[] {
  const activePieces = pieces.filter((p) => !p.isArchived);
  const activePiecesMap = new Map(activePieces.map((p) => [p.id, p]));

  if (selectedScopeId === 'ALL') {
    return [...activePieces]
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .map((piece) => ({ piece }));
  }

  if (selectedScopeId === 'UNASSIGNED') {
    const piecesWithLinks = new Set(
      links
        .filter((l) => !l.isArchived && activePiecesMap.has(l.pieceId))
        .map((l) => l.pieceId)
    );

    return activePieces
      .filter((p) => !piecesWithLinks.has(p.id))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .map((piece) => ({ piece }));
  }

  // Filter links for this performance/program that are not archived and point to active pieces
  const matchedLinks = links
    .filter((l) => {
      if (l.isArchived || !activePiecesMap.has(l.pieceId)) return false;
      const targetId = 'performanceId' in l ? l.performanceId : l.programId;
      return targetId === selectedScopeId;
    })
    .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0));

  return matchedLinks.map((link, idx) => ({
    piece: activePiecesMap.get(link.pieceId)!,
    orderNumber: idx + 1,
  }));
}

/**
 * Search pieces by title, composer, arranger, or connected performance/program title.
 */
export function searchPieces(
  items: ScopedPieceItem[],
  containers: (Performance | ProgramCard)[],
  links: (PracticePerformancePiece | PracticeProgramPiece)[],
  query: string
): ScopedPieceItem[] {
  const normalizedQuery = query.trim().toLowerCase().replace(/\s+/g, '');
  if (!normalizedQuery) return items;

  const containerMap = new Map(containers.map((c) => [c.id, c.title]));
  const pieceContainerTitlesMap = new Map<string, string[]>();

  for (const l of links) {
    if (l.isArchived) continue;
    const targetId = 'performanceId' in l ? l.performanceId : l.programId;
    const containerTitle = containerMap.get(targetId);
    if (!containerTitle) continue;
    const existing = pieceContainerTitlesMap.get(l.pieceId);
    if (existing) {
      existing.push(containerTitle);
    } else {
      pieceContainerTitlesMap.set(l.pieceId, [containerTitle]);
    }
  }

  return items.filter(({ piece }) => {
    const title = piece.title.toLowerCase().replace(/\s+/g, '');
    if (title.includes(normalizedQuery)) return true;

    const composer = (piece.composer || '').toLowerCase().replace(/\s+/g, '');
    if (composer.includes(normalizedQuery)) return true;

    const arranger = (piece.arranger || '').toLowerCase().replace(/\s+/g, '');
    if (arranger.includes(normalizedQuery)) return true;

    const containerTitles = pieceContainerTitlesMap.get(piece.id) || [];
    for (const ct of containerTitles) {
      if (ct.toLowerCase().replace(/\s+/g, '').includes(normalizedQuery)) {
        return true;
      }
    }

    return false;
  });
}
