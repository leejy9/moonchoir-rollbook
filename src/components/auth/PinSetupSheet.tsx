import React, { useState } from 'react';
import type { BoundDeviceProfile } from '../../types/rollbook';
import { sheetsService } from '../../services/sheets';
import { completeMemberAuth } from '../../services/memberAuthSession';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { PIN_LENGTH } from './PinField';
import { StepScreen } from './StepScreen';
import {
  PinSetupConsentContent,
  PinSetupIdentityContent,
  PinSetupIntroContent,
  PinSetupPinStepContent,
} from './pinSetup/PinSetupSteps';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/profileFlows.css';

export interface PinSetupSheetProps {
  memberName: string;
  pinMustReset?: boolean;
  isAuthEnforced?: boolean;
  onComplete: (profile: BoundDeviceProfile) => void;
  onDismiss: () => void;
  onAlreadySet: () => void;
}

type SetupStep = 'INTRO' | 1 | 2 | 3 | 4 | 'DONE';

const STEP_INDEX: Record<SetupStep, number> = {
  INTRO: 0,
  1: 1,
  2: 2,
  3: 3,
  4: 4,
  DONE: 5,
};

const STEP_TITLE: Record<SetupStep, string> = {
  INTRO: '비밀번호 로그인으로 바뀝니다',
  1: '개인정보 수집·이용 동의',
  2: '본인 확인',
  3: '새 비밀번호',
  4: '새 비밀번호 확인',
  DONE: '비밀번호 설정이 완료되었습니다.',
};

function isNetworkOrServerError(code?: string): boolean {
  if (!code) return false;
  return (
    code === 'NETWORK_ERROR' ||
    code === 'BACKEND_UNAVAILABLE' ||
    code.startsWith('HTTP_')
  );
}

/**
 * Plan 26d R6/R9: 기존 단원 처음 PIN 설정 전체 화면 단계 흐름(StepScreen).
 * App.tsx가 !isAnyOverlayOpen으로 띄우므로 반드시 blockOverlay={false}를 넘긴다.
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

  const handlePinNext = (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (firstPin.length !== PIN_LENGTH) {
      setErrorMsg('비밀번호는 6자리 숫자로 입력해 주세요.');
      return;
    }
    setConfirmPin('');
    setStep(4);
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
          setErrorMsg(res.message || '비밀번호를 다시 입력해 주세요.');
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
          setErrorMsg(res.message || '비밀번호는 6자리 숫자로 입력해 주세요.');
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
          setErrorMsg('이미 비밀번호가 설정되어 있습니다.');
          await sheetsService.refreshRemoteData({ force: true });
          onAlreadySet();
          return;
        }
        if (isNetworkOrServerError(code)) {
          setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
          setCanRetry(true);
          return;
        }
        setErrorMsg(res.message || '비밀번호 설정에 실패했습니다.');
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

  const handleConfirmSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (confirmPin.length !== PIN_LENGTH) return;
    if (confirmPin !== firstPin) {
      setConfirmPin('');
      setErrorMsg('두 번 입력한 비밀번호가 일치하지 않습니다. 다시 확인해 주세요.');
      return;
    }
    void submitPinClaim(confirmPin);
  };

  const handleBack =
    step === 1
      ? () => { clearFeedback(); setStep('INTRO'); }
      : step === 2
        ? () => { clearFeedback(); setStep(1); }
        : step === 3
          ? () => { clearFeedback(); setStep(2); }
          : step === 4
            ? () => { setFirstPin(''); setConfirmPin(''); clearFeedback(); setStep(3); }
            : undefined;

  const renderFooter = () => {
    if (step === 'INTRO') {
      return (
        <>
          <button
            type="button"
            className="ma-btn ma-btn-primary"
            onClick={() => { clearFeedback(); setStep(1); }}
          >
            비밀번호 만들기
          </button>
          {!isAuthEnforced && (
            <button type="button" className="ma-btn ma-btn-secondary" onClick={onDismiss}>
              나중에
            </button>
          )}
        </>
      );
    }
    if (step === 1) {
      return (
        <button
          type="button"
          className="ma-btn ma-btn-primary"
          disabled={!privacyAgreed}
          onClick={() => { clearFeedback(); setStep(2); }}
        >
          동의하고 계속
        </button>
      );
    }
    if (step === 2) {
      return (
        <button type="submit" form="pin-setup-identity-form" className="ma-btn ma-btn-primary">
          다음
        </button>
      );
    }
    if (step === 3) {
      return (
        <button
          type="submit"
          form="pin-setup-pin-form"
          className="ma-btn ma-btn-primary"
          disabled={firstPin.length !== PIN_LENGTH}
        >
          다음
        </button>
      );
    }
    if (step === 4) {
      return (
        <button
          type="submit"
          form="pin-setup-confirm-form"
          className="ma-btn ma-btn-primary"
          disabled={isSubmitting || confirmPin.length !== PIN_LENGTH}
        >
          {isSubmitting ? '설정 중...' : canRetry ? '다시 시도' : '비밀번호 설정 완료'}
        </button>
      );
    }
    return (
      <button
        type="button"
        className="ma-btn ma-btn-primary"
        onClick={() => {
          if (completedProfile) onComplete(completedProfile);
          else onDismiss();
        }}
      >
        확인
      </button>
    );
  };

  return (
    <StepScreen
      step={STEP_INDEX[step]}
      total={4}
      title={STEP_TITLE[step]}
      onBack={handleBack}
      backDisabled={isSubmitting}
      showProgress={step !== 'INTRO' && step !== 'DONE'}
      blockOverlay={false}
      footer={renderFooter()}
    >
      {step === 'INTRO' && <PinSetupIntroContent pinMustReset={pinMustReset} />}

      {step === 1 && (
        <PinSetupConsentContent
          checked={privacyAgreed}
          errorMsg={errorMsg}
          onChange={(checked) => { setPrivacyAgreed(checked); clearFeedback(); }}
        />
      )}

      {step === 2 && (
        <PinSetupIdentityContent
          formId="pin-setup-identity-form"
          name={name}
          phone={phone}
          claimCode={claimCode}
          showClaimCode={showClaimCode}
          errorMsg={errorMsg}
          subHint={subHint}
          onNameChange={(v) => { setName(v); clearFeedback(); }}
          onPhoneChange={(v) => { setPhone(v); clearFeedback(); }}
          onClaimCodeChange={(v) => { setClaimCode(v); clearFeedback(); }}
          onSubmit={handleIdentityNext}
        />
      )}

      {step === 3 && (
        <PinSetupPinStepContent
          formId="pin-setup-pin-form"
          inputId="pin-setup-first-pin"
          label="새 비밀번호"
          value={firstPin}
          errorMsg={errorMsg}
          onChange={(v) => { setFirstPin(v); clearFeedback(); }}
          onSubmit={handlePinNext}
        />
      )}

      {step === 4 && (
        <PinSetupPinStepContent
          formId="pin-setup-confirm-form"
          inputId="pin-setup-confirm-pin"
          label="새 비밀번호 한 번 더 입력"
          value={confirmPin}
          disabled={isSubmitting}
          errorMsg={errorMsg}
          onChange={(v) => { setConfirmPin(v); clearFeedback(); }}
          onSubmit={handleConfirmSubmit}
        />
      )}

      {step === 'DONE' && (
        <p className="pin-flow-done-body">앞으로는 이름과 새 비밀번호로 로그인할 수 있습니다.</p>
      )}
    </StepScreen>
  );
};
