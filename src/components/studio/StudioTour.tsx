import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { hasCompletedStudioTour, markStudioTourCompleted } from './studioTourStorage';
import '../../styles/v3/studioTour.css';

export interface StudioTourStep {
  id: string;
  title: string;
  description: string;
  getTarget: () => HTMLElement | null;
  available?: boolean;
  onEnter?: () => void;
  onExit?: (reason: 'next' | 'dismiss') => void;
}

export interface StudioTourProps {
  steps: StudioTourStep[];
  enabled: boolean;
  storageKey?: string;
}

interface BubblePosition {
  top: number;
  left: number;
  arrowX: number;
  placement: 'below' | 'above';
}

const BUBBLE_WIDTH = 280;
const VIEWPORT_MARGIN = 8;
const BUBBLE_GAP = 12;
const ESTIMATED_BUBBLE_HEIGHT = 184;

function computeBubblePosition(target: HTMLElement | null): BubblePosition {
  const viewportWidth =
    typeof window !== 'undefined' && typeof window.innerWidth === 'number'
      ? window.innerWidth
      : 390;
  const viewportHeight =
    typeof window !== 'undefined' && typeof window.innerHeight === 'number'
      ? window.innerHeight
      : 844;
  const bubbleWidth = Math.min(BUBBLE_WIDTH, Math.max(160, viewportWidth - VIEWPORT_MARGIN * 2));

  if (!target || typeof target.getBoundingClientRect !== 'function') {
    return {
      top: 120,
      left: Math.max(VIEWPORT_MARGIN, viewportWidth - bubbleWidth - VIEWPORT_MARGIN),
      arrowX: bubbleWidth - 28,
      placement: 'below',
    };
  }

  const rect = target.getBoundingClientRect();
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - bubbleWidth - VIEWPORT_MARGIN);
  const rawLeft = rect.right - bubbleWidth + VIEWPORT_MARGIN;
  const left = Math.min(Math.max(VIEWPORT_MARGIN, rawLeft), maxLeft);

  const spaceBelow = viewportHeight - rect.bottom;
  const placement: 'below' | 'above' =
    spaceBelow < ESTIMATED_BUBBLE_HEIGHT + BUBBLE_GAP && rect.top > ESTIMATED_BUBBLE_HEIGHT + BUBBLE_GAP
      ? 'above'
      : 'below';

  const top =
    placement === 'below'
      ? rect.bottom + BUBBLE_GAP
      : Math.max(VIEWPORT_MARGIN, rect.top - ESTIMATED_BUBBLE_HEIGHT - BUBBLE_GAP);

  const targetCenterX = rect.left + rect.width / 2;
  const rawArrowX = targetCenterX - left - 6;
  const arrowX = Math.min(Math.max(16, rawArrowX), bubbleWidth - 28);

  return { top, left, arrowX, placement };
}

export const StudioTour: React.FC<StudioTourProps> = ({
  steps,
  enabled,
  storageKey,
}) => {
  const [dismissed, setDismissed] = useState<boolean>(() =>
    hasCompletedStudioTour(storageKey)
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [missingIds, setMissingIds] = useState<string[]>([]);
  const [position, setPosition] = useState<BubblePosition>({
    top: 120,
    left: VIEWPORT_MARGIN,
    arrowX: 180,
    placement: 'below',
  });
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);

  const visibleSteps = useMemo(
    () => steps.filter((s) => s.available !== false && !missingIds.includes(s.id)),
    [steps, missingIds]
  );

  const clampedIndex = Math.min(stepIndex, Math.max(0, visibleSteps.length - 1));
  const currentStep = visibleSteps[clampedIndex] ?? null;
  const isActive = enabled && !dismissed && currentStep !== null;

  useBodyScrollLock(isActive);

  const finishTour = useCallback(() => {
    currentStep?.onExit?.('dismiss');
    markStudioTourCompleted(storageKey);
    setDismissed(true);
  }, [currentStep, storageKey]);

  const handleNext = useCallback(() => {
    if (clampedIndex >= visibleSteps.length - 1) {
      finishTour();
    } else {
      currentStep?.onExit?.('next');
      setStepIndex(clampedIndex + 1);
    }
  }, [clampedIndex, currentStep, visibleSteps.length, finishTour]);

  // Highlight active target, skip if target element is missing in DOM, and compute position
  useEffect(() => {
    if (!isActive || !currentStep) return;

    const target = currentStep.getTarget();
    if (!target) {
      queueMicrotask(() => {
        setMissingIds((prev) => (prev.includes(currentStep.id) ? prev : [...prev, currentStep.id]));
      });
      return;
    }

    currentStep.onEnter?.();

    target.classList?.add('studio-tour-highlight');
    const shouldPositionTarget =
      typeof window.getComputedStyle !== 'function' ||
      window.getComputedStyle(target).position === 'static';
    if (shouldPositionTarget) {
      target.classList?.add('studio-tour-highlight-positioned');
    }

    const updatePosition = () => {
      setPosition(computeBubblePosition(target));
    };

    queueMicrotask(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    return () => {
      target.classList?.remove('studio-tour-highlight');
      target.classList?.remove('studio-tour-highlight-positioned');
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isActive, currentStep]);

  // Focus "다음"/"완료" button when tour opens or step changes
  useEffect(() => {
    if (!isActive) return;
    nextBtnRef.current?.focus?.();
  }, [isActive, clampedIndex]);

  // Close on Escape
  useEffect(() => {
    if (!isActive) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finishTour();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isActive, finishTour]);

  if (!isActive || !currentStep) {
    return null;
  }

  const isLastStep = clampedIndex === visibleSteps.length - 1;
  const titleId = `studio-tour-title-${currentStep.id}`;
  const descId = `studio-tour-desc-${currentStep.id}`;

  return (
    <>
      <div className="studio-tour-scrim" aria-hidden="true" />
      <div
        className={`studio-tour-bubble${position.placement === 'above' ? ' is-above' : ''}`}
        data-guide-tour
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        style={{
          top: `${position.top}px`,
          left: `${position.left}px`,
        }}
      >
        <span
          className="studio-tour-arrow"
          style={{ left: `${position.arrowX}px` }}
          aria-hidden="true"
        />
        <strong id={titleId} className="studio-tour-title">
          {currentStep.title}
        </strong>
        <p id={descId} className="studio-tour-desc">
          {currentStep.description}
        </p>
        <div className="studio-tour-footer">
          <button type="button" className="studio-tour-action" onClick={finishTour}>
            건너뛰기
          </button>
          <span className="studio-tour-dots" aria-hidden="true">
            {visibleSteps.map((step, idx) => (
              <span
                key={step.id}
                className={`studio-tour-dot${idx === clampedIndex ? ' is-active' : ''}`}
              />
            ))}
          </span>
          <button
            ref={nextBtnRef}
            type="button"
            className="studio-tour-action"
            onClick={handleNext}
          >
            {isLastStep ? '완료' : '다음'}
          </button>
        </div>
      </div>
    </>
  );
};
