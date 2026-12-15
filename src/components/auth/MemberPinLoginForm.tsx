import React, { useState } from 'react';
import type { BoundDeviceProfile } from '../../types/rollbook';
import { sheetsService } from '../../services/sheets';
import { completeMemberAuth } from '../../services/memberAuthSession';
import { PinKeypad } from './PinKeypad';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/authScreens.css';

export interface MemberPinLoginFormProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  /** PIN_RESET_REQUIRED 시 PIN 재설정 2단계(코드 입력)로 이동 (BindingModal에서 전달) */
  onResetRequired?: (name: string) => void;
  initialName?: string;
  /** 개인정보 시트 내장 로그인: 이름을 고정하고 PIN만 입력 (R19-1) */
  readOnlyIdentity?: boolean;
}

export const MemberPinLoginForm: React.FC<MemberPinLoginFormProps> = ({
  onSuccess,
  onResetRequired,
  initialName = '',
  readOnlyIdentity = false,
}) => {
  const [name, setName] = useState(initialName);
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg('이름을 입력해 주세요.');
      return;
    }
    if (!/^\d{6}$/.test(pin)) {
      setErrorMsg('6자리 PIN을 입력해 주세요.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await sheetsService.memberLogin({
        name: trimmedName,
        pin,
      });

      if (!res.success || !res.token || !res.member) {
        setPin('');
        if (res.code === 'PIN_RESET_REQUIRED') {
          if (onResetRequired) {
            onResetRequired(trimmedName);
            return;
          }
          setErrorMsg('운영진이 PIN을 초기화했습니다. 홈의 PIN 만들기 팝업에서 코드를 입력해 주세요.');
          return;
        }
        setErrorMsg(res.message || '이름 또는 PIN이 일치하지 않습니다.');
        return;
      }

      const bound = await completeMemberAuth(res);
      if (bound) onSuccess(bound);
    } catch {
      setPin('');
      setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleLogin} className="ma-form">
      <div className="ma-field">
        <label className="ma-label" htmlFor="pin-login-name">
          이름
        </label>
        <input
          id="pin-login-name"
          type="text"
          className="ma-input"
          placeholder="예: 홍길동"
          value={name}
          readOnly={readOnlyIdentity}
          disabled={readOnlyIdentity}
          onChange={(e) => {
            setName(e.target.value);
            setErrorMsg('');
          }}
        />
      </div>

      <PinKeypad
        value={pin}
        onChange={(next) => {
          setPin(next);
          setErrorMsg('');
        }}
        label="PIN"
        disabled={isSubmitting}
        inputId="pin-login-keypad"
      />

      {errorMsg && (
        <div className="ma-alert ma-alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      <button
        type="submit"
        className="ma-btn ma-btn-primary"
        disabled={isSubmitting || pin.length !== 6}
      >
        {isSubmitting ? '로그인 중...' : '로그인'}
      </button>
    </form>
  );
};
