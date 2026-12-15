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
import { PrivacyConsentBox } from './PrivacyConsentBox';
import '../../styles/v3/memberAuth.css';

export interface MemberClaimPinFormProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  initialName?: string;
  initialPhone?: string;
  readOnlyName?: boolean;
  requireClaimCode?: boolean;
  onCancel?: () => void;
}

export const MemberClaimPinForm: React.FC<MemberClaimPinFormProps> = ({
  onSuccess,
  initialName = '',
  initialPhone = '',
  readOnlyName = false,
  requireClaimCode = false,
  onCancel,
}) => {
  const claimMode = sheetsService.getConfig().memberClaimMode;
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone ? formatPhoneNumber(initialPhone) : '');
  const [claimCode, setClaimCode] = useState('');
  const [showClaimCode, setShowClaimCode] = useState(
    requireClaimCode || claimMode === 'code_only'
  );
  const [pinStep, setPinStep] = useState<'FIRST' | 'CONFIRM'>('FIRST');
  const [firstPin, setFirstPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [privacyAgreed, setPrivacyAgreed] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleFirstPinComplete = (completedPin: string) => {
    setErrorMsg('');
    setFirstPin(completedPin);
    setConfirmPin('');
    setPinStep('CONFIRM');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');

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
    if (showClaimCode && !/^\d{6}$/.test(claimCode.trim())) {
      setErrorMsg('운영진에게 받은 6자리 일회용 인증 코드를 입력해 주세요.');
      return;
    }
    if (!/^\d{6}$/.test(firstPin)) {
      setErrorMsg('새 PIN 6자리를 먼저 입력해 주세요.');
      return;
    }
    if (firstPin !== confirmPin) {
      setErrorMsg('두 번 입력한 PIN이 일치하지 않습니다. 다시 확인해 주세요.');
      setConfirmPin('');
      return;
    }
    if (!privacyAgreed) {
      setErrorMsg('개인정보 수집 및 이용에 동의해 주세요.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await sheetsService.memberClaimPin({
        name: trimmedName,
        phone: formatPhoneNumber(digits),
        pin: firstPin,
        ...(claimCode.trim() ? { claimCode: claimCode.trim() } : {}),
        privacyAgreed: true,
      });

      if (!res.success || !res.token || !res.member) {
        if (res.code === 'CLAIM_CODE_REQUIRED') {
          setShowClaimCode(true);
        }
        if (res.code === 'PIN_TOO_WEAK') {
          setFirstPin('');
          setConfirmPin('');
          setPinStep('FIRST');
          setErrorMsg(res.message || 'PIN을 다시 입력해 주세요.');
          return;
        }
        setErrorMsg(res.message || 'PIN 설정에 실패했습니다. 입력 정보를 확인해 주세요.');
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
      sheetsService.getMembers(true);

      const updated = getBoundDeviceProfile();
      if (updated) {
        onSuccess(updated);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form className="ma-stack" onSubmit={handleSubmit}>
      {errorMsg && (
        <div className="ma-alert ma-alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      <div className="ma-field">
        <label className="ma-label" htmlFor="claim-pin-name">
          이름 (실명)
        </label>
        <input
          id="claim-pin-name"
          type="text"
          className="ma-input"
          placeholder="예: 홍길동"
          value={name}
          readOnly={readOnlyName}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </div>

      <div className="ma-field">
        <label className="ma-label" htmlFor="claim-pin-phone">
          전화번호
        </label>
        <input
          id="claim-pin-phone"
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

      {showClaimCode ? (
        <div className="ma-field">
          <label className="ma-label" htmlFor="claim-code-input">
            일회용 인증 코드 (6자리)
          </label>
          <input
            id="claim-code-input"
            type="text"
            inputMode="numeric"
            maxLength={6}
            className="ma-input ma-input-code"
            placeholder="000000"
            value={claimCode}
            onChange={(e) => setClaimCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            required
          />
          <span className="ma-hint">운영진에게 전달받은 6자리 숫자 코드를 입력해 주세요.</span>
        </div>
      ) : (
        <button
          type="button"
          className="ma-btn ma-btn-link"
          onClick={() => setShowClaimCode(true)}
        >
          운영진에게 받은 일회용 인증 코드가 있어요
        </button>
      )}

      {pinStep === 'FIRST' ? (
        <PinKeypad
          value={firstPin}
          onChange={setFirstPin}
          onComplete={handleFirstPinComplete}
          disabled={isSubmitting}
          label="새 6자리 PIN 입력"
          inputId="claim-pin-first"
        />
      ) : (
        <div className="ma-stack-sm">
          <PinKeypad
            value={confirmPin}
            onChange={setConfirmPin}
            disabled={isSubmitting}
            label="새 6자리 PIN 다시 입력 (확인)"
            inputId="claim-pin-confirm"
          />
          <button
            type="button"
            className="ma-btn ma-btn-link"
            onClick={() => {
              setPinStep('FIRST');
              setFirstPin('');
              setConfirmPin('');
              setErrorMsg('');
            }}
          >
            PIN 처음부터 다시 입력
          </button>
        </div>
      )}

      <PrivacyConsentBox
        checked={privacyAgreed}
        onChange={setPrivacyAgreed}
        disabled={isSubmitting}
        id="claim-privacy-consent"
      />

      <div className="ma-btn-row">
        {onCancel && (
          <button
            type="button"
            className="ma-btn ma-btn-secondary"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            취소
          </button>
        )}
        <button
          type="submit"
          className="ma-btn ma-btn-primary"
          disabled={
            isSubmitting ||
            !privacyAgreed ||
            pinStep !== 'CONFIRM' ||
            confirmPin.length < 6
          }
        >
          {isSubmitting ? 'PIN 저장 중...' : 'PIN 설정 완료'}
        </button>
      </div>
    </form>
  );
};
