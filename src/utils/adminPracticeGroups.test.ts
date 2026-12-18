import { describe, it, expect } from 'vitest';
import {
  computeCalendarDDay,
  partitionAdminPerformances,
  summarizePerformanceReadiness,
  filterAdminPiecesByQuickChip,
  reorderArray,
} from './adminPracticeGroups';
import type {
  Performance,
  PracticeCatalog,
  PracticePiece,
  PracticeTrack,
  ProgramCard,
  Schedule,
} from '../types/rollbook';

function makePerf(overrides: Partial<Performance> & { id: string; title: string }): Performance {
  return {
    performanceDate: '',
    venue: '',
    isArchived: false,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    ...overrides,
  };
}

function makePiece(overrides: Partial<PracticePiece> & { id: string; title: string }): PracticePiece {
  return {
    isArchived: false,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    ...overrides,
  };
}

function makeTrack(overrides: Partial<PracticeTrack> & { id: string; pieceId: string }): PracticeTrack {
  return {
    label: '가이드',
    kind: '가이드',
    source: 'r2',
    orderIndex: 0,
    isArchived: false,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    ...overrides,
  };
}

function makeCard(overrides: Partial<ProgramCard> & { id: string; title: string }): ProgramCard {
  return {
    category: '연주',
    isArchived: false,
    createdAt: '2026-01-01',
    ...overrides,
  };
}

function makeSchedule(overrides: Partial<Schedule> & { id: string; title: string }): Schedule {
  return {
    date: '2026-12-20',
    startTime: '19:30',
    endTime: '21:30',
    locationName: '연습실',
    category: '정기연습',
    isArchived: false,
    isCancelled: false,
    ...overrides,
  };
}

describe('adminPracticeGroups (Plan 29 C-3)', () => {
  describe('computeCalendarDDay', () => {
    it('computes pure calendar day difference using Date.UTC (today=0, future=+N, past=-N)', () => {
      expect(computeCalendarDDay('2026-12-18', '2026-12-18')).toBe(0);
      expect(computeCalendarDDay('2026-12-25', '2026-12-18')).toBe(7);
      expect(computeCalendarDDay('2026-11-01', '2026-12-18')).toBe(-47);
      expect(computeCalendarDDay('2027-01-01', '2026-12-31')).toBe(1);
    });
  });

  describe('partitionAdminPerformances (R3 boundary example)', () => {
    it('partitions today, future, dateless folder, past, and archived performances accurately', () => {
      const todayStr = '2026-12-18';
      const perfs: Performance[] = [
        makePerf({ id: 'p_today', title: '오늘 공연', performanceDate: '2026-12-18' }),
        makePerf({ id: 'p_future', title: '크리스마스 공연', performanceDate: '2026-12-25' }),
        makePerf({ id: 'p_folder_b', title: '찬송가 폴더', performanceDate: '' }),
        makePerf({ id: 'p_folder_a', title: '가곡 폴더', performanceDate: '' }),
        makePerf({ id: 'p_past_old', title: '가을 공연', performanceDate: '2026-11-01' }),
        makePerf({ id: 'p_past_recent', title: '초겨울 공연', performanceDate: '2026-12-01' }),
        makePerf({ id: 'p_archived', title: '보관 공연', performanceDate: '2026-12-30', isArchived: true }),
      ];

      const result = partitionAdminPerformances(perfs, todayStr);

      expect(result.upcoming.map((p) => p.id)).toEqual(['p_today', 'p_future']);
      expect(computeCalendarDDay(result.upcoming[0].performanceDate, todayStr)).toBe(0);
      expect(computeCalendarDDay(result.upcoming[1].performanceDate, todayStr)).toBe(7);

      // folders sorted by title ascending (Korean locale)
      expect(result.folders.map((p) => p.id)).toEqual(['p_folder_a', 'p_folder_b']);

      // past sorted by most recent date first
      expect(result.past.map((p) => p.id)).toEqual(['p_past_recent', 'p_past_old']);

      expect(result.archived.map((p) => p.id)).toEqual(['p_archived']);
    });
  });

  describe('summarizePerformanceReadiness (R3)', () => {
    it('counts active pieces, scores, real audio tracks (excluding youtube/video), and valid linked schedules', () => {
      const catalog: PracticeCatalog = {
        pieces: [
          makePiece({ id: 'p1', title: '악보+오디오', scoreStorageKey: 'scores/p1.pdf' }),
          makePiece({ id: 'p2', title: '악보URL+유튜브만', scoreUrl: 'https://example.com/p2.pdf' }),
          makePiece({ id: 'p3', title: '자료없음' }),
          makePiece({ id: 'p4', title: '보관된곡', scoreUrl: 'https://example.com/p4.pdf', isArchived: true }),
        ],
        tracks: [
          makeTrack({ id: 't1', pieceId: 'p1', source: 'r2', kind: '가이드' }),
          makeTrack({ id: 't2', pieceId: 'p2', source: 'youtube', kind: '참고영상', url: 'https://youtu.be/dQw4w9WgXcQ' }),
          makeTrack({ id: 't3', pieceId: 'p3', source: 'r2', kind: 'MR', isArchived: true }),
        ],
        programPieces: [],
        performances: [makePerf({ id: 'perf1', title: '정기연주회', performanceDate: '2026-12-25' })],
        performancePieces: [
          { performanceId: 'perf1', pieceId: 'p1', orderIndex: 0, isArchived: false },
          { performanceId: 'perf1', pieceId: 'p2', orderIndex: 1, isArchived: false },
          { performanceId: 'perf1', pieceId: 'p3', orderIndex: 2, isArchived: false },
          { performanceId: 'perf1', pieceId: 'p4', orderIndex: 3, isArchived: false },
        ],
      };

      const programCards: ProgramCard[] = [
        makeCard({ id: 'card_active', title: '활성 카드', performanceId: 'perf1', isArchived: false }),
        makeCard({ id: 'card_archived', title: '보관 카드', performanceId: 'perf1', isArchived: true }),
        makeCard({ id: 'card_other', title: '다른 공연 카드', performanceId: 'perf2', isArchived: false }),
      ];

      const schedules: Schedule[] = [
        makeSchedule({ id: 's1', title: '유효 일정 1', programId: 'card_active' }),
        makeSchedule({ id: 's2', title: '유효 일정 2', programId: 'card_active' }),
        makeSchedule({ id: 's3', title: '취소 일정', programId: 'card_active', isCancelled: true }),
        makeSchedule({ id: 's4', title: '보관 일정', programId: 'card_active', isArchived: true }),
        makeSchedule({ id: 's5', title: '보관 카드의 일정', programId: 'card_archived' }),
        makeSchedule({ id: 's6', title: '다른 카드의 일정', programId: 'card_other' }),
      ];

      const summary = summarizePerformanceReadiness('perf1', catalog, programCards, schedules);

      expect(summary).toEqual({
        pieceCount: 3, // p1, p2, p3 (p4 is archived)
        scoreCount: 2, // p1 (scoreStorageKey), p2 (scoreUrl)
        audioCount: 1, // only p1 (p2 has only youtube video, p3 track is archived)
        linkedScheduleCount: 2, // s1, s2
      });
    });
  });

  describe('filterAdminPiecesByQuickChip (R3 boundary examples)', () => {
    it('filters ALL, NO_SCORE, NO_AUDIO (video-only counts as NO_AUDIO), and UNASSIGNED (archived perf link is NOT unassigned)', () => {
      const pieces: PracticePiece[] = [
        makePiece({ id: 'p_full', title: '완비곡', scoreStorageKey: 'k1' }),
        makePiece({ id: 'p_video_only', title: '영상만 있는 곡', scoreUrl: 'https://example.com/s.pdf' }),
        makePiece({ id: 'p_no_score', title: '악보 없는 곡' }),
        makePiece({ id: 'p_archived_perf_only', title: '보관 공연 연결 곡' }),
        makePiece({ id: 'p_unassigned', title: '미배정 곡' }),
      ];

      const tracks: PracticeTrack[] = [
        makeTrack({ id: 't1', pieceId: 'p_full', source: 'r2', kind: '가이드' }),
        makeTrack({
          id: 't2',
          pieceId: 'p_video_only',
          source: 'youtube',
          kind: '참고영상',
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        }),
        makeTrack({ id: 't3', pieceId: 'p_no_score', source: 'r2', kind: 'MR' }),
      ];

      // p_archived_perf_only is NOT in unassignedPieceIds per existing invariant
      const unassignedPieceIds = new Set<string>(['p_unassigned']);

      expect(filterAdminPiecesByQuickChip(pieces, tracks, unassignedPieceIds, 'ALL').map((p) => p.id)).toEqual([
        'p_full',
        'p_video_only',
        'p_no_score',
        'p_archived_perf_only',
        'p_unassigned',
      ]);

      expect(filterAdminPiecesByQuickChip(pieces, tracks, unassignedPieceIds, 'NO_SCORE').map((p) => p.id)).toEqual([
        'p_no_score',
        'p_archived_perf_only',
        'p_unassigned',
      ]);

      expect(filterAdminPiecesByQuickChip(pieces, tracks, unassignedPieceIds, 'NO_AUDIO').map((p) => p.id)).toEqual([
        'p_video_only',
        'p_no_score',
        'p_archived_perf_only',
        'p_unassigned',
      ].filter((id) => id !== 'p_no_score'));

      expect(filterAdminPiecesByQuickChip(pieces, tracks, unassignedPieceIds, 'UNASSIGNED').map((p) => p.id)).toEqual([
        'p_unassigned',
      ]);
    });
  });

  describe('reorderArray (R4 boundary examples)', () => {
    it('moves element from fromIndex to toIndex without mutating original array', () => {
      const original = ['a', 'b', 'c', 'd'];
      const moved = reorderArray(original, 0, 2);
      expect(moved).toEqual(['b', 'c', 'a', 'd']);
      expect(original).toEqual(['a', 'b', 'c', 'd']);

      expect(reorderArray(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    });

    it('returns same order without throwing when fromIndex === toIndex or out of bounds', () => {
      expect(reorderArray(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
      expect(reorderArray(['a', 'b'], -1, 1)).toEqual(['a', 'b']);
      expect(reorderArray(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
      expect(reorderArray([], 0, 0)).toEqual([]);
    });
  });
});
