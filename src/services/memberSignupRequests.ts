import type { SupabaseConfig } from './backend/supabaseBackend';
import { callMemberAuthRpc, type MemberSimpleResult } from './memberAuth';

/**
 * Plan 26d: 가입 신청·승인 RPC 래퍼 (서버: 20261217000000_member_signup_requests.sql).
 * 호출은 `sheetsService.memberRequestSignup` 등 얇은 메서드를 통해서만 한다.
 */

export interface MemberSignupRequestPayload {
  name: string;
  phone: string;
  part: string;
  gender?: string;
  pin: string;
  privacyAgreed: boolean;
}

/** 서버가 모르는 상태 값을 줄 수 있으므로 status는 string으로 둔다(원문 그대로 표시). */
export interface SignupRequestRecord {
  id: number;
  name: string;
  phone: string;
  part: string;
  gender: string;
  status: string;
  memberStatus: string;
  memberId: string | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedNote: string;
}

export interface SuperListSignupRequestsResult {
  success: boolean;
  code?: string;
  message?: string;
  pendingCount: number;
  requests: SignupRequestRecord[];
}

export interface SuperSignupDecisionResult {
  success: boolean;
  code?: string;
  message?: string;
  memberId?: string;
}

export function memberRequestSignup(
  config: SupabaseConfig | null,
  payload: MemberSignupRequestPayload
): Promise<MemberSimpleResult> {
  return callMemberAuthRpc<MemberSimpleResult>(config, 'fn_member_request_signup', {
    name: payload.name,
    phone: payload.phone,
    part: payload.part,
    ...(payload.gender ? { gender: payload.gender } : {}),
    pin: payload.pin,
    privacyAgreed: payload.privacyAgreed,
  });
}

export async function superListSignupRequests(
  config: SupabaseConfig | null
): Promise<SuperListSignupRequestsResult> {
  const res = await callMemberAuthRpc<SuperListSignupRequestsResult>(
    config,
    'fn_super_list_signup_requests',
    {},
    true
  );
  return {
    ...res,
    pendingCount: typeof res.pendingCount === 'number' ? res.pendingCount : 0,
    requests: Array.isArray(res.requests) ? res.requests : [],
  };
}

export function superApproveSignupRequest(
  config: SupabaseConfig | null,
  id: number,
  memberStatus?: string
): Promise<SuperSignupDecisionResult> {
  return callMemberAuthRpc<SuperSignupDecisionResult>(
    config,
    'fn_super_approve_signup_request',
    { id, ...(memberStatus ? { memberStatus } : {}) },
    true
  );
}

export function superRejectSignupRequest(
  config: SupabaseConfig | null,
  id: number,
  note?: string
): Promise<SuperSignupDecisionResult> {
  return callMemberAuthRpc<SuperSignupDecisionResult>(
    config,
    'fn_super_reject_signup_request',
    { id, ...(note ? { note } : {}) },
    true
  );
}

export interface MemberSignupStatusResult {
  success: boolean;
  code?: string;
  message?: string;
  /** 서버가 모르는 상태 값을 줄 수 있으므로 string(원문 표시). 알려진 값: PENDING / APPROVED / REJECTED */
  status?: string;
  note?: string;
  createdAt?: string;
  resolvedAt?: string | null;
}

/** 로그인에 실패한 가입 신청자가 자기 신청 상태를 확인한다(이름 + 가입 때 정한 비밀번호). */
export function memberSignupStatus(
  config: SupabaseConfig | null,
  payload: { name: string; pin: string }
): Promise<MemberSignupStatusResult> {
  return callMemberAuthRpc<MemberSignupStatusResult>(config, 'fn_member_signup_status', {
    name: payload.name,
    pin: payload.pin,
  });
}
