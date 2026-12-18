import React from 'react';
import type { PracticePiece, PracticeTrack } from '../../types/rollbook';
import { computePieceMeta } from '../../utils/pieceMeta';

export interface PieceGalleryCardProps {
  piece: PracticePiece;
  tracks: PracticeTrack[];
  todayStr: string;
  onClick: () => void;
}

export const PieceGalleryCard: React.FC<PieceGalleryCardProps> = ({
  piece,
  tracks,
  todayStr,
  onClick,
}) => {
  const meta = computePieceMeta(piece, tracks, todayStr);
  const scoreLabel =
    meta.scoreKind === 'pdf' ? '악보' : meta.scoreKind === 'external' ? '외부' : '없음';
  const trackLabel = meta.audioCount > 0 ? `음원 ${meta.audioCount}` : '음원 없음';

  return (
    <button
      type="button"
      className="studio-gallery-card"
      onClick={onClick}
      aria-label={`${piece.title} 상세 보기`}
    >
      <span className="studio-gallery-cover-top">
        <span className={`studio-gallery-score-badge is-${meta.scoreKind}`}>{scoreLabel}</span>
        {meta.hasNewTrack && <span className="studio-gallery-new-badge">새 음원</span>}
      </span>
      <svg
        className="studio-gallery-staff"
        viewBox="0 0 160 60"
        fill="none"
        aria-hidden="true"
      >
        <path d="M1 8H159M1 18H159M1 28H159M1 38H159M1 48H159" />
        <path d="M30 2V55M85 2V55M137 2V55" />
      </svg>
      <span className="studio-gallery-main">
        <span className="studio-gallery-title">{piece.title}</span>
        {meta.subLine && <span className="studio-gallery-sub">{meta.subLine}</span>}
      </span>
      <span className="studio-gallery-footer">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        </svg>
        <span>{trackLabel}</span>
        {meta.videoCount > 0 && <span>· 영상 {meta.videoCount}</span>}
      </span>
    </button>
  );
};
