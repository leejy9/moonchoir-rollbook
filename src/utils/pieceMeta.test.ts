import { describe, expect, it } from 'vitest';
import type { PracticePiece, PracticeTrack } from '../types/rollbook';
import { computePieceMeta } from './pieceMeta';

const piece: PracticePiece = {
  id: 'piece_1',
  title: '바람이 불어오는 곳',
  composer: '김광석',
  arranger: '조우현',
  scoreUrl: 'https://example.test/score.pdf',
  isArchived: false,
  createdAt: '2026-12-01',
  updatedAt: '2026-12-01',
};

const track = (
  id: string,
  fields: Partial<PracticeTrack> = {}
): PracticeTrack => ({
  id,
  pieceId: piece.id,
  label: id,
  kind: '가이드',
  source: 'r2',
  orderIndex: 0,
  isArchived: false,
  createdAt: '2026-12-12',
  updatedAt: '2026-12-12',
  ...fields,
});

describe('computePieceMeta', () => {
  it('counts active audio and video separately and only marks recent audio as new', () => {
    expect(
      computePieceMeta(
        piece,
        [
          track('recent-audio'),
          track('old-audio', { createdAt: '2026-12-10' }),
          track('recent-video', {
            source: 'youtube',
            url: 'https://youtube.com/watch?v=sample123',
          }),
          track('archived-audio', { isArchived: true }),
        ],
        '2026-12-18'
      )
    ).toEqual({
      audioCount: 2,
      videoCount: 1,
      scoreKind: 'external',
      hasNewTrack: true,
      subLine: '작곡: 김광석 · 편곡: 조우현',
    });
  });

  it('classifies stored PDFs ahead of external links and preserves missing score state', () => {
    expect(computePieceMeta({ ...piece, scoreStorageKey: 'scores/piece.pdf' }, [], '2026-12-18').scoreKind)
      .toBe('pdf');
    expect(computePieceMeta({ ...piece, scoreUrl: undefined }, [], '2026-12-18').scoreKind)
      .toBe('none');
  });

  it('does not label a recently added video as a new audio track', () => {
    expect(
      computePieceMeta(
        piece,
        [
          track('recent-video', {
            source: 'youtube',
            url: 'https://youtube.com/watch?v=sample123',
          }),
        ],
        '2026-12-18'
      ).hasNewTrack
    ).toBe(false);
  });
});
