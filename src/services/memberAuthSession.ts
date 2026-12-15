import type { BoundDeviceProfile } from '../types/rollbook';
import {
  bindDeviceProfile,
  getBoundDeviceProfile,
  getOrCreateDeviceId,
  setMemberSessionToken,
} from './auth';
import type { MemberAuthSessionResult } from './memberAuth';
import { sheetsService } from './sheets';

/**
 * Plan 26c R18-1: 단원 인증(로그인·재설정·회원가입·PIN 설정 팝업) 성공 후 공통 처리.
 * 기기 바인딩(병합 대표 id 반영) → 세션 토큰 저장 → 원격 명단 강제 갱신.
 */
export async function completeMemberAuth(
  res: MemberAuthSessionResult
): Promise<BoundDeviceProfile | null> {
  if (!res.success || !res.token || !res.member) {
    return null;
  }

  const deviceId = getOrCreateDeviceId();
  bindDeviceProfile(
    res.member.id,
    res.member.name,
    res.member.part,
    res.member.phoneLast4,
    deviceId
  );
  setMemberSessionToken(res.token);
  await sheetsService.refreshRemoteData({ force: true });
  sheetsService.getMembers(true);

  return getBoundDeviceProfile();
}
