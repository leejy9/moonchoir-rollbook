import React, { useState } from 'react';
import type { BoundDeviceProfile } from '../../types/rollbook';
import { sheetsService } from '../../services/sheets';
import { completeMemberAuth } from '../../services/memberAuthSession';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { StepScreen } from './StepScreen';
import { PinField, PIN_LENGTH } from './PinField';
import { PrivacyConsentBox } from './PrivacyConsentBox';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/authFlows.css';

export interface PinResetFormProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  onBackToLogin: () => void;
  initialName?: string;
}

const TOTAL = 6;

export const PinResetForm: React.FC<PinResetFormProps> = ({
  onSuccess,
  onBackToLogin,
  initialName = '',
}) => {
  const [step, setStep] = useState(1);
  const [privacyAgreed, setPrivacyAgreed] = useState(false);
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState('');
  const [claimCode, setClaimCode] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const digits = phone.replace(/\D/g, '');
  const isIdentityValid = name.trim() !== '' && digits.length >= 10 && digits.length <= 11;

  const goTo = (n: number, msg = '') => { setStep(n); setErrorMsg(msg); };

  const handleConsent = (e: React.FormEvent) => {
    e.preventDefault();
    if (privacyAgreed) goTo(2);
  };

  const handleRequest = async () => {
    if (!isIdentityValid || isSubmitting) return;
    setIsSubmitting(true); setErrorMsg('');
    try {
      const res = await sheetsService.memberRequestPinReset({
        name: name.trim(), phone: formatPhoneNumber(digits),
      });
      if (res.success) { goTo(3); return; }
      if (res.code === 'RATE_LIMITED') {
        setErrorMsg(res.message || '잠시 후 다시 시도해 주세요.'); return;
      }
      setErrorMsg(res.message || '요청 중 오류가 발생했습니다.');
    } catch {
      setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally { setIsSubmitting(false); }
  };

  const handleStep6 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmPin !== pin) {
      setConfirmPin('');
      setErrorMsg('두 번 입력한 비밀번호가 일치하지 않습니다.');
      return;
    }
    if (isSubmitting) return;
    setIsSubmitting(true); setErrorMsg('');
    try {
      const res = await sheetsService.memberClaimPin({
        name: name.trim(), phone: formatPhoneNumber(digits),
        pin, claimCode, privacyAgreed: true,
      });
      if (res.success && res.token && res.member) {
        const bound = await completeMemberAuth(res);
        if (bound) onSuccess(bound);
        return;
      }
      const code = res.code ?? '';
      if (code === 'IDENTITY_MISMATCH') {
        goTo(2, '이름 또는 전화번호가 맞지 않습니다. 계속 안 되면 운영진에게 문의해 주세요.'); return;
      }
      if (code === 'CLAIM_CODE_REQUIRED' || code === 'CLAIM_CODE_INVALID') {
        setClaimCode('');
        goTo(4, res.message || '인증 코드를 확인해 주세요.'); return;
      }
      if (code === 'PIN_TOO_WEAK' || code === 'INVALID_PIN') {
        setPin(''); setConfirmPin('');
        goTo(5, res.message || '비밀번호를 다시 입력해 주세요.'); return;
      }
      if (code === 'PRIVACY_REQUIRED') {
        goTo(1, res.message || '개인정보 수집·이용에 동의해 주세요.'); return;
      }
      setErrorMsg(res.message || '오류가 발생했습니다.');
    } catch {
      setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally { setIsSubmitting(false); }
  };

  const titles = ['개인정보 수집·이용 동의', '본인 확인', '요청이 전달되었습니다', '인증 코드', '새 비밀번호', '새 비밀번호 확인'];

  const backFn = step === 2 ? () => goTo(1)
    : step === 3 ? () => goTo(2)
    : step === 4 ? () => goTo(2)
    : step === 5 ? () => goTo(4)
    : step === 6 ? () => { setConfirmPin(''); goTo(5); }
    : undefined;

  const footer = step === 1 ? (
    <>
      <button type="submit" form="reset-step1-form" className="ma-btn ma-btn-primary" disabled={!privacyAgreed}>동의하고 계속</button>
      <button type="button" className="ma-btn ma-btn-secondary" onClick={onBackToLogin}>로그인으로 돌아가기</button>
    </>
  ) : step === 2 ? (
    <>
      <button type="button" className="ma-btn ma-btn-primary" disabled={!isIdentityValid || isSubmitting}
        onClick={handleRequest}>{isSubmitting ? '요청 중...' : '재설정 요청하기'}</button>
      <button type="button" className="ma-btn ma-btn-secondary" disabled={!isIdentityValid}
        onClick={() => goTo(4)}>이미 코드를 받았어요</button>
    </>
  ) : step === 3 ? (
    <>
      <button type="button" className="ma-btn ma-btn-primary" onClick={() => goTo(4)}>코드 입력하러 가기</button>
      <button type="button" className="ma-btn ma-btn-secondary" onClick={onBackToLogin}>로그인으로</button>
    </>
  ) : step === 4 ? (
    <button type="submit" form="reset-step4-form" className="ma-btn ma-btn-primary" disabled={claimCode.length !== 6}>다음</button>
  ) : step === 5 ? (
    <button type="submit" form="reset-step5-form" className="ma-btn ma-btn-primary" disabled={pin.length !== PIN_LENGTH}>다음</button>
  ) : (
    <button type="submit" form="reset-step6-form" className="ma-btn ma-btn-primary"
      disabled={confirmPin.length !== PIN_LENGTH || isSubmitting}>
      {isSubmitting ? '처리 중...' : '비밀번호 설정 완료'}
    </button>
  );

  return (
    <StepScreen step={step} total={TOTAL} title={titles[step - 1]}
      showProgress={step !== 3}
      onBack={backFn} backDisabled={isSubmitting} footer={footer}>

      {step === 1 && (
        <form id="reset-step1-form" onSubmit={handleConsent}>
          <PrivacyConsentBox id="reset-privacy" checked={privacyAgreed} onChange={setPrivacyAgreed} />
        </form>
      )}

      {step === 2 && (
        <div className="ma-form">
          <div className="ma-field">
            <label className="ma-label" htmlFor="pin-reset-name">이름</label>
            <input id="pin-reset-name" type="text" className="ma-input" placeholder="예: 홍길동"
              value={name} onChange={(e) => { setName(e.target.value); setErrorMsg(''); }} />
          </div>
          <div className="ma-field">
            <label className="ma-label" htmlFor="pin-reset-phone">전화번호</label>
            <input id="pin-reset-phone" type="tel" inputMode="numeric" className="ma-input"
              placeholder="010-1234-5678" value={phone}
              onChange={(e) => { setPhone(formatPhoneNumber(e.target.value)); setErrorMsg(''); }} />
          </div>
          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
        </div>
      )}

      {step === 3 && (
        <p className="auth-flow-sent-notice">
          운영진에게 요청이 전달되었습니다. 코드를 받으면 이어서 진행해 주세요.
        </p>
      )}

      {step === 4 && (
        <form id="reset-step4-form" onSubmit={(e) => { e.preventDefault(); if (claimCode.length === 6) goTo(5); }} className="ma-form">
          <div className="ma-field">
            <label className="ma-label" htmlFor="reset-claim-code">인증 코드 6자리</label>
            <input id="reset-claim-code" type="text" inputMode="numeric" maxLength={6}
              autoComplete="one-time-code" className="ma-input auth-flow-code-input"
              placeholder="000000" value={claimCode}
              onChange={(e) => { setClaimCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setErrorMsg(''); }} />
          </div>
          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
        </form>
      )}

      {step === 5 && (
        <form id="reset-step5-form" onSubmit={(e) => { e.preventDefault(); if (pin.length === PIN_LENGTH) { setConfirmPin(''); goTo(6); } }} className="ma-form">
          <PinField id="reset-new-pin" label="새 비밀번호" value={pin} autoComplete="new-password"
            onChange={(v) => { setPin(v); setErrorMsg(''); }} />
          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
        </form>
      )}

      {step === 6 && (
        <form id="reset-step6-form" onSubmit={handleStep6} className="ma-form">
          <PinField id="reset-confirm-pin" label="새 비밀번호 확인" value={confirmPin}
            autoComplete="new-password" disabled={isSubmitting}
            onChange={(v) => { setConfirmPin(v); setErrorMsg(''); }} />
          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
        </form>
      )}
    </StepScreen>
  );
};
