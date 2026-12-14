import React, { useState } from 'react';
import {
  bindDeviceProfile,
  getBoundDeviceProfile,
  getOrCreateDeviceId,
  setMemberSessionToken,
} from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import type { BoundDeviceProfile } from '../../types/rollbook';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { PinKeypad } from './PinKeypad';
import '../../styles/v3/memberAuth.css';

export interface MemberPinLoginFormProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  onSwitchToClaim?: (prefill?: {
    name?: string;
    phone?: string;
    requireClaimCode?: boolean;
  }) => void;
  initialName?: string;
  initialPhone?: string;
  readOnlyIdentity?: boolean;
}

export const MemberPinLoginForm: React.FC<MemberPinLoginFormProps> = ({
  onSuccess,
  onSwitchToClaim,
  initialName = '',
  initialPhone = '',
  readOnlyIdentity = false,
}) => {
  const [mode, setMode] = useState<'LOGIN' | 'RESET_REQUEST'>('LOGIN');
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone ? formatPhoneNumber(initialPhone) : '');
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [resetSuccessMsg, setResetSuccessMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleLoginSubmit = async (e?: React.FormEvent, pinOverride?: string) => {
    e?.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');
    setErrorCode('');

    const trimmedName = name.trim();
    const digits = phone.replace(/\D/g, '');
    const activePin = pinOverride ?? pin;

    if (!trimmedName) {
      setErrorMsg('이름(실명)을 입력해 주세요.');
      return;
    }
    if (digits.length < 10) {
      setErrorMsg('휴대폰 전체 번호(10~11자리)를 입력해 주세요.');
      return;
    }
    if (!/^\d{6}$/.test(activePin)) {
      setErrorMsg('6자리 숫자 PIN을 입력해 주세요.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await sheetsService.memberLogin({
        name: trimmedName,
        phone: formatPhoneNumber(digits),
        pin: activePin,
      });

      if (!res.success || !res.token || !res.member) {
        setErrorCode(res.code || '');
        setErrorMsg(res.message || '로그인에 실패했습니다. 입력 정보를 확인해 주세요.');
        setPin('');
        return;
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
      const updated = getBoundDeviceProfile();
      if (updated) {
        onSuccess(updated);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');
    setResetSuccessMsg('');

    const trimmedName = name.trim();
    const digits = phone.replace(/\D/g, '');
    if (!trimmedName) {
      setErrorMsg('이름(실명)을 입력해 주세요.');
      return;
    }
    if (digits.length < 10) {
      setErrorMsg('휴대폰 전체 번호(10~11자리)를 입력해 주세요.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await sheetsService.memberRequestPinReset({
        name: trimmedName,
        phone: formatPhoneNumber(digits),
      });
      if (!res.success) {
        setErrorMsg(res.message || '초기화 요청 접수에 실패했습니다.');
        return;
      }
      setResetSuccessMsg(
        res.message || '초기화 요청이 접수되었습니다. 운영진 확인 후 일회용 코드를 안내해 드립니다.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (mode === 'RESET_REQUEST') {
    return (
      <form className="ma-stack" onSubmit={handleResetRequestSubmit}>
        <div className="ma-alert ma-alert-info">
          PIN을 잊으셨다면 이름과 전화번호를 입력해 초기화를 요청해 주세요. 운영진이 확인 후 일회용
          인증 코드를 안내해 드립니다.
        </div>

        {errorMsg && (
          <div className="ma-alert ma-alert-error" role="alert">
            {errorMsg}
          </div>
        )}

        {resetSuccessMsg && (
          <div className="ma-alert ma-alert-success" role="status">
            {resetSuccessMsg}
          </div>
        )}

        <div className="ma-field">
          <label className="ma-label" htmlFor="pin-reset-name">
            이름 (실명)
          </label>
          <input
            id="pin-reset-name"
            type="text"
            className="ma-input"
            placeholder="예: 홍길동"
            value={name}
            readOnly={readOnlyIdentity}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

        <div className="ma-field">
          <label className="ma-label" htmlFor="pin-reset-phone">
            전화번호
          </label>
          <input
            id="pin-reset-phone"
            type="tel"
            inputMode="tel"
            className="ma-input"
            placeholder="010-0000-0000"
            value={phone}
            maxLength={13}
            onChange={(e) => setPhone(formatPhoneNumber(e.target.value))}
            required
          />
        </div>

        <button type="submit" className="ma-btn ma-btn-primary" disabled={isSubmitting}>
          {isSubmitting ? '요청 전송 중...' : 'PIN 초기화 요청 보내기'}
        </button>

        <button
          type="button"
          className="ma-btn ma-btn-link"
          onClick={() => {
            setMode('LOGIN');
            setErrorMsg('');
            setResetSuccessMsg('');
          }}
        >
          PIN 로그인으로 돌아가기
        </button>
      </form>
    );
  }

  return (
    <form className="ma-stack" onSubmit={handleLoginSubmit}>
      {errorMsg && (
        <div className="ma-alert ma-alert-error" role="alert">
          <div className="ma-stack-sm" style={{ width: '100%' }}>
            <span>{errorMsg}</span>
            {errorCode === 'PIN_RESET_REQUIRED' && onSwitchToClaim && (
              <button
                type="button"
                className="ma-btn ma-btn-secondary"
                onClick={() =>
                  onSwitchToClaim({
                    name: name.trim(),
                    phone,
                    requireClaimCode: true,
                  })
                }
              >
                새 PIN 만들기로 이동
              </button>
            )}
          </div>
        </div>
      )}

      <div className="ma-field">
        <label className="ma-label" htmlFor="pin-login-name">
          이름 (실명)
        </label>
        <input
          id="pin-login-name"
          type="text"
          className="ma-input"
          placeholder="예: 홍길동"
          value={name}
          readOnly={readOnlyIdentity}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </div>

      <div className="ma-field">
        <label className="ma-label" htmlFor="pin-login-phone">
          전화번호
        </label>
        <input
          id="pin-login-phone"
          type="tel"
          inputMode="tel"
          className="ma-input"
          placeholder="010-0000-0000"
          value={phone}
          maxLength={13}
          onChange={(e) => setPhone(formatPhoneNumber(e.target.value))}
          required
        />
      </div>

      <PinKeypad
        value={pin}
        onChange={setPin}
        disabled={isSubmitting}
        label="6자리 PIN 입력"
        inputId="pin-login-keypad"
      />

      <button
        type="submit"
        className="ma-btn ma-btn-primary"
        disabled={isSubmitting || pin.length < 6}
      >
        {isSubmitting ? '로그인 중...' : 'PIN으로 로그인'}
      </button>

      <button
        type="button"
        className="ma-btn ma-btn-link"
        onClick={() => {
          setMode('RESET_REQUEST');
          setErrorMsg('');
          setErrorCode('');
        }}
      >
        PIN을 잊었어요 (초기화 요청)
      </button>
    </form>
  );
};
