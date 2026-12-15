import type { Member } from '../types/rollbook';

/**
 * 스위치(memberAuthEnforced)가 켜지면 공개 스냅샷의 phone·boundDeviceId는 빈 문자열이다.
 * 운영진 화면은 fn_admin_get_members_private 결과로 이 두 값(과 boundDeviceAt)만 되살린다.
 * 그대로 두면 빈 phone이 단원 수정 요청에 실려 저장된 번호를 지우기 때문이다.
 * 다른 필드는 공개 스냅샷 값을 유지한다(비공개 목록에 없는 단원은 그대로 둔다).
 */
export function mergeAdminPrivateFields(members: Member[], privateMembers: Member[]): Member[] {
  const byId = new Map(privateMembers.map((m) => [m.id, m]));
  return members.map((member) => {
    const priv = byId.get(member.id);
    if (!priv) return member;
    return {
      ...member,
      phone: priv.phone || member.phone,
      boundDeviceId: priv.boundDeviceId || member.boundDeviceId,
      boundDeviceAt: priv.boundDeviceAt || member.boundDeviceAt,
    };
  });
}

/**
 * 브라우저 저장소(localStorage) 또는 운영진 로그아웃 시 전화번호만 지운다(R1-5).
 * boundDeviceId/boundDeviceAt은 스위치(memberAuthEnforced)가 켜지기 전까지 유지한다.
 */
export function stripMemberPhones(members: Member[]): Member[] {
  return members.map((member) => ({
    ...member,
    phone: '',
  }));
}

/**
 * 스위치 on 상태에서 localStorage 캐시 저장 또는 운영진 로그아웃 시
 * 비공개 전화번호·기기ID가 브라우저 저장소나 메모리에 남지 않도록 지운다.
 */
export function stripAdminPrivateFields(members: Member[]): Member[] {
  return stripMemberPhones(members).map((member) => ({
    ...member,
    boundDeviceId: undefined,
    boundDeviceAt: undefined,
  }));
}
