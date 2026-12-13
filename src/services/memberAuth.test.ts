import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  memberClaimPin,
  memberLogin,
  memberLogout,
  memberRequestPinReset,
  memberSessionCheck,
  memberSignupWithInvite,
  memberUpdateProfile,
  superCreateInviteCode,
  superIssueClaimCode,
  superListInviteCodes,
  superListPinStatus,
  superResetMemberPin,
  superRevokeInviteCode,
} from './memberAuth';
import { clearAllAdminTokens, getAdminToken, setAdminToken } from './adminSession';
import {
  bindDeviceProfile,
  clearDeviceProfile,
  clearMemberSessionToken,
  getBoundDeviceProfile,
  getMemberSessionToken,
  setMemberSessionToken,
} from './auth';
import { sheetsService } from './sheets';
import { parseRemoteMembers } from './sheetsParser';
import { mapSnakeToCamelMember } from './realtime/supabaseRealtime';
import type { SupabaseConfig } from './backend/supabaseBackend';

const TEST_CONFIG: SupabaseConfig = {
  url: 'https://test.supabase.co',
  anonKey: 'test-anon-key',
};

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe('memberAuth service (Plan 26 Phase 1)', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    clearAllAdminTokens();
    clearDeviceProfile();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearAllAdminTokens();
    clearDeviceProfile();
  });

  it('calls fn_member_login with p_payload and returns token + member profile', async () => {
    fetchMock.mockResolvedValueOnce(
      mockJsonResponse({
        success: true,
        token: 'tok_member_1234567890abcdef1234567890abcdef',
        expiresAt: '2027-02-11T12:00:00+09:00',
        member: {
          id: 'mem_1',
          name: '홍길동',
          part: '테너',
          phoneLast4: '1111',
          gender: '남성',
          joinedAt: '2025-01-01',
          memberStatus: '정단원',
          hasPin: true,
          pinMustReset: false,
          privacyAgreedAt: '2026-12-13 10:00:00',
        },
      })
    );

    const res = await memberLogin(TEST_CONFIG, {
      name: '홍길동',
      phone: '010-1111-1111',
      pin: '246810',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://test.supabase.co/rest/v1/rpc/fn_member_login',
      expect.objectContaining({
        method: 'POST',
        headers: {
          apikey: 'test-anon-key',
          Authorization: 'Bearer test-anon-key',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          p_payload: { name: '홍길동', phone: '010-1111-1111', pin: '246810' },
        }),
      })
    );
    expect(res.success).toBe(true);
    expect(res.token).toBe('tok_member_1234567890abcdef1234567890abcdef');
    expect(res.member?.hasPin).toBe(true);
    expect(res.member?.gender).toBe('남성');
  });

  it('returns ALREADY_MEMBER code and existingMemberId from fn_member_signup_with_invite', async () => {
    fetchMock.mockResolvedValueOnce(
      mockJsonResponse({
        success: false,
        code: 'ALREADY_MEMBER',
        existingMemberId: 'mem_existing',
        message: '이미 등록된 단원입니다. PIN 설정으로 이동해 주세요.',
      })
    );

    const res = await memberSignupWithInvite(TEST_CONFIG, {
      inviteCode: 'K7M3P9Q2',
      name: '홍길동',
      phone: '010-1111-1111',
      part: '테너',
      gender: '남성',
      pin: '123456',
      privacyAgreed: true,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://test.supabase.co/rest/v1/rpc/fn_member_signup_with_invite',
      expect.objectContaining({
        body: JSON.stringify({
          p_payload: {
            inviteCode: 'K7M3P9Q2',
            name: '홍길동',
            phone: '010-1111-1111',
            part: '테너',
            gender: '남성',
            pin: '123456',
            privacyAgreed: true,
          },
        }),
      })
    );
    expect(res.success).toBe(false);
    expect(res.code).toBe('ALREADY_MEMBER');
    expect(res.existingMemberId).toBe('mem_existing');
  });

  it('calls fn_member_claim_pin, fn_member_update_profile, fn_member_request_pin_reset, logout, and session check', async () => {
    fetchMock
      .mockResolvedValueOnce(mockJsonResponse({ success: true, token: 'tok_claim' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, member: { id: 'mem_1', phoneLast4: '6789' } }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, message: '초기화 요청이 접수되었습니다.' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, valid: true, member: { id: 'mem_1' } }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true }));

    const claim = await memberClaimPin(TEST_CONFIG, {
      name: '김영희',
      phone: '010-2222-2222',
      pin: '135790',
      claimCode: '654321',
      privacyAgreed: true,
    });
    expect(claim.success).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe('https://test.supabase.co/rest/v1/rpc/fn_member_claim_pin');

    const updated = await memberUpdateProfile(TEST_CONFIG, {
      memberToken: 'tok_claim',
      phone: '010-5555-6789',
      joinedAt: '2025-01-15',
    });
    expect(updated.success).toBe(true);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      p_payload: {
        memberToken: 'tok_claim',
        phone: '010-5555-6789',
        joinedAt: '2025-01-15',
      },
    });

    const resetReq = await memberRequestPinReset(TEST_CONFIG, {
      name: '김영희',
      phone: '010-2222-2222',
    });
    expect(resetReq.success).toBe(true);

    const check = await memberSessionCheck(TEST_CONFIG, 'tok_claim');
    expect(check.valid).toBe(true);

    const logout = await memberLogout(TEST_CONFIG, 'tok_claim');
    expect(logout.success).toBe(true);
  });

  it('injects super adminToken on super RPCs and clears admin tokens on ADMIN_AUTH_REQUIRED', async () => {
    setAdminToken('admin', 'regular_admin_token_000000000000000000000000');
    setAdminToken('super', 'super_admin_token_11111111111111111111111111');

    fetchMock
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          inviteCode: 'K7M3P9Q2',
          invite: { id: 'inv_1', codeHint: 'K7******', maxUses: 1, usedCount: 0 },
        })
      )
      .mockResolvedValueOnce(mockJsonResponse({ success: true, invites: [] }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, id: 'inv_1' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, members: [], resetRequests: [] }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, memberId: 'mem_1', claimCode: '998877' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, memberId: 'mem_2', claimCode: '112233' }))
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: false,
          code: 'ADMIN_AUTH_REQUIRED',
          message: '관리자 인증이 필요합니다.',
        })
      );

    const created = await superCreateInviteCode(TEST_CONFIG, {
      maxUses: 1,
      expiresInDays: 7,
      defaultMemberStatus: '준단원',
      note: '테스트',
    });
    expect(created.success).toBe(true);
    expect(created.inviteCode).toBe('K7M3P9Q2');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      p_payload: {
        maxUses: 1,
        expiresInDays: 7,
        defaultMemberStatus: '준단원',
        note: '테스트',
        adminToken: 'super_admin_token_11111111111111111111111111',
      },
    });

    const list = await superListInviteCodes(TEST_CONFIG);
    expect(list.invites).toEqual([]);

    const revoked = await superRevokeInviteCode(TEST_CONFIG, 'inv_1');
    expect(revoked.success).toBe(true);

    const pinStatus = await superListPinStatus(TEST_CONFIG);
    expect(pinStatus.members).toEqual([]);
    expect(pinStatus.resetRequests).toEqual([]);

    const reset = await superResetMemberPin(TEST_CONFIG, 'mem_1', '확인');
    expect(reset.claimCode).toBe('998877');

    const issued = await superIssueClaimCode(TEST_CONFIG, 'mem_2');
    expect(issued.claimCode).toBe('112233');

    // ADMIN_AUTH_REQUIRED clears stored admin tokens
    const expired = await superListInviteCodes(TEST_CONFIG);
    expect(expired.success).toBe(false);
    expect(expired.code).toBe('ADMIN_AUTH_REQUIRED');
    expect(getAdminToken('super')).toBeNull();
    expect(getAdminToken('admin')).toBeNull();
  });

  it('handles null config and HTTP error cleanly without throwing', async () => {
    const noConfig = await memberLogin(null, { name: '홍길동', phone: '01011111111', pin: '123456' });
    expect(noConfig.success).toBe(false);
    expect(noConfig.code).toBe('BACKEND_UNAVAILABLE');

    fetchMock.mockResolvedValueOnce(mockJsonResponse({}, 500));
    const httpErr = await memberLogin(TEST_CONFIG, {
      name: '홍길동',
      phone: '01011111111',
      pin: '123456',
    });
    expect(httpErr.success).toBe(false);
    expect(httpErr.code).toBe('HTTP_500');
  });

  it('delegates memberAuth calls cleanly through sheetsService', async () => {
    fetchMock.mockResolvedValueOnce(
      mockJsonResponse({ success: false, code: 'PIN_LOCKED', message: '잠김' })
    );
    const res = await sheetsService.memberLogin({
      name: '홍길동',
      phone: '010-1111-1111',
      pin: '000000',
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('PIN_LOCKED');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://test.supabase.co/rest/v1/rpc/fn_member_login',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('stores, reads, and clears BoundDeviceProfile.sessionToken with backward compatibility', () => {
    // Unbound profile -> null and safe no-op
    expect(getMemberSessionToken()).toBeNull();
    setMemberSessionToken('ignored_when_unbound');
    expect(getMemberSessionToken()).toBeNull();

    // Bound profile without sessionToken (legacy) -> null
    bindDeviceProfile('mem_1', '홍길동', '테너', '1111', 'dev_1');
    expect(getMemberSessionToken()).toBeNull();

    // Set token -> preserved alongside existing profile fields
    setMemberSessionToken('tok_member_xyz');
    expect(getMemberSessionToken()).toBe('tok_member_xyz');
    expect(getBoundDeviceProfile()?.name).toBe('홍길동');

    // Clear token -> removes only sessionToken, preserves profile
    clearMemberSessionToken();
    expect(getMemberSessionToken()).toBeNull();
    expect(getBoundDeviceProfile()?.memberId).toBe('mem_1');
  });

  it('preserves gender, hasPin, pinMustReset, privacyAgreedAt in mappers without exposing pin_hash', () => {
    const parsed = parseRemoteMembers([
      {
        id: 'mem_1',
        name: '박새봄',
        part: '알토',
        phone: '010-9876-5432',
        phoneLast4: '5432',
        role: 'MEMBER',
        createdAt: '2026-12-13T10:00:00+09:00',
        status: 'ACTIVE',
        gender: '여성',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '2026-12-13 10:00:00',
      },
    ]);
    expect(parsed[0].gender).toBe('여성');
    expect(parsed[0].hasPin).toBe(true);
    expect(parsed[0].pinMustReset).toBe(false);
    expect(parsed[0].privacyAgreedAt).toBe('2026-12-13 10:00:00');

    const mapped = mapSnakeToCamelMember({
      id: 'mem_2',
      name: '이철수',
      part: '베이스',
      phone: '010-3333-3333',
      phone_last4: '3333',
      role: 'MEMBER',
      status: 'ACTIVE',
      gender: '남성',
      pin_hash: '$2a$06$fakehashshouldnotbeexposed',
      pin_must_reset: true,
      privacy_agreed_at: '2026-12-13 11:00:00',
    });
    expect(mapped.gender).toBe('남성');
    expect(mapped.hasPin).toBe(true);
    expect(mapped.pinMustReset).toBe(true);
    expect(mapped.privacyAgreedAt).toBe('2026-12-13 11:00:00');
    expect('pin_hash' in mapped).toBe(false);
  });
});
