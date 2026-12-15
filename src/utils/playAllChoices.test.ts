import { describe, expect, it } from 'vitest';
import type { PracticeCatalog, PracticePiece, PracticeTrack } from '../types/rollbook';
import { buildPlayAllChoices, choicesToQueue, defaultSelection } from './playAllChoices';

const config = { mediaPublicBaseUrl: 'https://media.example.com' };

const piece = (id: string, title: string): PracticePiece =>
  ({ id, title, composer: '', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' }) as PracticePiece;

const r2Track = (id: string, pieceId: string, kind: string, label: string, orderIndex: number): PracticeTrack =>
  ({
    id, pieceId, kind, label, orderIndex, source: 'r2', storageKey: `${id}.mp3`, isArchived: false,
    createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }) as PracticeTrack;

const catalog = (tracks: PracticeTrack[]): PracticeCatalog =>
  ({
    pieces: [piece('p1', '징글벨'), piece('p2', 'Joyful'), piece('p3', 'Nyon')],
    tracks,
    performances: [],
    programPieces: [],
    performancePieces: [
      { performanceId: 'perf', pieceId: 'p1', orderIndex: 0, isArchived: false },
      { performanceId: 'perf', pieceId: 'p2', orderIndex: 1, isArchived: false },
      { performanceId: 'perf', pieceId: 'p3', orderIndex: 2, isArchived: false },
    ],
  }) as unknown as PracticeCatalog;

describe('buildPlayAllChoices / choicesToQueue (전체 재생 전 음원 선택)', () => {
  const tracks = [
    r2Track('t_guide', 'p2', '가이드', '소프라노 가이드', 0),
    r2Track('t_mr', 'p2', 'MR', 'Joyful MR', 1),
    { ...r2Track('t_yt', 'p3', '참고영상', '유튜브', 0), source: 'youtube', storageKey: '', url: 'https://youtu.be/x' } as PracticeTrack,
    r2Track('t_ref', 'p3', '참고영상', 'Nyon', 1),
  ];

  it('공연 목록 순서·번호를 그대로 쓰고, 음원 없는 곡도 목록에 넣는다', () => {
    const choices = buildPlayAllChoices('perf', catalog(tracks), config);
    expect(choices.map((c) => [c.orderNumber, c.pieceTitle, c.options.length])).toEqual([
      [1, '징글벨', 0],
      [2, 'Joyful', 2],
      [3, 'Nyon', 1],
    ]);
    expect(choices[0].defaultTrackId).toBeNull();
  });

  it('기본 음원은 MR 우선(순서 번호가 더 높아도), MR이 없으면 순서 번호가 가장 낮은 것', () => {
    const choices = buildPlayAllChoices('perf', catalog(tracks), config);
    expect(choices[1].defaultTrackId).toBe('t_mr');
    expect(choices[2].defaultTrackId).toBe('t_ref');
  });

  it('라벨에 MR이 들어간 음원도 MR로 본다', () => {
    const t = [r2Track('a', 'p1', '가이드', '소프라노', 0), r2Track('b', 'p1', '가이드', '-MR-가라오케-징글벨', 1)];
    expect(buildPlayAllChoices('perf', catalog(t), config)[0].defaultTrackId).toBe('b');
    const notMr = [r2Track('a', 'p1', '가이드', 'Armor 연습', 0), r2Track('b', 'p1', '가이드', '알토', 1)];
    expect(buildPlayAllChoices('perf', catalog(notMr), config)[0].defaultTrackId).toBe('a');
  });

  it('선택한 곡만 공연 목록 순서대로, 고른 음원으로 재생 목록을 만든다', () => {
    const choices = buildPlayAllChoices('perf', catalog(tracks), config);
    const selection = { ...defaultSelection(choices), p2: 't_guide' };
    const queue = choicesToQueue(choices, selection);
    expect(queue.map((q) => [q.pieceTitle, q.track.id])).toEqual([
      ['Joyful', 't_guide'],
      ['Nyon', 't_ref'],
    ]);
    expect(queue[0].playbackUrl).toContain('https://');
    expect(choicesToQueue(choices, {})).toEqual([]);
  });

  it('선택에 없는 음원 id나 재생할 수 없는 음원은 무시한다', () => {
    const choices = buildPlayAllChoices('perf', catalog(tracks), config);
    expect(choicesToQueue(choices, { p2: 'nope', p1: 'whatever' })).toEqual([]);
  });
});
