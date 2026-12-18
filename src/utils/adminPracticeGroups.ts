import type {
  Performance,
  PracticeCatalog,
  PracticePiece,
  PracticeTrack,
  ProgramCard,
  Schedule,
} from '../types/rollbook';
import { isVideoTrack } from './youtubeUrl';

export type AdminPieceQuickChip = 'ALL' | 'NO_SCORE' | 'NO_AUDIO' | 'UNASSIGNED';

export interface PartitionedAdminPerformances {
  upcoming: Performance[];
  folders: Performance[];
  past: Performance[];
  archived: Performance[];
}

export interface PerformanceReadinessSummary {
  pieceCount: number;
  scoreCount: number;
  audioCount: number;
  linkedScheduleCount: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Pure calendar day difference between targetDateYmd ('YYYY-MM-DD') and todayStr ('YYYY-MM-DD')
 * using Date.UTC only (immune to local timezone / UTC+9 offset shifts).
 */
export function computeCalendarDDay(targetDateYmd: string, todayStr: string): number {
  const [ty, tm, td] = targetDateYmd.split('-').map(Number);
  const [by, bm, bd] = todayStr.split('-').map(Number);
  if ([ty, tm, td, by, bm, bd].some((n) => Number.isNaN(n))) {
    return 0;
  }
  const targetUtc = Date.UTC(ty, tm - 1, td);
  const todayUtc = Date.UTC(by, bm - 1, bd);
  return Math.round((targetUtc - todayUtc) / MS_PER_DAY);
}

/**
 * Partition performances into:
 * - archived: isArchived === true
 * - folders: active & empty performanceDate (sorted by Korean title ascending)
 * - upcoming: active & performanceDate >= todayStr (nearest first, today included as D-Day)
 * - past: active & performanceDate < todayStr (most recent first)
 */
export function partitionAdminPerformances(
  performances: readonly Performance[],
  todayStr: string
): PartitionedAdminPerformances {
  const upcoming: Performance[] = [];
  const folders: Performance[] = [];
  const past: Performance[] = [];
  const archived: Performance[] = [];

  for (const perf of performances) {
    if (perf.isArchived) {
      archived.push(perf);
      continue;
    }
    const rawDate = perf.performanceDate?.trim() || '';
    if (!rawDate) {
      folders.push(perf);
    } else if (rawDate >= todayStr) {
      upcoming.push(perf);
    } else {
      past.push(perf);
    }
  }

  upcoming.sort(
    (a, b) =>
      a.performanceDate.localeCompare(b.performanceDate) ||
      a.title.localeCompare(b.title, 'ko')
  );
  folders.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  past.sort(
    (a, b) =>
      b.performanceDate.localeCompare(a.performanceDate) ||
      a.title.localeCompare(b.title, 'ko')
  );
  archived.sort(
    (a, b) =>
      (b.performanceDate || '').localeCompare(a.performanceDate || '') ||
      a.title.localeCompare(b.title, 'ko')
  );

  return { upcoming, folders, past, archived };
}

/**
 * Summarize readiness counts for a single performance/folder:
 * - pieceCount: unarchived linked pieces
 * - scoreCount: linked pieces having scoreStorageKey or scoreUrl
 * - audioCount: linked pieces having >= 1 active non-video track (!isVideoTrack)
 * - linkedScheduleCount: unarchived & uncancelled schedules belonging to active programCards linked to perfId
 */
export function summarizePerformanceReadiness(
  perfId: string,
  catalog: PracticeCatalog,
  programCards: readonly ProgramCard[],
  schedules: readonly Schedule[]
): PerformanceReadinessSummary {
  const activePieceMap = new Map<string, PracticePiece>();
  for (const piece of catalog.pieces || []) {
    if (!piece.isArchived) {
      activePieceMap.set(piece.id, piece);
    }
  }

  const linkedPieceIds = new Set<string>();
  for (const link of catalog.performancePieces || []) {
    if (link.performanceId === perfId && !link.isArchived && activePieceMap.has(link.pieceId)) {
      linkedPieceIds.add(link.pieceId);
    }
  }

  const pieceIdsWithAudio = new Set<string>();
  for (const track of catalog.tracks || []) {
    if (!track.isArchived && linkedPieceIds.has(track.pieceId) && !isVideoTrack(track)) {
      pieceIdsWithAudio.add(track.pieceId);
    }
  }

  let scoreCount = 0;
  let audioCount = 0;
  for (const pieceId of linkedPieceIds) {
    const piece = activePieceMap.get(pieceId);
    if (!piece) continue;
    if (piece.scoreStorageKey || piece.scoreUrl) {
      scoreCount += 1;
    }
    if (pieceIdsWithAudio.has(pieceId)) {
      audioCount += 1;
    }
  }

  const linkedCardIds = new Set<string>();
  for (const card of programCards) {
    if (!card.isArchived && card.performanceId === perfId) {
      linkedCardIds.add(card.id);
    }
  }

  let linkedScheduleCount = 0;
  if (linkedCardIds.size > 0) {
    for (const schedule of schedules) {
      if (
        schedule.programId &&
        linkedCardIds.has(schedule.programId) &&
        !schedule.isArchived &&
        !schedule.isCancelled
      ) {
        linkedScheduleCount += 1;
      }
    }
  }

  return {
    pieceCount: linkedPieceIds.size,
    scoreCount,
    audioCount,
    linkedScheduleCount,
  };
}

/**
 * Filter admin practice pieces by quick filter chip.
 * - ALL: returns all pieces
 * - NO_SCORE: pieces without scoreStorageKey and without scoreUrl
 * - NO_AUDIO: pieces without any active non-video track (!isVideoTrack)
 * - UNASSIGNED: pieces present in unassignedPieceIds (preserving archived-performance invariant)
 */
export function filterAdminPiecesByQuickChip(
  pieces: readonly PracticePiece[],
  tracks: readonly PracticeTrack[],
  unassignedPieceIds: ReadonlySet<string>,
  chip: AdminPieceQuickChip
): PracticePiece[] {
  if (chip === 'ALL') {
    return [...pieces];
  }
  if (chip === 'NO_SCORE') {
    return pieces.filter((p) => !p.scoreStorageKey && !p.scoreUrl);
  }
  if (chip === 'UNASSIGNED') {
    return pieces.filter((p) => unassignedPieceIds.has(p.id));
  }
  // NO_AUDIO
  const pieceIdsWithAudio = new Set<string>();
  for (const track of tracks) {
    if (!track.isArchived && !isVideoTrack(track)) {
      pieceIdsWithAudio.add(track.pieceId);
    }
  }
  return pieces.filter((p) => !pieceIdsWithAudio.has(p.id));
}

/**
 * Immutable array reorder helper.
 * Returns a shallow copy in the original order if indices are equal or out of bounds.
 */
export function reorderArray<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number
): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}
