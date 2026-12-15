import { useCallback, useEffect, useRef, useState } from 'react';

const CLOSE_FALLBACK_MS = 220;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface SheetTransitionState {
  /** 백드롭·패널에 붙일 클래스 ('is-open' | 'is-closing' | '') */
  phaseClass: string;
  /** 닫기 요청(중복 클릭 방지, reduced-motion이면 즉시, 아니면 220ms 후 onClose 1회 호출) */
  requestClose: () => void;
}

/**
 * Plan 26c R16-1 공용 시트·팝업 열림/닫힘 트랜지션 훅.
 * MemberProfileSheet와 PinSetupSheet가 함께 사용한다.
 */
export function useSheetTransition(onClose: () => void): SheetTransitionState {
  const [phase, setPhase] = useState<'entering' | 'open' | 'closing'>(() =>
    prefersReducedMotion() ? 'open' : 'entering'
  );
  const closingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (phase !== 'entering') return;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      const raf = window.requestAnimationFrame(() => setPhase('open'));
      return () => window.cancelAnimationFrame(raf);
    }
    const id = setTimeout(() => setPhase('open'), 0);
    return () => clearTimeout(id);
  }, [phase]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;

    if (prefersReducedMotion()) {
      onCloseRef.current();
      return;
    }

    setPhase('closing');
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      onCloseRef.current();
    }, CLOSE_FALLBACK_MS);
  }, []);

  const phaseClass =
    phase === 'open' ? 'is-open' : phase === 'closing' ? 'is-closing' : '';

  return { phaseClass, requestClose };
}
