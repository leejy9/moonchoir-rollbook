import React, { useState } from 'react';
import { setMemberSessionToken } from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import { PinKeypad } from '../auth/PinKeypad';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/profileSheet.css';

export interface PinChangeWizardProps {
  memberToken: string;
  onBack: () => void;
  onTokenUpdated: (nextToken: string) => void;
  onPinLocked: (message: string) => void;
  onSessionExpired: (message: string) => void;
}

type WizardStep = 1 | 2 | 3 | 'DONE';

const STEP_TITLE: Record<1 | 2 | 3, string> = {
  1: '현재 PIN',
  2: '새 PIN',
  3: '새 PIN 확인',
};

/**
 * Plan 26c R15-1: PIN 변경 3단계 위저드 (한 번에 키패드 하나씩, 6자리 자동 진행).
 * 개인정보 저장과 분리되어 { memberToken, currentPin, newPin }만 전송한다.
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

  const handleCurrentPinChange = (val: string) => {
    setCurrentPin(val);
    setErrorMsg('');
    if (val.length === 6) {
      setNewPin('');
      setConfirmPin('');
      setStep(2);
    }
  };

  const handleNewPinChange = (val: string) => {
    setNewPin(val);
    setErrorMsg('');
    if (val.length === 6) {
      setConfirmPin('');
      setStep(3);
    }
  };

  const handleConfirmPinChange = (val: string) => {
    setConfirmPin(val);
    setErrorMsg('');
    if (val.length === 6) {
      if (val !== newPin) {
        setNewPin('');
        setConfirmPin('');
        setStep(2);
        setErrorMsg('두 번 입력한 PIN이 일치하지 않습니다. 다시 확인해 주세요.');
        return;
      }
      void submitChange(currentPin, val);
    }
  };

  if (step === 'DONE') {
    return (
      <div className="pin-change-wizard">
        <h3 className="pin-change-title">PIN이 변경되었습니다.</h3>
        <button type="button" className="ma-btn ma-btn-primary" onClick={onBack}>
          확인
        </button>
      </div>
    );
  }

  return (
    <div className="pin-change-wizard">
      <div className="pin-change-header">
        <button
          type="button"
          className="pin-change-back-btn"
          onClick={handleBack}
          disabled={isSubmitting}
        >
          뒤로
        </button>
        <span className="pin-change-progress">{step}/3</span>
      </div>

      <h3 className="pin-change-title">{STEP_TITLE[step]}</h3>

      {errorMsg && (
        <div className="ma-alert ma-alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      {step === 1 && (
        <PinKeypad
          value={currentPin}
          onChange={handleCurrentPinChange}
          label="현재 6자리 PIN"
          inputId="pin-change-current"
          disabled={isSubmitting}
        />
      )}

      {step === 2 && (
        <PinKeypad
          value={newPin}
          onChange={handleNewPinChange}
          label="새 6자리 PIN"
          inputId="pin-change-new"
          disabled={isSubmitting}
        />
      )}

      {step === 3 && (
        <PinKeypad
          value={confirmPin}
          onChange={handleConfirmPinChange}
          label="새 6자리 PIN 확인"
          inputId="pin-change-confirm"
          disabled={isSubmitting}
        />
      )}
    </div>
  );
};
