import React, { useEffect, useId, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../hooks/useSheetTransition';
import { useBlockingOverlay } from '../../hooks/useBlockingOverlay';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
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
  /**
   * 열려 있는 동안 "오버레이 열림" 카운터를 올릴지(기본 true: 스티커 축하 화면 등을 막음).
   * App이 `!isAnyOverlayOpen` 조건으로 이 화면을 스스로 띄우는 경우(처음 PIN 설정)는
   * false로 둔다. 안 그러면 마운트 → 카운터 증가 → 조건 불성립 → 언마운트가 무한히 반복된다.
   */
  blockOverlay?: boolean;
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
  blockOverlay = true,
  children,
}) => {
  useBlockingOverlay(blockOverlay);
  useBodyScrollLock(true);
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

  // 모바일 키보드가 올라오면 보이는 영역(visualViewport)만큼 화면을 줄여, 하단 버튼이 키보드 뒤에 가려지지 않게 한다.
  const [viewport, setViewport] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    const update = () => setViewport({ height: vv.height, top: vv.offsetTop });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);

  const dirClass = state.dir && !prefersReducedMotion() ? ` is-${state.dir}` : '';

  return (
    <div
      className="step-screen"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      style={
        viewport
          ? { top: `${viewport.top}px`, height: `${viewport.height}px`, bottom: 'auto' }
          : undefined
      }
    >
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

      {/* key={step}: 단계가 바뀔 때 푸터 버튼을 새로 만든다. 같은 버튼 요소가 type="button" →
          type="submit"으로 바뀌면 방금 누른 클릭이 곧바로 다음 단계 폼을 제출해 버린다. */}
      {footer && (
        <footer key={step} className="step-screen-footer">
          {footer}
        </footer>
      )}
    </div>
  );
};
