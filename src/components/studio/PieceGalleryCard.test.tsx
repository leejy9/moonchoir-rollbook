import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PracticePiece, PracticeTrack } from '../../types/rollbook';
import { PieceGalleryCard } from './PieceGalleryCard';

const pdfPiece: PracticePiece = {
  id: 'piece_pdf_1',
  title: '바람이 불어오는 곳',
  composer: '김광석',
  arranger: '조우현',
  scoreStorageKey: 'scores/baram.pdf',
  isArchived: false,
  createdAt: '2026-12-01',
  updatedAt: '2026-12-01',
};

const externalPiece: PracticePiece = {
  id: 'piece_ext_1',
  title: '외부 악보 곡',
  composer: '홍길동',
  scoreUrl: 'https://example.test/score.pdf',
  isArchived: false,
  createdAt: '2026-12-01',
  updatedAt: '2026-12-01',
};

const noScorePiece: PracticePiece = {
  id: 'piece_none_1',
  title: '악보 없는 곡',
  isArchived: false,
  createdAt: '2026-12-01',
  updatedAt: '2026-12-01',
};

const newAudioTrack: PracticeTrack = {
  id: 'audio_new',
  pieceId: 'piece_pdf_1',
  label: 'MR',
  kind: 'MR',
  source: 'r2',
  orderIndex: 0,
  isArchived: false,
  createdAt: '2026-12-16',
  updatedAt: '2026-12-16',
};

const oldAudioTrack: PracticeTrack = {
  id: 'audio_old',
  pieceId: 'piece_ext_1',
  label: 'MR',
  kind: 'MR',
  source: 'r2',
  orderIndex: 0,
  isArchived: false,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
};

function extractToneClass(markup: string): string | null {
  const match = markup.match(/class="studio-gallery-card (is-tone-[0-3])"/);
  return match ? match[1] : null;
}

describe('PieceGalleryCard (Plan 30 D-1 text cover)', () => {
  it('assigns a deterministic brand tone class per piece id and renders 3-line title class without staff or cover image', () => {
    const first = renderToStaticMarkup(
      <PieceGalleryCard
        piece={pdfPiece}
        tracks={[oldAudioTrack]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    const second = renderToStaticMarkup(
      <PieceGalleryCard
        piece={pdfPiece}
        tracks={[oldAudioTrack]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );

    const tone1 = extractToneClass(first);
    const tone2 = extractToneClass(second);
    expect(tone1).not.toBeNull();
    expect(tone1).toBe(tone2);

    expect(first).toContain('aria-label="바람이 불어오는 곳 상세 보기"');
    expect(first).toContain('class="studio-gallery-title"');
    expect(first).toContain('작곡: 김광석 · 편곡: 조우현');
    expect(first).not.toContain('studio-gallery-staff');
    expect(first).not.toContain('studio-gallery-cover-img');
    expect(first).not.toContain('studio-gallery-fixed-height');
  });

  it('shows "새 음원" badge only when meta.hasNewTrack is true and removes score text badges', () => {
    const withNew = renderToStaticMarkup(
      <PieceGalleryCard
        piece={pdfPiece}
        tracks={[newAudioTrack]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(withNew).toContain('studio-gallery-new-badge');
    expect(withNew).toContain('>새 음원</span>');
    expect(withNew).not.toContain('>악보</span>');
    expect(withNew).not.toContain('>외부</span>');
    expect(withNew).not.toContain('>없음</span>');

    const withoutNew = renderToStaticMarkup(
      <PieceGalleryCard
        piece={pdfPiece}
        tracks={[oldAudioTrack]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(withoutNew).not.toContain('studio-gallery-new-badge');
    expect(withoutNew).not.toContain('새 음원');
  });

  it('shows 16px audio icon only when audio tracks exist, with no count text', () => {
    const withAudio = renderToStaticMarkup(
      <PieceGalleryCard
        piece={noScorePiece}
        tracks={[oldAudioTrack]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(withAudio).toContain('class="studio-gallery-audio-icon"');
    expect(withAudio).toContain('width="16" height="16"');
    expect(withAudio).not.toContain('음원 1');
    expect(withAudio).not.toContain('음원 없음');

    const withoutAudio = renderToStaticMarkup(
      <PieceGalleryCard
        piece={noScorePiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(withoutAudio).not.toContain('studio-gallery-audio-icon');
  });

  it('shows 16px external link icon only when scoreKind is external', () => {
    const external = renderToStaticMarkup(
      <PieceGalleryCard
        piece={externalPiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(external).toContain('class="studio-gallery-external-icon"');
    expect(external).toContain('width="16" height="16"');

    const pdf = renderToStaticMarkup(
      <PieceGalleryCard
        piece={pdfPiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(pdf).not.toContain('studio-gallery-external-icon');

    const none = renderToStaticMarkup(
      <PieceGalleryCard
        piece={noScorePiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(none).not.toContain('studio-gallery-external-icon');
  });
});
