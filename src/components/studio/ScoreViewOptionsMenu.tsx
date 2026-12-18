import { useEffect, useRef } from 'react';
import type { ScoreViewOptions } from '../../utils/scoreViewOptions';

export interface ScoreViewOptionsMenuProps {
  options: ScoreViewOptions;
  isSuiteMode: boolean;
  onChange: (options: ScoreViewOptions) => void;
  onClose: () => void;
}

export const ScoreViewOptionsMenu: React.FC<ScoreViewOptionsMenuProps> = ({
  options,
  isSuiteMode,
  onChange,
  onClose,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [onClose]);

  const update = (patch: Partial<ScoreViewOptions>) => onChange({ ...options, ...patch });

  return (
    <div
      ref={menuRef}
      className="score-view-options-menu"
      role="dialog"
      aria-label="악보 보기 설정"
    >
      <div className="score-view-options-group" role="group" aria-label="넘김">
        <span className="score-view-options-label">넘김</span>
        <div className="score-view-options-choices">
          <button
            className="score-view-options-choice"
            type="button"
            aria-label="세로 스크롤"
            title="세로 스크롤"
            aria-pressed={options.navMode === 'scroll'}
            onClick={() => update({ navMode: 'scroll' })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4" />
            </svg>
          </button>
          <button
            className="score-view-options-choice"
            type="button"
            aria-label="페이지 넘김"
            title="페이지 넘김"
            aria-pressed={options.navMode === 'page'}
            onClick={() => update({ navMode: 'page' })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 3h10l4 4v14H5zM15 3v5h5M8 13h8M13 10l3 3-3 3" />
            </svg>
          </button>
        </div>
      </div>
      <div className="score-view-options-group" role="group" aria-label="쪽">
        <span className="score-view-options-label">쪽</span>
        <div className="score-view-options-choices">
          <button
            className="score-view-options-choice"
            type="button"
            aria-label="한 쪽 보기"
            title="한 쪽 보기"
            aria-pressed={options.spreadMode === 'single'}
            onClick={() => update({ spreadMode: 'single' })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="6" y="3" width="12" height="18" rx="1" />
              <path d="M9 8h6M9 12h6M9 16h4" />
            </svg>
          </button>
          <button
            className="score-view-options-choice"
            type="button"
            aria-label="두 쪽 보기"
            title="두 쪽 보기"
            aria-pressed={options.spreadMode === 'double'}
            onClick={() => update({ spreadMode: 'double' })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 4h8v16H3zM13 4h8v16h-8zM6 8h2M16 8h2" />
            </svg>
          </button>
        </div>
      </div>
      <div className="score-view-options-group" role="group" aria-label="맞춤">
        <span className="score-view-options-label">맞춤</span>
        <div className="score-view-options-choices">
          <button
            className="score-view-options-choice"
            type="button"
            aria-label="한 쪽 전체"
            title="한 쪽 전체"
            aria-pressed={options.fitMode === 'page-fit'}
            onClick={() => update({ fitMode: 'page-fit' })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9l-3-3M15 9l3-3M15 15l3 3M9 15l-3 3" />
            </svg>
          </button>
          <button
            className="score-view-options-choice"
            type="button"
            aria-label="화면 폭"
            title="화면 폭"
            aria-pressed={options.fitMode === 'page-width'}
            onClick={() => update({ fitMode: 'page-width' })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 5h18M3 19h18M7 12H3m0 0 3-3m-3 3 3 3m11-3h4m0 0-3-3m3 3-3 3" />
            </svg>
          </button>
        </div>
      </div>
      {isSuiteMode && (
        <div className="score-view-options-group score-view-options-sync" role="group">
          <span className="score-view-options-label">음원 따라가기</span>
          <button
            type="button"
            className="score-view-options-toggle"
            role="switch"
            aria-label="음원 따라가기"
            title="음원 따라가기"
            aria-checked={options.syncWithAudio}
            onClick={() => update({ syncWithAudio: !options.syncWithAudio })}
          />
        </div>
      )}
    </div>
  );
};
