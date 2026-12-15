import { useEffect } from 'react';

let guardCount = 0;
const ATTR = 'data-no-pull-refresh';

function apply(): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  if (guardCount > 0) {
    document.documentElement.setAttribute(ATTR, 'true');
  } else {
    document.documentElement.removeAttribute(ATTR);
  }
}

/**
 * 음악이 재생 중이거나 풀스크린 플레이어가 열려 있는 동안만, 화면을 아래로 당겨 브라우저가
 * 새로고침(pull-to-refresh)되는 것을 막는다(새로고침되면 음악이 끊긴다).
 * 평소에는 막지 않는다 — 앱 코드를 다시 불러올 수 있는 유일한 방법이기 때문이다.
 * 여러 곳에서 동시에 켜도 모두 꺼질 때만 풀린다(참조 카운트). 실제 규칙은 overscroll.css.
 */
export function usePullRefreshGuard(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    guardCount += 1;
    apply();
    return () => {
      guardCount = Math.max(0, guardCount - 1);
      apply();
    };
  }, [active]);
}
