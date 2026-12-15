import { useEffect } from 'react';

let lockCount = 0;
let savedBodyOverflow = '';
let savedHtmlOverflow = '';

export function lockBodyScroll(): void {
  if (typeof document === 'undefined' || !document.body || !document.documentElement) return;
  if (lockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    savedHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
  }
  lockCount += 1;
}

export function unlockBodyScroll(): void {
  if (typeof document === 'undefined' || !document.body || !document.documentElement) return;
  if (lockCount === 0) return;
  lockCount -= 1;
  if (lockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
    document.documentElement.style.overflow = savedHtmlOverflow;
  }
}

/**
 * 시트·전체 화면 단계 화면이 열려 있는 동안 뒤쪽 화면이 같이 스크롤되지 않게 잠근다.
 * 여러 곳에서 동시에 호출해도 마지막 하나가 닫힐 때만 풀린다(참조 카운트).
 */
export function useBodyScrollLock(active = true): void {
  useEffect(() => {
    if (!active) return;
    lockBodyScroll();
    return unlockBodyScroll;
  }, [active]);
}
