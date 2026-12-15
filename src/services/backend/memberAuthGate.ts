/**
 * 단원 쓰기 요청의 인증 토큰(memberToken) 첨부와 서버 거절 처리(Plan 26 Phase 3).
 *
 * auth.ts → sheets.ts → supabaseBackend.ts 순환 참조를 피하려고, 토큰 읽기·삭제는
 * auth.ts가 로드될 때 `configureMemberTokenAccess`로 연결한다(이 모듈은 아무것도 import하지 않는다).
 */

export const MEMBER_AUTH_REQUIRED_CODE = 'MEMBER_AUTH_REQUIRED';
export const MEMBER_AUTH_ENFORCED_CODE = 'MEMBER_AUTH_ENFORCED';
/** 서버가 단원 로그인을 요구하면 window로 보내는 이벤트. App이 받아 PIN 로그인 화면으로 보낸다. */
export const MEMBER_AUTH_REQUIRED_EVENT = 'moonchoir:member-auth-required';

/** 서버가 memberToken(또는 adminToken)을 검사하는 단원 쓰기 액션. */
const MEMBER_WRITE_ACTIONS = new Set([
  'RECORD_ATTENDANCE',
  'SUBMIT_CHECKIN',
  'ADD_COMMENT',
  'EDIT_COMMENT',
  'DELETE_COMMENT',
  'ADD_REACTION',
  'MARK_SEEN',
  'GET_SEEN_STATE',
  'SUBMIT_RSVP',
  'CANCEL_RSVP',
  'LOG_LISTEN_SESSION',
]);

let readToken: () => string | null = () => null;
let clearToken: () => void = () => {};

export function configureMemberTokenAccess(read: () => string | null, clear: () => void): void {
  readToken = read;
  clearToken = clear;
}

export function isMemberWriteAction(action: string): boolean {
  return MEMBER_WRITE_ACTIONS.has(action);
}

/** 단원 쓰기 payload에 memberToken을 싣는다(토큰이 있을 때만). 다른 필드는 그대로 둔다. */
export function withMemberToken(payload: unknown): unknown {
  const token = readToken();
  if (!token || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload;
  }
  return { ...(payload as Record<string, unknown>), memberToken: token };
}

/** 서버가 단원 로그인을 요구하면 저장된 세션 토큰을 지우고 화면에 알린다. */
export function handleMemberAuthRequired(code: string | undefined): void {
  if (code !== MEMBER_AUTH_REQUIRED_CODE) return;
  clearToken();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(MEMBER_AUTH_REQUIRED_EVENT));
  }
}
