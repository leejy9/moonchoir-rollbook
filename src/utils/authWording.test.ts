import { describe, expect, it } from 'vitest';
import { localizeAuthMessage } from './authWording';

describe('localizeAuthMessage', () => {
  it('replaces PIN with 비밀번호 and fixes the particle', () => {
    expect(localizeAuthMessage('PIN은 6자리 숫자로 입력해 주세요.')).toBe('비밀번호는 6자리 숫자로 입력해 주세요.');
    expect(localizeAuthMessage('PIN을 다시 입력해 주세요.')).toBe('비밀번호를 다시 입력해 주세요.');
    expect(localizeAuthMessage('이름 또는 PIN이 일치하지 않습니다.')).toBe('이름 또는 비밀번호가 일치하지 않습니다.');
    expect(localizeAuthMessage('이름과 PIN으로 로그인')).toBe('이름과 비밀번호로 로그인');
    expect(localizeAuthMessage('PIN 변경')).toBe('비밀번호 변경');
  });

  it('leaves identifiers and messages without PIN untouched', () => {
    expect(localizeAuthMessage('PIN_TOO_WEAK')).toBe('PIN_TOO_WEAK');
    expect(localizeAuthMessage('MANUAL_PIN')).toBe('MANUAL_PIN');
    expect(localizeAuthMessage('시도가 너무 많습니다.')).toBe('시도가 너무 많습니다.');
    expect(localizeAuthMessage('')).toBe('');
  });
});
