import React, { useState } from 'react';
import type { BoundDeviceProfile } from '../../types/rollbook';
import { sheetsService } from '../../services/sheets';
import { completeMemberAuth } from '../../services/memberAuthSession';
import { PinField, PIN_LENGTH } from './PinField';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/authScreens.css';

export interface MemberPinLoginFormProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  /** PIN_RESET_REQUIRED 시 PIN 재설정으로 이동 (BindingModal에서 전달) */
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
  const [noticeMsg, setNoticeMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');
    setNoticeMsg('');

    const trimmedName = name.trim();
    if (!trimmedName) { setErrorMsg('이름을 입력해 주세요.'); return; }
    if (pin.length !== PIN_LENGTH) { setErrorMsg('6자리 비밀번호를 입력해 주세요.'); return; }

    setIsSubmitting(true);
    try {
      const res = await sheetsService.memberLogin({ name: trimmedName, pin });
      if (!res.success || !res.token || !res.member) {
        setPin('');
        if (res.code === 'PIN_RESET_REQUIRED') {
          if (onResetRequired) { onResetRequired(trimmedName); return; }
          setErrorMsg('운영진이 비밀번호를 초기화했습니다. 홈의 비밀번호 만들기 팝업에서 코드를 입력해 주세요.');
          return;
        }
        // 가입 신청자(명부에 아직 없음)라면 신청 상태(대기·거절)를 알려 준다.
        // 이름+가입 때 정한 비밀번호가 맞아야만 조회되므로 남의 신청 여부는 알 수 없다.
        const rosterHasName = sheetsService.getMembers().some((m) => m.name.trim() === trimmedName);
        if (res.code === 'INVALID_CREDENTIALS' && !rosterHasName) {
          const signup = await sheetsService.memberSignupStatus({ name: trimmedName, pin });
          if (signup.success) {
            if (signup.status === 'PENDING') {
              setNoticeMsg('가입 신청이 접수되어 운영진의 승인을 기다리고 있습니다. 승인되면 이 이름과 비밀번호로 로그인할 수 있습니다.');
              return;
            }
            if (signup.status === 'REJECTED') {
              const note = signup.note?.trim();
              setErrorMsg(`가입 신청이 거절되었습니다.${note ? ` 사유: ${note}` : ''} 궁금한 점은 운영진에게 문의해 주세요.`);
              return;
            }
            if (signup.status === 'APPROVED') {
              setNoticeMsg('가입이 승인되었습니다. 앱을 새로고침한 뒤 다시 로그인해 주세요.');
              return;
            }
            if (signup.status) {
              setNoticeMsg(`가입 신청 상태: ${signup.status}`);
              return;
            }
          }
        }
        setErrorMsg(res.message || '이름 또는 비밀번호가 일치하지 않습니다.');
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
        <label className="ma-label" htmlFor="pin-login-name">이름</label>
        <input id="pin-login-name" type="text" className="ma-input"
          autoComplete="username" placeholder="예: 홍길동"
          value={name} readOnly={readOnlyIdentity} disabled={readOnlyIdentity}
          onChange={(e) => { setName(e.target.value); setErrorMsg(''); setNoticeMsg(''); }} />
      </div>

      <PinField id="pin-login-pin" label="비밀번호" value={pin}
        autoComplete="current-password" disabled={isSubmitting}
        onChange={(v) => { setPin(v); setErrorMsg(''); setNoticeMsg(''); }} />

      {noticeMsg && (
        <div className="ma-alert ma-alert-info" role="status">{noticeMsg}</div>
      )}

      {errorMsg && (
        <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>
      )}

      <button type="submit" className="ma-btn ma-btn-primary"
        disabled={isSubmitting || pin.length !== PIN_LENGTH}>
        {isSubmitting ? '로그인 중...' : '로그인'}
      </button>
    </form>
  );
};
