import type { BackendActionResult, RemoteBackend, RemoteSnapshot } from './types';

/**
 * 테스트용 오프라인 백엔드.
 * `isActive()`가 false를 반환해 네트워크 요청 없이 로컬 상태·투영 로직만 결정론적으로 검증할 수 있다.
 */
export function createOfflineBackend(): RemoteBackend {
  return {
    kind: 'supabase',
    isActive: () => false,
    requestSnapshot: async (): Promise<RemoteSnapshot> => {
      throw new Error('오프라인 모드에서는 원격 데이터를 불러올 수 없습니다.');
    },
    callAction: async (): Promise<BackendActionResult> => ({
      success: false,
      message: '오프라인 모드',
    }),
  };
}
