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
      <div className="score-view-options-group" role="group" aria-label="넘김 방식">
        <span className="score-view-options-label">넘김 방식</span>
        <div className="score-view-options-choices">
          <button className="score-view-options-choice" type="button" aria-pressed={options.navMode === 'scroll'} onClick={() => update({ navMode: 'scroll' })}>
            세로 스크롤
          </button>
          <button className="score-view-options-choice" type="button" aria-pressed={options.navMode === 'page'} onClick={() => update({ navMode: 'page' })}>
            페이지 넘김
          </button>
        </div>
      </div>
      <div className="score-view-options-group" role="group" aria-label="쪽 배치">
        <span className="score-view-options-label">쪽 배치</span>
        <div className="score-view-options-choices">
          <button className="score-view-options-choice" type="button" aria-pressed={options.spreadMode === 'single'} onClick={() => update({ spreadMode: 'single' })}>
            한 쪽 보기
          </button>
          <button className="score-view-options-choice" type="button" aria-pressed={options.spreadMode === 'double'} onClick={() => update({ spreadMode: 'double' })}>
            두 쪽 보기
          </button>
        </div>
      </div>
      <div className="score-view-options-group" role="group" aria-label="화면 맞춤">
        <span className="score-view-options-label">화면 맞춤</span>
        <div className="score-view-options-choices">
          <button className="score-view-options-choice" type="button" aria-pressed={options.fitMode === 'page-fit'} onClick={() => update({ fitMode: 'page-fit' })}>
            한 쪽 전체
          </button>
          <button className="score-view-options-choice" type="button" aria-pressed={options.fitMode === 'page-width'} onClick={() => update({ fitMode: 'page-width' })}>
            화면 폭
          </button>
        </div>
      </div>
      {isSuiteMode && (
        <div className="score-view-options-group score-view-options-sync">
          <span className="score-view-options-label">음원 따라가기</span>
          <button
            type="button"
            className="score-view-options-toggle"
            aria-pressed={options.syncWithAudio}
            onClick={() => update({ syncWithAudio: !options.syncWithAudio })}
          >
            {options.syncWithAudio ? '켜짐' : '꺼짐'}
          </button>
        </div>
      )}
    </div>
  );
};
