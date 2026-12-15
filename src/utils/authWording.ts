/**
 * 단원 로그인 용어 통일: 서버가 돌려주는 안내 문구의 "PIN"을 "비밀번호"로 바꾼다.
 * "PIN" 뒤 조사가 받침 없는 "비밀번호"에 맞게 바뀐다(은→는, 을→를, 이→가, 으로→로, 과→와).
 * 현장 PIN·운영진 PIN은 다른 개념이라 이 함수의 대상이 아니다(callMemberAuthRpc 응답에만 쓴다).
 */
const PARTICLES: Array<[string, string]> = [
  ['PIN으로', '비밀번호로'],
  ['PIN을', '비밀번호를'],
  ['PIN은', '비밀번호는'],
  ['PIN이', '비밀번호가'],
  ['PIN과', '비밀번호와'],
  ['PIN의', '비밀번호의'],
];

export function localizeAuthMessage(message: string): string {
  let out = message;
  for (const [from, to] of PARTICLES) {
    out = out.replace(new RegExp(`(?<![A-Za-z_])${from}`, 'g'), to);
  }
  return out.replace(/(?<![A-Za-z_])PIN(?![A-Za-z_])/g, '비밀번호');
}
