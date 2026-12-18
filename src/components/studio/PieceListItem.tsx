import React from 'react';
import type { PracticePiece, PracticeTrack } from '../../types/rollbook';
import { computePieceMeta } from '../../utils/pieceMeta';

export interface PieceListItemProps {
  piece: PracticePiece;
  tracks: PracticeTrack[];
  orderNumber?: number;
  todayStr: string;
  onClick: () => void;
}

export const PieceListItem: React.FC<PieceListItemProps> = ({
  piece,
  tracks,
  orderNumber,
  todayStr,
  onClick,
}) => {
  const { audioCount, videoCount, scoreKind, hasNewTrack, subLine } = computePieceMeta(
    piece,
    tracks,
    todayStr
  );

  return (
    <div
      className="studio-piece-row"
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      aria-label={`${piece.title} 상세 보기`}
    >
      {orderNumber !== undefined && (
        <span className="studio-piece-order">{orderNumber}</span>
      )}

      <div className="studio-piece-info">
        <span className="studio-piece-title">{piece.title}</span>
        {subLine && <span className="studio-piece-sub">{subLine}</span>}

        <div className="studio-piece-badges">
          {hasNewTrack && (
            <span className="studio-badge badge-new">새 음원</span>
          )}
          {scoreKind !== 'none' && (
            <span className="studio-badge">악보</span>
          )}
          {audioCount > 0 && (
            <span className="studio-badge">음원 {audioCount}</span>
          )}
          {videoCount > 0 && (
            <span className="studio-badge">영상 {videoCount}</span>
          )}
        </div>
      </div>
    </div>
  );
};
