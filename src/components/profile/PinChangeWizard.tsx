import React, { useState } from 'react';
import { setMemberSessionToken } from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import { PIN_LENGTH, PinField } from '../auth/PinField';
import { StepScreen } from '../auth/StepScreen';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/profileFlows.css';

export interface PinChangeWizardProps {
  memberToken: string;
  onBack: () => void;
  onTokenUpdated: (nextToken: string) => void;
  onPinLocked: (message: string) => void;
  onSessionExpired: (message: string) => void;
}

type WizardStep = 1 | 2 | 3 | 'DONE';

const STEP_INDEX: Record<WizardStep, number> = {
  1: 1,
  2: 2,
  3: 3,
  DONE: 4,
};

const STEP_TITLE: Record<WizardStep, string> = {
  1: '현재 PIN',
  2: '새 PIN',
  3: '새 PIN 확인',
  DONE: 'PIN이 변경되었습니다.',
};

/**
 * Plan 26d R7: PIN 변경 3단계 전체 화면 흐름(StepScreen + PinField).
 * 6자리 자동 진행 폐지. 개인정보 시트 위에 겹쳐 렌더되며 { memberToken, currentPin, newPin }만 전송한다.
 */
export const PinChangeWizard: React.FC<PinChangeWizardProps> = ({
  memberToken,
  onBack,
  onTokenUpdated,
  onPinLocked,
  onSessionExpired,
}) => {
  const [step, setStep] = useState<WizardStep>(1);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleBack = () => {
    if (isSubmitting) return;
    setErrorMsg('');
    if (step === 1 || step === 'DONE') {
      onBack();
      return;
    }
    if (step === 2) {
      setCurrentPin('');
      setNewPin('');
      setStep(1);
      return;
    }
    setNewPin('');
    setConfirmPin('');
    setStep(2);
  };

  const submitChange = async (curPin: string, nextPin: string) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const res = await sheetsService.memberUpdateProfile({
        memberToken,
        currentPin: curPin,
        newPin: nextPin,
      });

      if (!res.success) {
        const msg = res.message || 'PIN 변경에 실패했습니다.';
        if (res.code === 'MEMBER_AUTH_REQUIRED') {
          onSessionExpired(msg);
          return;
        }
        if (res.code === 'PIN_LOCKED') {
          onPinLocked(msg);
          return;
        }
        if (res.code === 'CURRENT_PIN_MISMATCH') {
          setCurrentPin('');
          setNewPin('');
          setConfirmPin('');
          setStep(1);
          setErrorMsg(msg);
          return;
        }
        if (res.code === 'PIN_TOO_WEAK' || res.code === 'INVALID_PIN') {
          setNewPin('');
          setConfirmPin('');
          setStep(2);
          setErrorMsg(msg);
          return;
        }
        setConfirmPin('');
        setErrorMsg(msg);
        return;
      }

      if (res.token) {
        setMemberSessionToken(res.token);
        onTokenUpdated(res.token);
      }
      setStep('DONE');
    } catch {
      setConfirmPin('');
      setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStep1Submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (currentPin.length !== PIN_LENGTH) return;
    setErrorMsg('');
    setNewPin('');
    setConfirmPin('');
    setStep(2);
  };

  const handleStep2Submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newPin.length !== PIN_LENGTH) return;
    setErrorMsg('');
    setConfirmPin('');
    setStep(3);
  };

  const handleStep3Submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || confirmPin.length !== PIN_LENGTH) return;
    if (confirmPin !== newPin) {
      setNewPin('');
      setConfirmPin('');
      setStep(2);
      setErrorMsg('두 번 입력한 PIN이 일치하지 않습니다. 다시 확인해 주세요.');
      return;
    }
    void submitChange(currentPin, confirmPin);
  };

  const renderFooter = () => {
    if (step === 1) {
      return (
        <button
          type="submit"
          form="pin-change-step1-form"
          className="ma-btn ma-btn-primary"
          disabled={currentPin.length !== PIN_LENGTH}
        >
          다음
        </button>
      );
    }
    if (step === 2) {
      return (
        <button
          type="submit"
          form="pin-change-step2-form"
          className="ma-btn ma-btn-primary"
          disabled={newPin.length !== PIN_LENGTH}
        >
          다음
        </button>
      );
    }
    if (step === 3) {
      return (
        <button
          type="submit"
          form="pin-change-step3-form"
          className="ma-btn ma-btn-primary"
          disabled={isSubmitting || confirmPin.length !== PIN_LENGTH}
        >
          {isSubmitting ? '변경 중...' : 'PIN 변경'}
        </button>
      );
    }
    return (
      <button type="button" className="ma-btn ma-btn-primary" onClick={onBack}>
        확인
      </button>
    );
  };

  return (
    <StepScreen
      step={STEP_INDEX[step]}
      total={3}
      title={STEP_TITLE[step]}
      onBack={step === 'DONE' ? undefined : handleBack}
      backDisabled={isSubmitting}
      showProgress={step !== 'DONE'}
      footer={renderFooter()}
    >
      {step === 1 && (
        <form id="pin-change-step1-form" onSubmit={handleStep1Submit} className="ma-form">
          <PinField
            id="pin-change-current"
            label="현재 6자리 PIN"
            value={currentPin}
            onChange={(v) => { setCurrentPin(v); setErrorMsg(''); }}
            autoComplete="current-password"
            disabled={isSubmitting}
          />
          {errorMsg && (
            <div className="ma-alert ma-alert-error" role="alert">
              {errorMsg}
            </div>
          )}
        </form>
      )}

      {step === 2 && (
        <form id="pin-change-step2-form" onSubmit={handleStep2Submit} className="ma-form">
          <PinField
            id="pin-change-new"
            label="새 6자리 PIN"
            value={newPin}
            onChange={(v) => { setNewPin(v); setErrorMsg(''); }}
            autoComplete="new-password"
            disabled={isSubmitting}
          />
          {errorMsg && (
            <div className="ma-alert ma-alert-error" role="alert">
              {errorMsg}
            </div>
          )}
        </form>
      )}

      {step === 3 && (
        <form id="pin-change-step3-form" onSubmit={handleStep3Submit} className="ma-form">
          <PinField
            id="pin-change-confirm"
            label="새 6자리 PIN 확인"
            value={confirmPin}
            onChange={(v) => { setConfirmPin(v); setErrorMsg(''); }}
            autoComplete="new-password"
            disabled={isSubmitting}
          />
          {errorMsg && (
            <div className="ma-alert ma-alert-error" role="alert">
              {errorMsg}
            </div>
          )}
        </form>
      )}

      {step === 'DONE' && (
        <p className="pin-flow-done-body">새 PIN으로 다음 로그인부터 사용할 수 있습니다.</p>
      )}
    </StepScreen>
  );
};
