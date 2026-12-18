import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PracticePiece } from '../../types/rollbook';
import { PieceGalleryCard } from './PieceGalleryCard';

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

describe('PieceGalleryCard', () => {
  it('renders score status, composer and arranger, audio counts, and video counts', () => {
    const markup = renderToStaticMarkup(
      <PieceGalleryCard
        piece={piece}
        tracks={[
          {
            id: 'audio',
            pieceId: piece.id,
            label: 'MR',
            kind: 'MR',
            source: 'r2',
            orderIndex: 0,
            isArchived: false,
            createdAt: '2026-12-16',
            updatedAt: '2026-12-16',
          },
          {
            id: 'video',
            pieceId: piece.id,
            label: '참고영상',
            kind: '참고영상',
            source: 'youtube',
            url: 'https://youtube.com/watch?v=sample123',
            orderIndex: 1,
            isArchived: false,
            createdAt: '2026-12-16',
            updatedAt: '2026-12-16',
          },
        ]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );

    expect(markup).toContain('aria-label="바람이 불어오는 곳 상세 보기"');
    expect(markup).toContain('>외부</span>');
    expect(markup).toContain('>새 음원</span>');
    expect(markup).toContain('작곡: 김광석 · 편곡: 조우현');
    expect(markup).toContain('음원 1');
    expect(markup).toContain('영상 1');
  });
});
