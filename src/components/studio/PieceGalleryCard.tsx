import React from 'react';
import type { PracticePiece, PracticeTrack } from '../../types/rollbook';
import { computePieceMeta } from '../../utils/pieceMeta';

export interface PieceGalleryCardProps {
  piece: PracticePiece;
  tracks: PracticeTrack[];
  todayStr: string;
  onClick: () => void;
}

function pickCoverToneIndex(pieceId: string): number {
  let hash = 0;
  for (let i = 0; i < pieceId.length; i += 1) {
    hash = (hash * 31 + pieceId.charCodeAt(i)) >>> 0;
  }
  return hash % 3;
}

export const PieceGalleryCard: React.FC<PieceGalleryCardProps> = ({
  piece,
  tracks,
  todayStr,
  onClick,
}) => {
  const meta = computePieceMeta(piece, tracks, todayStr);
  const toneIndex = pickCoverToneIndex(piece.id);

  return (
    <button
      type="button"
      className={`studio-gallery-card is-tone-${toneIndex}`}
      onClick={onClick}
      aria-label={`${piece.title} 상세 보기`}
    >
      <span className="studio-gallery-tile">
        <svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true">
          <g transform="rotate(-6 22 22)">
            <rect
              className="studio-gallery-sheet"
              x="10.5"
              y="7.5"
              width="23"
              height="29"
              rx="3.5"
            />
            <path
              d="M14.5 15.5h15M14.5 19h15M14.5 22.5h15M14.5 26h15"
              stroke="currentColor"
              strokeOpacity="0.38"
              strokeWidth="1"
              strokeLinecap="round"
            />
            <ellipse
              cx="18.6"
              cy="28.4"
              rx="2.5"
              ry="1.9"
              transform="rotate(-18 18.6 28.4)"
              fill="currentColor"
            />
            <ellipse
              cx="26.4"
              cy="26.6"
              rx="2.5"
              ry="1.9"
              transform="rotate(-18 26.4 26.6)"
              fill="currentColor"
            />
            <path
              d="M20.8 27.6V15.6M28.6 25.8V13.8"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
            <path
              d="M20.8 15.2l7.8-1.8"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </g>
        </svg>
      </span>

      {meta.hasNewTrack && (
        <span className="studio-gallery-new-dot" role="img" aria-label="새 음원" />
      )}

      <span className="studio-gallery-title">{piece.title}</span>

      {meta.subLine && <span className="studio-gallery-sub">{meta.subLine}</span>}

      {meta.audioCount > 0 && (
        <span className="studio-gallery-meta">
          <svg
            className="studio-gallery-audio-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 18V5l12-2v13" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="18" cy="16" r="3" />
          </svg>
          <span>{meta.audioCount}</span>
        </span>
      )}
    </button>
  );
};
