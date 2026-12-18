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
  return hash % 4;
}

export const PieceGalleryCard: React.FC<PieceGalleryCardProps> = ({
  piece,
  tracks,
  todayStr,
  onClick,
}) => {
  const meta = computePieceMeta(piece, tracks, todayStr);
  const toneIndex = pickCoverToneIndex(piece.id);
  const hasBottomIcons = meta.audioCount > 0 || meta.scoreKind === 'external';

  return (
    <button
      type="button"
      className={`studio-gallery-card is-tone-${toneIndex}`}
      onClick={onClick}
      aria-label={`${piece.title} 상세 보기`}
    >
      <span className="studio-gallery-top">
        {meta.hasNewTrack && (
          <span className="studio-gallery-new-badge">새 음원</span>
        )}
        <span className="studio-gallery-title">{piece.title}</span>
      </span>

      <span className="studio-gallery-bottom">
        {meta.subLine && <span className="studio-gallery-sub">{meta.subLine}</span>}
        {hasBottomIcons && (
          <span className="studio-gallery-icons">
            {meta.audioCount > 0 && (
              <svg
                className="studio-gallery-audio-icon"
                width="16"
                height="16"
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
            )}
            {meta.scoreKind === 'external' && (
              <svg
                className="studio-gallery-external-icon"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
            )}
          </span>
        )}
      </span>
    </button>
  );
};
