import React, { useEffect, useId, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../hooks/useSheetTransition';
import { useBlockingOverlay } from '../../hooks/useBlockingOverlay';
import '../../styles/v3/stepScreen.css';

export interface StepScreenProps {
  /** 현재 단계 번호(1부터). 값이 커지면 오른쪽에서, 작아지면 왼쪽에서 들어온다. */
  step: number;
  /** 전체 단계 수 (진행 표시 "step / total"). */
  total: number;
  title: string;
  subtitle?: string;
  /** 없으면 뒤로 버튼을 그리지 않는다(첫 화면에서 나갈 곳이 없을 때). */
  onBack?: () => void;
  backDisabled?: boolean;
  /** false면 "n / total" 표시를 숨긴다(완료·접수 안내 화면). */
  showProgress?: boolean;
  /** 화면 아래에 붙는 주 버튼 영역. */
  footer?: React.ReactNode;
  children: React.ReactNode;
}

type Direction = '' | 'forward' | 'backward';

const FOCUSABLE = 'input:not([disabled]):not([type="checkbox"]), select:not([disabled]), textarea:not([disabled])';

/**
 * Plan 26d R1: 한 단계 = 한 화면(전체 화면) + 방향 있는 옆으로 밀기 전환.
 * 팝업(mc-sheet-*)이 아니다. 호출부는 step 숫자만 바꾼다.
 */
export const StepScreen: React.FC<StepScreenProps> = ({
  step,
  total,
  title,
  subtitle,
  onBack,
  backDisabled = false,
  showProgress = true,
  footer,
  children,
}) => {
  useBlockingOverlay(true);
  const titleId = useId();
  const pageRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<{ step: number; dir: Direction }>({ step, dir: '' });

  if (state.step !== step) {
    setState({ step, dir: step > state.step ? 'forward' : 'backward' });
  }

  useEffect(() => {
    const target = pageRef.current?.querySelector?.(FOCUSABLE) as HTMLElement | null | undefined;
    target?.focus?.({ preventScroll: true });
  }, [step]);

  const dirClass = state.dir && !prefersReducedMotion() ? ` is-${state.dir}` : '';

  return (
    <div className="step-screen" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header className="step-screen-header">
        {onBack ? (
          <button
            type="button"
            className="step-screen-back"
            aria-label="뒤로"
            disabled={backDisabled}
            onClick={onBack}
          >
            ←
          </button>
        ) : (
          <span className="step-screen-back-spacer" aria-hidden="true" />
        )}
        {showProgress && (
          <span className="step-screen-progress" aria-label={`${total}단계 중 ${step}단계`}>
            {step} / {total}
          </span>
        )}
      </header>

      <div className="step-screen-viewport">
        <div key={step} ref={pageRef} className={`step-screen-page${dirClass}`}>
          <h2 id={titleId} className="step-screen-title">
            {title}
          </h2>
          {subtitle && <p className="step-screen-subtitle">{subtitle}</p>}
          <div className="step-screen-content">{children}</div>
        </div>
      </div>

      {footer && <footer className="step-screen-footer">{footer}</footer>}
    </div>
  );
};
