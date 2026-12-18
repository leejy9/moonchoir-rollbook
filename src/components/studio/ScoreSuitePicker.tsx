import React from 'react';
import type { ScoreSuite } from '../../utils/scoreSuite';

export interface ScoreSuitePickerProps {
  suite: ScoreSuite;
  currentPieceId: string;
  playingPieceId?: string;
  onSelectPiece: (pieceId: string) => void;
  onClose: () => void;
}

/**
 * 공연(모음곡) 악보 연속 보기 중 다른 곡으로 즉시 점프하는 바텀 시트.
 */
export const ScoreSuitePicker: React.FC<ScoreSuitePickerProps> = ({
  suite,
  currentPieceId,
  playingPieceId,
  onSelectPiece,
  onClose,
}) => {
  return (
    <div
      className="score-suite-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${suite.performanceTitle} 곡 선택`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="score-suite-sheet">
        <div className="score-suite-sheet-header">
          <div className="score-suite-sheet-heading">
            <span className="score-suite-sheet-kicker">모음곡 악보</span>
            <h3 className="score-suite-sheet-title">{suite.performanceTitle}</h3>
          </div>
          <button
            type="button"
            className="score-suite-close-btn"
            onClick={onClose}
            aria-label="곡 목록 닫기"
          >
            ×
          </button>
        </div>

        <ul className="score-suite-list">
          {suite.items.map((item) => {
            const isActive = item.piece.id === currentPieceId;
            const isPlaying = item.piece.id === playingPieceId;
            return (
              <li key={item.piece.id}>
                <button
                  type="button"
                  className={`score-suite-item ${isActive ? 'active' : ''}`}
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => {
                    onSelectPiece(item.piece.id);
                    onClose();
                  }}
                >
                  <span className="score-suite-order">{item.orderNumber}</span>
                  <span className="score-suite-item-title">{item.piece.title}</span>
                  <span
                    className={`score-suite-badge ${
                      item.hasPdf ? 'pdf' : item.hasExternalScore ? 'external' : 'none'
                    }`}
                  >
                    {item.hasPdf ? '악보' : item.hasExternalScore ? '외부' : '없음'}
                  </span>
                  {isPlaying && (
                    <span className="score-suite-playing-badge" aria-label="재생 중">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M9 18V5l12-2v13" />
                        <circle cx="6" cy="18" r="3" />
                        <circle cx="18" cy="16" r="3" />
                      </svg>
                      재생 중
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
};
