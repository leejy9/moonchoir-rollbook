import React, { useState } from 'react';
import type { BoundDeviceProfile } from '../../types/rollbook';
import { sheetsService } from '../../services/sheets';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { MemberClaimPinForm } from './MemberClaimPinForm';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/authScreens.css';

export interface PinResetFormProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  onBackToLogin: () => void;
  initialStep?: 1 | 2;
  initialName?: string;
}

/**
 * Plan 26c R10-1: PIN 재설정 2단계 화면
 * ① 재설정 요청 (이름·전화번호 → fn_member_request_pin_reset)
 * ② 코드 입력 (MemberClaimPinForm 재사용, requireClaimCode=true, R18-1 공용 성공 처리)
 */
export const PinResetForm: React.FC<PinResetFormProps> = ({
  onSuccess,
  onBackToLogin,
  initialStep = 1,
  initialName = '',
}) => {
  const [step, setStep] = useState<1 | 2>(initialStep);
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');
    setSuccessMsg('');

    const trimmedName = name.trim();
    const digits = phone.replace(/\D/g, '');
    if (!trimmedName || digits.length < 10 || digits.length > 11) {
      setErrorMsg('이름과 전화번호(10~11자리)를 정확히 입력해 주세요.');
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
      setSuccessMsg(
        res.message || '초기화 요청이 접수되었습니다. 운영진 확인 후 안내해 드립니다.'
      );
    } catch {
      setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="ma-form">
      <div className="pin-reset-steps" role="tablist" aria-label="PIN 재설정 단계">
        <button
          type="button"
          role="tab"
          aria-selected={step === 1}
          className={`pin-reset-step-pill${step === 1 ? ' is-active' : ''}`}
          onClick={() => {
            setStep(1);
            setErrorMsg('');
          }}
        >
          ① 재설정 요청
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={step === 2}
          className={`pin-reset-step-pill${step === 2 ? ' is-active' : ''}`}
          onClick={() => {
            setStep(2);
            setErrorMsg('');
          }}
        >
          ② 코드 입력
        </button>
      </div>

      {step === 1 ? (
        <form onSubmit={handleRequestSubmit} className="ma-form">
          <div className="ma-field">
            <label className="ma-label" htmlFor="pin-reset-name">
              이름
            </label>
            <input
              id="pin-reset-name"
              type="text"
              className="ma-input"
              placeholder="예: 홍길동"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setErrorMsg('');
              }}
            />
          </div>

          <div className="ma-field">
            <label className="ma-label" htmlFor="pin-reset-phone">
              전화번호
            </label>
            <input
              id="pin-reset-phone"
              type="tel"
              inputMode="numeric"
              className="ma-input"
              placeholder="010-1234-5678"
              value={phone}
              onChange={(e) => {
                setPhone(formatPhoneNumber(e.target.value));
                setErrorMsg('');
              }}
            />
          </div>

          {errorMsg && (
            <div className="ma-alert ma-alert-error" role="alert">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="ma-alert ma-alert-success" role="status">
              {successMsg}
            </div>
          )}

          <button type="submit" className="ma-btn ma-btn-primary" disabled={isSubmitting}>
            {isSubmitting ? '요청 중...' : '재설정 요청'}
          </button>

          <button
            type="button"
            className="ma-btn ma-btn-link"
            onClick={() => {
              setStep(2);
              setErrorMsg('');
            }}
          >
            운영진에게 코드를 받았어요
          </button>
        </form>
      ) : (
        <MemberClaimPinForm
          initialName={name}
          initialPhone={phone}
          requireClaimCode={true}
          submitLabel="PIN 설정 완료"
          onSuccess={onSuccess}
        />
      )}

      <button type="button" className="ma-btn ma-btn-secondary" onClick={onBackToLogin}>
        로그인으로 돌아가기
      </button>
    </div>
  );
};
