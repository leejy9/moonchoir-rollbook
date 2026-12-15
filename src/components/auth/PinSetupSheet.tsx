import React, { useState } from 'react';
import type { BoundDeviceProfile } from '../../types/rollbook';
import { sheetsService } from '../../services/sheets';
import { completeMemberAuth } from '../../services/memberAuthSession';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { useSheetTransition } from '../../hooks/useSheetTransition';
import { PrivacyConsentBox } from './PrivacyConsentBox';
import { PinKeypad } from './PinKeypad';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/authScreens.css';

export interface PinSetupSheetProps {
  memberName: string;
  pinMustReset?: boolean;
  isAuthEnforced?: boolean;
  onComplete: (profile: BoundDeviceProfile) => void;
  onDismiss: () => void;
  onAlreadySet: () => void;
}

type SetupStep = 'INTRO' | 1 | 2 | 3 | 4 | 'DONE';

function isNetworkOrServerError(code?: string): boolean {
  if (!code) return false;
  return (
    code === 'NETWORK_ERROR' ||
    code === 'BACKEND_UNAVAILABLE' ||
    code.startsWith('HTTP_')
  );
}

/**
 * Plan 26c R12: 기존 단원 처음 PIN 설정 팝업 (홈 배너 교체).
 * INTRO → ① 동의 → ② 본인 확인(서버 확인 없음) → ③ 새 PIN → ④ 새 PIN 확인 → 완료
 */
export const PinSetupSheet: React.FC<PinSetupSheetProps> = ({
  memberName,
  pinMustReset = false,
  isAuthEnforced = false,
  onComplete,
  onDismiss,
  onAlreadySet,
}) => {
  const [step, setStep] = useState<SetupStep>('INTRO');
  const [privacyAgreed, setPrivacyAgreed] = useState(false);
  const [name, setName] = useState(memberName);
  const [phone, setPhone] = useState('');
  const [claimCode, setClaimCode] = useState('');
  const [showClaimCode, setShowClaimCode] = useState(pinMustReset);
  const [firstPin, setFirstPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [subHint, setSubHint] = useState('');
  const [canRetry, setCanRetry] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [completedProfile, setCompletedProfile] = useState<BoundDeviceProfile | null>(null);

  const { phaseClass, requestClose } = useSheetTransition(() => {
    if (completedProfile) {
      onComplete(completedProfile);
      return;
    }
    onDismiss();
  });

  const clearFeedback = () => {
    setErrorMsg('');
    setSubHint('');
    setCanRetry(false);
  };

  const handleIdentityNext = (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!name.trim()) {
      setErrorMsg('이름을 입력해 주세요.');
      return;
    }
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 11) {
      setErrorMsg('전화번호 10~11자리를 정확히 입력해 주세요.');
      return;
    }
    if (showClaimCode && !/^\d{6}$/.test(claimCode.trim())) {
      setErrorMsg('운영진에게 받은 6자리 인증 코드를 입력해 주세요.');
      return;
    }
    setFirstPin('');
    setConfirmPin('');
    setStep(3);
  };

  const submitPinClaim = async (pinToSubmit: string) => {
    if (isSubmitting) return;
    clearFeedback();

    const digits = phone.replace(/\D/g, '');
    setIsSubmitting(true);
    try {
      const res = await sheetsService.memberClaimPin({
        name: name.trim(),
        phone: formatPhoneNumber(digits),
        pin: pinToSubmit,
        ...(claimCode.trim() ? { claimCode: claimCode.trim() } : {}),
        privacyAgreed: true,
      });

      if (!res.success || !res.token || !res.member) {
        const code = res.code;
        if (code === 'IDENTITY_MISMATCH') {
          setStep(2);
          setErrorMsg(res.message || '이름 또는 전화번호가 맞지 않습니다.');
          setSubHint('계속 안 되면 운영진에게 문의해 주세요.');
          return;
        }
        if (code === 'PIN_TOO_WEAK') {
          setFirstPin('');
          setConfirmPin('');
          setStep(3);
          setErrorMsg(res.message || 'PIN을 다시 입력해 주세요.');
          return;
        }
        if (code === 'RATE_LIMITED') {
          setErrorMsg(res.message || '시도가 너무 많습니다. 15분 후 다시 시도해 주세요.');
          return;
        }
        if (code === 'CLAIM_CODE_REQUIRED' || code === 'CLAIM_CODE_INVALID') {
          setShowClaimCode(true);
          setStep(2);
          setErrorMsg(res.message || '인증 코드를 확인해 주세요.');
          return;
        }
        if (code === 'INVALID_PIN') {
          setFirstPin('');
          setConfirmPin('');
          setStep(3);
          setErrorMsg(res.message || 'PIN은 6자리 숫자로 입력해 주세요.');
          return;
        }
        if (code === 'INVALID_INPUT') {
          setStep(2);
          setErrorMsg(res.message || '이름과 전화번호를 정확히 입력해 주세요.');
          return;
        }
        if (code === 'PRIVACY_REQUIRED') {
          setStep(1);
          setErrorMsg(res.message || '개인정보 수집·이용에 동의해 주세요.');
          return;
        }
        if (code === 'PIN_ALREADY_SET') {
          setErrorMsg('이미 PIN이 설정되어 있습니다.');
          await sheetsService.refreshRemoteData({ force: true });
          onAlreadySet();
          requestClose();
          return;
        }
        if (isNetworkOrServerError(code)) {
          setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
          setCanRetry(true);
          return;
        }
        setErrorMsg(res.message || 'PIN 설정에 실패했습니다.');
        return;
      }

      const bound = await completeMemberAuth(res);
      if (bound) {
        setCompletedProfile(bound);
      }
      setStep('DONE');
    } catch {
      setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      setCanRetry(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmPinChange = (next: string) => {
    setConfirmPin(next);
    clearFeedback();
    if (next.length === 6) {
      if (next !== firstPin) {
        setConfirmPin('');
        setErrorMsg('두 번 입력한 PIN이 일치하지 않습니다. 다시 확인해 주세요.');
        return;
      }
      void submitPinClaim(next);
    }
  };

  return (
    <div
      className={`mc-sheet-backdrop ${phaseClass}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-setup-sheet-title"
    >
      <div className="mc-sheet-panel">
        {step === 'INTRO' && (
          <>
            <h2 id="pin-setup-sheet-title" className="pin-setup-title">PIN 로그인으로 바뀝니다</h2>
            <p className="pin-setup-body">
              {pinMustReset
                ? '운영진이 PIN을 초기화했습니다. 받은 코드를 입력해 새 PIN을 만들어 주세요.'
                : '보안을 위해 앞으로는 이름과 PIN으로 로그인합니다. 지금 PIN을 만들어 두세요.'}
            </p>
            <div className="pin-setup-actions">
              <button type="button" className="ma-btn ma-btn-primary" onClick={() => { clearFeedback(); setStep(1); }}>
                PIN 만들기
              </button>
              {!isAuthEnforced && (
                <button type="button" className="ma-btn ma-btn-secondary" onClick={requestClose}>
                  나중에
                </button>
              )}
            </div>
          </>
        )}

        {step === 1 && (
          <div className="ma-form">
            <div className="pin-setup-header"><span className="pin-setup-step-badge">1 / 4</span></div>
            <h2 id="pin-setup-sheet-title" className="pin-setup-title">개인정보 수집·이용 동의</h2>
            <PrivacyConsentBox
              checked={privacyAgreed}
              onChange={(checked) => { setPrivacyAgreed(checked); clearFeedback(); }}
              id="pin-setup-privacy-consent"
            />
            {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
            <div className="ma-btn-row">
              <button type="button" className="ma-btn ma-btn-secondary" onClick={() => setStep('INTRO')}>이전</button>
              <button
                type="button"
                className="ma-btn ma-btn-primary"
                disabled={!privacyAgreed}
                onClick={() => { clearFeedback(); setStep(2); }}
              >
                동의하고 계속
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <form onSubmit={handleIdentityNext} className="ma-form">
            <div className="pin-setup-header"><span className="pin-setup-step-badge">2 / 4</span></div>
            <h2 id="pin-setup-sheet-title" className="pin-setup-title">본인 확인</h2>
            <div className="ma-field">
              <label className="ma-label" htmlFor="pin-setup-name">이름</label>
              <input
                id="pin-setup-name"
                type="text"
                className="ma-input"
                value={name}
                onChange={(e) => { setName(e.target.value); clearFeedback(); }}
              />
            </div>
            <div className="ma-field">
              <label className="ma-label" htmlFor="pin-setup-phone">전화번호</label>
              <input
                id="pin-setup-phone"
                type="tel"
                inputMode="numeric"
                className="ma-input"
                placeholder="010-1234-5678"
                value={phone}
                onChange={(e) => { setPhone(formatPhoneNumber(e.target.value)); clearFeedback(); }}
              />
            </div>
            {showClaimCode && (
              <div className="ma-field">
                <label className="ma-label" htmlFor="pin-setup-claim-code">인증 코드</label>
                <input
                  id="pin-setup-claim-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  className="ma-input"
                  placeholder="6자리 숫자"
                  value={claimCode}
                  onChange={(e) => { setClaimCode(e.target.value.replace(/\D/g, '').slice(0, 6)); clearFeedback(); }}
                />
              </div>
            )}
            {errorMsg && (
              <div className="ma-alert ma-alert-error pin-setup-alert-stack" role="alert">
                <div>{errorMsg}</div>
                {subHint && <p className="pin-setup-sub-hint">{subHint}</p>}
              </div>
            )}
            <div className="ma-btn-row">
              <button type="button" className="ma-btn ma-btn-secondary" onClick={() => setStep(1)}>이전</button>
              <button type="submit" className="ma-btn ma-btn-primary">확인</button>
            </div>
          </form>
        )}

        {step === 3 && (
          <div className="ma-form">
            <div className="pin-setup-header"><span className="pin-setup-step-badge">3 / 4</span></div>
            <h2 id="pin-setup-sheet-title" className="pin-setup-title">새 PIN</h2>
            <PinKeypad
              value={firstPin}
              onChange={(next) => {
                setFirstPin(next);
                clearFeedback();
                if (next.length === 6) { setConfirmPin(''); setStep(4); }
              }}
              label="새 PIN 6자리"
              inputId="pin-setup-first-pin"
            />
            {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
            <div className="ma-btn-row">
              <button type="button" className="ma-btn ma-btn-secondary" onClick={() => setStep(2)}>이전</button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="ma-form">
            <div className="pin-setup-header"><span className="pin-setup-step-badge">4 / 4</span></div>
            <h2 id="pin-setup-sheet-title" className="pin-setup-title">새 PIN 확인</h2>
            <PinKeypad
              value={confirmPin}
              onChange={handleConfirmPinChange}
              label="새 PIN 한 번 더 입력"
              disabled={isSubmitting}
              inputId="pin-setup-confirm-pin"
            />
            {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
            <div className="ma-btn-row">
              <button
                type="button"
                className="ma-btn ma-btn-secondary"
                disabled={isSubmitting}
                onClick={() => { setFirstPin(''); setConfirmPin(''); clearFeedback(); setStep(3); }}
              >
                이전
              </button>
              {canRetry && (
                <button
                  type="button"
                  className="ma-btn ma-btn-primary"
                  disabled={isSubmitting}
                  onClick={() => void submitPinClaim(firstPin)}
                >
                  다시 시도
                </button>
              )}
            </div>
          </div>
        )}

        {step === 'DONE' && (
          <div className="ma-form">
            <h2 id="pin-setup-sheet-title" className="pin-setup-title">PIN 설정이 완료되었습니다.</h2>
            <div className="pin-setup-actions">
              <button type="button" className="ma-btn ma-btn-primary" onClick={requestClose}>확인</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
