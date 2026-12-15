import React, { useMemo, useState } from 'react';
import { useBlockingOverlay } from '../../hooks/useBlockingOverlay';
import type { PlayableTrackItem } from '../../utils/audioQueue';
import { choicesToQueue, defaultSelection, type PlayAllChoice } from '../../utils/playAllChoices';
import '../../styles/v3/playAllSheet.css';

export interface PlayAllPickerSheetProps {
  performanceTitle: string;
  choices: PlayAllChoice[];
  onClose: () => void;
  onStart: (queue: PlayableTrackItem[]) => void;
}

/**
 * "전체 재생"을 누르면 먼저 뜨는 선택 화면: 어떤 곡을 어떤 음원으로 재생할지 고른 뒤 시작한다.
 * 음원이 없는 곡은 선택할 수 없게 표시하고, 음원이 여러 개인 곡은 음원을 고를 수 있다.
 */
export const PlayAllPickerSheet: React.FC<PlayAllPickerSheetProps> = ({
  performanceTitle,
  choices,
  onClose,
  onStart,
}) => {
  useBlockingOverlay(true);
  const [selection, setSelection] = useState<Record<string, string>>(() => defaultSelection(choices));

  const playableChoices = useMemo(() => choices.filter((c) => c.options.length > 0), [choices]);
  const selectedCount = Object.keys(selection).length;
  const allSelected = playableChoices.length > 0 && selectedCount === playableChoices.length;

  const togglePiece = (choice: PlayAllChoice) => {
    setSelection((prev) => {
      const next = { ...prev };
      if (next[choice.pieceId]) {
        delete next[choice.pieceId];
      } else if (choice.defaultTrackId) {
        next[choice.pieceId] = choice.defaultTrackId;
      }
      return next;
    });
  };

  const pickTrack = (pieceId: string, trackId: string) => {
    setSelection((prev) => ({ ...prev, [pieceId]: trackId }));
  };

  const toggleAll = () => {
    setSelection(allSelected ? {} : defaultSelection(choices));
  };

  return (
    <div
      className="playall-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="playall-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="playall-sheet">
        <header className="playall-header">
          <div className="playall-header-text">
            <h2 id="playall-title" className="playall-title-main">재생할 곡 고르기</h2>
            <p className="playall-sub">{performanceTitle}</p>
          </div>
          <button type="button" className="playall-close" onClick={onClose} aria-label="닫기">
            ×
          </button>
        </header>

        <div className="playall-toolbar">
          <span className="playall-count">{selectedCount}곡 선택</span>
          <button type="button" className="playall-toggle-all" onClick={toggleAll}>
            {allSelected ? '전체 해제' : '전체 선택'}
          </button>
        </div>

        <ul className="playall-list">
          {choices.map((choice) => {
            const hasAudio = choice.options.length > 0;
            const checked = Boolean(selection[choice.pieceId]);
            const checkboxId = `playall-check-${choice.pieceId}`;
            return (
              <li key={choice.pieceId} className={`playall-item${hasAudio ? '' : ' is-disabled'}`}>
                <label className="playall-row" htmlFor={checkboxId}>
                  <input
                    id={checkboxId}
                    type="checkbox"
                    checked={checked}
                    disabled={!hasAudio}
                    onChange={() => togglePiece(choice)}
                  />
                  <span className="playall-num">{choice.orderNumber}</span>
                  <span className="playall-piece-title">{choice.pieceTitle}</span>
                  {!hasAudio && <span className="playall-badge">음원 없음</span>}
                </label>

                {checked && choice.options.length === 1 && (
                  <div className="playall-track-note">
                    {choice.options[0].track.kind} · {choice.options[0].track.label}
                  </div>
                )}

                {checked && choice.options.length > 1 && (
                  <div
                    className="playall-tracks"
                    role="radiogroup"
                    aria-label={`${choice.pieceTitle} 음원 선택`}
                  >
                    {choice.options.map((opt) => {
                      const selected = selection[choice.pieceId] === opt.track.id;
                      return (
                        <button
                          key={opt.track.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className={`playall-track${selected ? ' is-selected' : ''}`}
                          onClick={() => pickTrack(choice.pieceId, opt.track.id)}
                        >
                          <span className="playall-track-kind">{opt.track.kind}</span>
                          <span className="playall-track-label">{opt.track.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <footer className="playall-footer">
          <button
            type="button"
            className="playall-start"
            disabled={selectedCount === 0}
            onClick={() => onStart(choicesToQueue(choices, selection))}
          >
            {selectedCount === 0 ? '곡을 선택해 주세요' : `${selectedCount}곡 재생`}
          </button>
        </footer>
      </div>
    </div>
  );
};
