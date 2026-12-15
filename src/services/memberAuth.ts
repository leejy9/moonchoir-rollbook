import { localizeAuthMessage } from '../utils/authWording';
import type { MemberStatus, PartType } from '../types/rollbook';
import { clearAllAdminTokens, getAdminToken } from './adminSession';
import { ADMIN_AUTH_REQUIRED_CODE, type SupabaseConfig } from './backend/supabaseBackend';

export interface MemberAuthProfile {
  id: string;
  name: string;
  part: PartType;
  phoneLast4: string;
  gender: string;
  joinedAt: string;
  memberStatus: MemberStatus;
  hasPin: boolean;
  pinMustReset: boolean;
  privacyAgreedAt: string;
}

export type MemberSessionProfile = MemberAuthProfile & {
  phone?: string;
};

export interface MemberAuthSessionResult {
  success: boolean;
  code?: string;
  message?: string;
  token?: string;
  expiresAt?: string;
  member?: MemberAuthProfile;
}

export interface MemberSessionCheckResult {
  success: boolean;
  valid: boolean;
  code?: string;
  message?: string;
  member?: MemberSessionProfile;
}

export interface MemberSimpleResult {
  success: boolean;
  code?: string;
  message?: string;
  id?: string;
}

export interface MemberLoginPayload {
  name: string;
  pin: string;
}

export interface MemberClaimPinPayload {
  name: string;
  phone: string;
  pin: string;
  claimCode?: string;
  privacyAgreed: boolean;
}

export interface MemberSignupWithInvitePayload {
  inviteCode: string;
  name: string;
  phone: string;
  part: PartType;
  gender?: string;
  pin: string;
  privacyAgreed: boolean;
}

export interface MemberUpdateProfilePayload {
  memberToken: string;
  name?: string;
  phone?: string;
  gender?: string;
  joinedAt?: string;
  currentPin?: string;
  newPin?: string;
}

export interface MemberRequestPinResetPayload {
  name: string;
  phone: string;
}

export interface InviteCodeRecord {
  id: string;
  codeHint: string;
  maxUses: number;
  usedCount: number;
  defaultMemberStatus: string;
  note: string;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface SuperCreateInvitePayload {
  maxUses?: number;
  expiresInDays?: number | null;
  defaultMemberStatus?: string;
  note?: string;
}

export interface SuperCreateInviteResult {
  success: boolean;
  code?: string;
  message?: string;
  inviteCode?: string;
  invite?: InviteCodeRecord;
}

export interface SuperListInvitesResult {
  success: boolean;
  code?: string;
  message?: string;
  invites: InviteCodeRecord[];
}

export interface SuperMemberPinStatus {
  id: string;
  name: string;
  part: PartType;
  phoneLast4: string;
  memberStatus: MemberStatus;
  status: string;
  hasPin: boolean;
  pinSetAt: string;
  pinMustReset: boolean;
  privacyAgreedAt: string;
}

export interface PinResetRequestRecord {
  id: number;
  memberId: string | null;
  inputName: string;
  inputPhoneLast4: string;
  status: string;
  createdAt: string;
  resolvedAt: string | null;
  resolvedNote: string;
}

export interface SuperListPinStatusResult {
  success: boolean;
  code?: string;
  message?: string;
  members: SuperMemberPinStatus[];
  resetRequests: PinResetRequestRecord[];
}

export interface SuperClaimCodeResult {
  success: boolean;
  code?: string;
  message?: string;
  memberId?: string;
  claimCode?: string;
  expiresAt?: string;
}

export async function callMemberAuthRpc<T extends { success: boolean; code?: string; message?: string }>(
  config: SupabaseConfig | null,
  rpcName: string,
  payload: Record<string, unknown>,
  requireSuperToken = false
): Promise<T> {
  if (!config) {
    return {
      success: false,
      code: 'BACKEND_UNAVAILABLE',
      message: 'Supabase 연결 설정이 없습니다.',
    } as T;
  }

  const baseUrl = config.url.replace(/\/+$/, '').replace(/\/rest\/v1\/?$/, '');
  const bodyPayload: Record<string, unknown> = requireSuperToken
    ? { ...payload, adminToken: getAdminToken('super') ?? '' }
    : payload;

  try {
    const res = await fetch(`${baseUrl}/rest/v1/rpc/${rpcName}`, {
      method: 'POST',
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${config.anonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_payload: bodyPayload }),
    });

    if (!res.ok) {
      console.error('[MemberAuth] RPC HTTP error:', { rpcName, status: res.status });
      return {
        success: false,
        code: `HTTP_${res.status}`,
        message: `서버 통신 오류 (HTTP ${res.status})`,
      } as T;
    }

    const json = (await res.json()) as T;
    if (typeof json.message === 'string') {
      json.message = localizeAuthMessage(json.message);
    }
    if (requireSuperToken && json.code === ADMIN_AUTH_REQUIRED_CODE) {
      clearAllAdminTokens();
    }
    return json;
  } catch (err) {
    console.error('[MemberAuth] RPC call failed:', rpcName, err);
    return {
      success: false,
      code: 'NETWORK_ERROR',
      message: '서버 통신에 실패했습니다. 네트워크를 확인해 주세요.',
    } as T;
  }
}

export function memberLogin(
  config: SupabaseConfig | null,
  payload: MemberLoginPayload
): Promise<MemberAuthSessionResult> {
  return callMemberAuthRpc<MemberAuthSessionResult>(config, 'fn_member_login', {
    name: payload.name,
    pin: payload.pin,
  });
}

export function memberClaimPin(
  config: SupabaseConfig | null,
  payload: MemberClaimPinPayload
): Promise<MemberAuthSessionResult> {
  return callMemberAuthRpc<MemberAuthSessionResult>(config, 'fn_member_claim_pin', {
    name: payload.name,
    phone: payload.phone,
    pin: payload.pin,
    ...(payload.claimCode ? { claimCode: payload.claimCode } : {}),
    privacyAgreed: payload.privacyAgreed,
  });
}

export function memberSignupWithInvite(
  config: SupabaseConfig | null,
  payload: MemberSignupWithInvitePayload
): Promise<MemberAuthSessionResult> {
  return callMemberAuthRpc<MemberAuthSessionResult>(config, 'fn_member_signup_with_invite', {
    inviteCode: payload.inviteCode,
    name: payload.name,
    phone: payload.phone,
    part: payload.part,
    ...(payload.gender !== undefined ? { gender: payload.gender } : {}),
    pin: payload.pin,
    privacyAgreed: payload.privacyAgreed,
  });
}

export function memberUpdateProfile(
  config: SupabaseConfig | null,
  payload: MemberUpdateProfilePayload
): Promise<MemberAuthSessionResult> {
  const body: Record<string, unknown> = { memberToken: payload.memberToken };
  if (payload.name !== undefined) body.name = payload.name;
  if (payload.phone !== undefined) body.phone = payload.phone;
  if (payload.gender !== undefined) body.gender = payload.gender;
  if (payload.joinedAt !== undefined) body.joinedAt = payload.joinedAt;
  if (payload.currentPin !== undefined) body.currentPin = payload.currentPin;
  if (payload.newPin !== undefined) body.newPin = payload.newPin;
  return callMemberAuthRpc<MemberAuthSessionResult>(config, 'fn_member_update_profile', body);
}

export function memberRequestPinReset(
  config: SupabaseConfig | null,
  payload: MemberRequestPinResetPayload
): Promise<MemberSimpleResult> {
  return callMemberAuthRpc<MemberSimpleResult>(config, 'fn_member_request_pin_reset', {
    name: payload.name,
    phone: payload.phone,
  });
}

export function memberLogout(
  config: SupabaseConfig | null,
  memberToken: string
): Promise<MemberSimpleResult> {
  return callMemberAuthRpc<MemberSimpleResult>(config, 'fn_member_logout', { memberToken });
}

export async function memberSessionCheck(
  config: SupabaseConfig | null,
  memberToken: string
): Promise<MemberSessionCheckResult> {
  const res = await callMemberAuthRpc<MemberSessionCheckResult>(
    config,
    'fn_member_session_check',
    { memberToken }
  );
  return { ...res, valid: res.success === true && res.valid === true };
}

export function superCreateInviteCode(
  config: SupabaseConfig | null,
  payload: SuperCreateInvitePayload = {}
): Promise<SuperCreateInviteResult> {
  const body: Record<string, unknown> = {};
  if (payload.maxUses !== undefined) body.maxUses = payload.maxUses;
  if (payload.expiresInDays !== undefined) body.expiresInDays = payload.expiresInDays;
  if (payload.defaultMemberStatus !== undefined) {
    body.defaultMemberStatus = payload.defaultMemberStatus;
  }
  if (payload.note !== undefined) body.note = payload.note;
  return callMemberAuthRpc<SuperCreateInviteResult>(
    config,
    'fn_super_create_invite_code',
    body,
    true
  );
}

export async function superListInviteCodes(
  config: SupabaseConfig | null
): Promise<SuperListInvitesResult> {
  const res = await callMemberAuthRpc<SuperListInvitesResult>(
    config,
    'fn_super_list_invite_codes',
    {},
    true
  );
  return { ...res, invites: Array.isArray(res.invites) ? res.invites : [] };
}

export function superRevokeInviteCode(
  config: SupabaseConfig | null,
  id: string
): Promise<MemberSimpleResult> {
  return callMemberAuthRpc<MemberSimpleResult>(
    config,
    'fn_super_revoke_invite_code',
    { id },
    true
  );
}

export async function superListPinStatus(
  config: SupabaseConfig | null
): Promise<SuperListPinStatusResult> {
  const res = await callMemberAuthRpc<SuperListPinStatusResult>(
    config,
    'fn_super_list_pin_status',
    {},
    true
  );
  return {
    ...res,
    members: Array.isArray(res.members) ? res.members : [],
    resetRequests: Array.isArray(res.resetRequests) ? res.resetRequests : [],
  };
}

export function superResetMemberPin(
  config: SupabaseConfig | null,
  memberId: string,
  note?: string
): Promise<SuperClaimCodeResult> {
  return callMemberAuthRpc<SuperClaimCodeResult>(
    config,
    'fn_super_reset_member_pin',
    { memberId, ...(note !== undefined ? { note } : {}) },
    true
  );
}

export function superIssueClaimCode(
  config: SupabaseConfig | null,
  memberId: string
): Promise<SuperClaimCodeResult> {
  return callMemberAuthRpc<SuperClaimCodeResult>(
    config,
    'fn_super_issue_claim_code',
    { memberId },
    true
  );
}
