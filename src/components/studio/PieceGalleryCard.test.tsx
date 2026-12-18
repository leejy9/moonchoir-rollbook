import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PracticePiece, PracticeTrack } from '../../types/rollbook';
import { PieceGalleryCard } from './PieceGalleryCard';

const pdfPiece: PracticePiece = {
  id: 'piece_a',
  title: '바람이 불어오는 곳',
  composer: '김광석',
  arranger: '조우현',
  scoreStorageKey: 'scores/baram.pdf',
  isArchived: false,
  createdAt: '2026-12-01',
  updatedAt: '2026-12-01',
};

const externalPiece: PracticePiece = {
  id: 'piece_b',
  title: '외부 악보 곡',
  composer: '홍길동',
  scoreUrl: 'https://example.test/score.pdf',
  isArchived: false,
  createdAt: '2026-12-01',
  updatedAt: '2026-12-01',
};

const noScorePiece: PracticePiece = {
  id: 'piece_c',
  title: '악보 없는 곡',
  isArchived: false,
  createdAt: '2026-12-01',
  updatedAt: '2026-12-01',
};

const newAudioTrack: PracticeTrack = {
  id: 'audio_new',
  pieceId: 'piece_a',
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
  pieceId: 'piece_b',
  label: 'MR',
  kind: 'MR',
  source: 'r2',
  orderIndex: 0,
  isArchived: false,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
};

const videoOnlyTrack: PracticeTrack = {
  id: 'video_1',
  pieceId: 'piece_c',
  label: '참고 영상',
  kind: 'reference',
  source: 'youtube',
  url: 'https://youtube.com/watch?v=sample123',
  orderIndex: 0,
  isArchived: false,
  createdAt: '2026-12-16',
  updatedAt: '2026-12-16',
};

function extractToneClass(markup: string): string | null {
  const match = markup.match(/class="studio-gallery-card (is-tone-[0-2])"/);
  return match ? match[1] : null;
}

describe('PieceGalleryCard (Plan 31 gallery card redesign)', () => {
  it('assigns a deterministic 3-tone class per piece id covering all three tones', () => {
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
    const extMarkup = renderToStaticMarkup(
      <PieceGalleryCard
        piece={externalPiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    const noneMarkup = renderToStaticMarkup(
      <PieceGalleryCard
        piece={noScorePiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );

    const toneA = extractToneClass(first);
    const toneA2 = extractToneClass(second);
    const toneB = extractToneClass(extMarkup);
    const toneC = extractToneClass(noneMarkup);

    expect(toneA).not.toBeNull();
    expect(toneA).toBe(toneA2);
    expect(new Set([toneA, toneB, toneC])).toEqual(new Set(['is-tone-0', 'is-tone-1', 'is-tone-2']));

    expect(first).toContain('aria-label="바람이 불어오는 곳 상세 보기"');
    expect(first).toContain('class="studio-gallery-tile"');
    expect(first).toContain('aria-hidden="true"');
    expect(first).toContain('class="studio-gallery-title"');
    expect(first).toContain('작곡: 김광석 · 편곡: 조우현');
    expect(noneMarkup).not.toContain('studio-gallery-sub');
    expect(first).not.toContain('studio-gallery-fixed-height');
  });

  it('shows apricot dot with role="img" aria-label="새 음원" only when meta.hasNewTrack is true', () => {
    const withNew = renderToStaticMarkup(
      <PieceGalleryCard
        piece={pdfPiece}
        tracks={[newAudioTrack]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(withNew).toContain('class="studio-gallery-new-dot" role="img" aria-label="새 음원"');
    expect(withNew).toContain('aria-label="바람이 불어오는 곳 상세 보기"');
    expect(withNew).not.toContain('studio-gallery-new-badge');
    expect(withNew).not.toContain('>새 음원<');

    const withoutNew = renderToStaticMarkup(
      <PieceGalleryCard
        piece={pdfPiece}
        tracks={[oldAudioTrack]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(withoutNew).not.toContain('studio-gallery-new-dot');
    expect(withoutNew).not.toContain('새 음원');
  });

  it('shows 14px note icon and numeric count only when audioCount > 0', () => {
    const withAudio = renderToStaticMarkup(
      <PieceGalleryCard
        piece={noScorePiece}
        tracks={[oldAudioTrack, newAudioTrack]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(withAudio).toContain('class="studio-gallery-meta"');
    expect(withAudio).toContain('class="studio-gallery-audio-icon"');
    expect(withAudio).toContain('width="14" height="14"');
    expect(withAudio).toContain('<span>2</span>');
    expect(withAudio).not.toContain('음원 2');
    expect(withAudio).not.toContain('음원 없음');

    const withoutAudio = renderToStaticMarkup(
      <PieceGalleryCard
        piece={noScorePiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(withoutAudio).not.toContain('studio-gallery-meta');
    expect(withoutAudio).not.toContain('studio-gallery-audio-icon');
    expect(withoutAudio).not.toContain('음원 없음');

    const withVideoOnly = renderToStaticMarkup(
      <PieceGalleryCard
        piece={noScorePiece}
        tracks={[videoOnlyTrack]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    expect(withVideoOnly).not.toContain('studio-gallery-meta');
    expect(withVideoOnly).not.toContain('studio-gallery-audio-icon');
  });

  it('does not render scoreKind indicators for pdf, external, or missing scores', () => {
    const external = renderToStaticMarkup(
      <PieceGalleryCard
        piece={externalPiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    const pdf = renderToStaticMarkup(
      <PieceGalleryCard
        piece={pdfPiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );
    const none = renderToStaticMarkup(
      <PieceGalleryCard
        piece={noScorePiece}
        tracks={[]}
        todayStr="2026-12-18"
        onClick={() => undefined}
      />
    );

    for (const markup of [external, pdf, none]) {
      expect(markup).not.toContain('studio-gallery-external-icon');
      expect(markup).not.toContain('>악보</span>');
      expect(markup).not.toContain('>PDF</span>');
      expect(markup).not.toContain('>외부</span>');
      expect(markup).not.toContain('>없음</span>');
    }
  });
});
