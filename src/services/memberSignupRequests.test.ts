import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  memberRequestSignup,
  memberSignupStatus,
  superApproveSignupRequest,
  superListSignupRequests,
  superRejectSignupRequest,
} from './memberSignupRequests';
import { clearAllAdminTokens, setAdminToken } from './adminSession';
import type { SupabaseConfig } from './backend/supabaseBackend';

const CFG: SupabaseConfig = { url: 'https://test.supabase.co', anonKey: 'test-anon-key' };

function jsonRes(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe('memberSignupRequests service (Plan 26d)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    clearAllAdminTokens();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearAllAdminTokens();
  });

  it('memberRequestSignup posts only the payload fields and omits an empty gender', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes({ success: true, message: 'ok' }));
    const res = await memberRequestSignup(CFG, {
      name: '홍길동',
      phone: '010-1234-5678',
      part: '테너',
      pin: '739518',
      privacyAgreed: true,
    });
    expect(res.success).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://test.supabase.co/rest/v1/rpc/fn_member_request_signup');
    expect(JSON.parse((init as { body: string }).body)).toEqual({
      p_payload: {
        name: '홍길동',
        phone: '010-1234-5678',
        part: '테너',
        pin: '739518',
        privacyAgreed: true,
      },
    });
  });

  it('memberRequestSignup sends gender when provided and passes server codes through', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonRes({ success: false, code: 'NAME_TAKEN', message: '같은 이름' })
    );
    const res = await memberRequestSignup(CFG, {
      name: '홍길동',
      phone: '01012345678',
      part: '테너',
      gender: '남성',
      pin: '739518',
      privacyAgreed: true,
    });
    expect(res.code).toBe('NAME_TAKEN');
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body);
    expect(body.p_payload.gender).toBe('남성');
  });

  it('super calls attach the super admin token and normalize the list result', async () => {
    setAdminToken('super', 'super-token-1');
    fetchMock.mockResolvedValueOnce(jsonRes({ success: true }));
    const list = await superListSignupRequests(CFG);
    expect(list.pendingCount).toBe(0);
    expect(list.requests).toEqual([]);
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body);
    expect(body.p_payload.adminToken).toBe('super-token-1');
  });

  it('approve and reject send id (and optional memberStatus / note)', async () => {
    setAdminToken('super', 'super-token-1');
    fetchMock.mockResolvedValueOnce(jsonRes({ success: true, memberId: 'mem_1' }));
    const ok = await superApproveSignupRequest(CFG, 7, '정단원');
    expect(ok.memberId).toBe('mem_1');
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body).p_payload).toEqual({
      id: 7,
      memberStatus: '정단원',
      adminToken: 'super-token-1',
    });

    fetchMock.mockResolvedValueOnce(jsonRes({ success: true }));
    await superRejectSignupRequest(CFG, 8);
    expect(JSON.parse((fetchMock.mock.calls[1][1] as { body: string }).body).p_payload).toEqual({
      id: 8,
      adminToken: 'super-token-1',
    });
  });

  it('returns BACKEND_UNAVAILABLE without a config', async () => {
    const res = await memberRequestSignup(null, {
      name: 'a',
      phone: '01000000000',
      part: 'b',
      pin: '739518',
      privacyAgreed: true,
    });
    expect(res.code).toBe('BACKEND_UNAVAILABLE');
  });

  it('memberSignupStatus posts only name and pin to fn_member_signup_status without an admin token', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes({ success: true, status: 'PENDING', note: '' }));
    const res = await memberSignupStatus(CFG, { name: '홍길동', pin: '847291' });
    expect(res.status).toBe('PENDING');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://test.supabase.co/rest/v1/rpc/fn_member_signup_status');
    expect(JSON.parse((init as { body: string }).body)).toEqual({
      p_payload: { name: '홍길동', pin: '847291' },
    });
  });
});
