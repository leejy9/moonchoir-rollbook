import React, { useMemo, useState } from 'react';
import { sheetsService } from '../../services/sheets';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { StepScreen } from './StepScreen';
import { PinField, PIN_LENGTH } from './PinField';
import { PrivacyConsentBox } from './PrivacyConsentBox';
import { GenderToggle } from '../common/GenderToggle';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/authFlows.css';

export interface MemberSignupRequestFormProps {
  onBackToLogin: () => void;
}

const TOTAL = 4;

export const MemberSignupRequestForm: React.FC<MemberSignupRequestFormProps> = ({
  onBackToLogin,
}) => {
  const availableParts = useMemo(() => sheetsService.getParts(), []);
  const [step, setStep] = useState(1);
  const [privacyAgreed, setPrivacyAgreed] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [selectedPart, setSelectedPart] = useState<string>(availableParts[0] || '소프라노');
  const [customPart, setCustomPart] = useState('');
  const [gender, setGender] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const digits = phone.replace(/\D/g, '');
  const resolvedPart = selectedPart === '기타' ? (customPart.trim() || '기타') : selectedPart;
  const isStep2Valid =
    name.trim() !== '' && digits.length >= 10 && digits.length <= 11 &&
    (selectedPart !== '기타' || customPart.trim() !== '');

  const goTo = (n: number, msg = '') => { setStep(n); setErrorMsg(msg); };

  const handleStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    if (privacyAgreed) goTo(2);
  };

  const handleStep2 = (e: React.FormEvent) => {
    e.preventDefault();
    if (isStep2Valid) goTo(3);
  };

  const handleStep3 = (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length === PIN_LENGTH) { setConfirmPin(''); goTo(4); }
  };

  const handleStep4 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmPin.length !== PIN_LENGTH) return;
    if (confirmPin !== pin) {
      setConfirmPin('');
      setErrorMsg('두 번 입력한 비밀번호가 일치하지 않습니다.');
      return;
    }
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const res = await sheetsService.memberRequestSignup({
        name: name.trim(),
        phone: formatPhoneNumber(digits),
        part: resolvedPart,
        ...(gender ? { gender } : {}),
        pin,
        privacyAgreed: true,
      });
      if (res.success) { goTo(5); return; }
      const code = res.code ?? '';
      if (code === 'PRIVACY_REQUIRED') { goTo(1); return; }
      if (code === 'NAME_TAKEN') {
        goTo(2, `${res.message || '같은 이름의 단원이나 신청이 이미 있습니다.'} 다른 분이라면 이름 뒤에 구분(예: 김수안B)을 붙여 신청해 주세요.`);
        return;
      }
      if (code === 'INVALID_INPUT') {
        goTo(2, res.message || '입력 내용을 확인해 주세요.'); return;
      }
      if (code === 'INVALID_PIN' || code === 'PIN_TOO_WEAK') {
        setPin(''); setConfirmPin('');
        goTo(3, res.message || '비밀번호를 다시 입력해 주세요.'); return;
      }
      if (code === 'RATE_LIMITED') {
        setErrorMsg(res.message || '잠시 후 다시 시도해 주세요.'); return;
      }
      setErrorMsg(res.message || '가입 신청 중 오류가 발생했습니다.');
    } catch {
      setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const titles = ['개인정보 수집·이용 동의', '기본 정보', '비밀번호 만들기', '비밀번호 확인', '가입 신청 완료'];

  const footer = step === 1 ? (
    <>
      <button type="submit" form="signup-step1-form" className="ma-btn ma-btn-primary" disabled={!privacyAgreed}>동의하고 계속</button>
      <button type="button" className="ma-btn ma-btn-secondary" onClick={onBackToLogin}>로그인으로 돌아가기</button>
    </>
  ) : step === 2 ? (
    <button type="submit" form="signup-step2-form" className="ma-btn ma-btn-primary" disabled={!isStep2Valid}>다음</button>
  ) : step === 3 ? (
    <button type="submit" form="signup-step3-form" className="ma-btn ma-btn-primary" disabled={pin.length !== PIN_LENGTH}>다음</button>
  ) : step === 4 ? (
    <button type="submit" form="signup-step4-form" className="ma-btn ma-btn-primary"
      disabled={confirmPin.length !== PIN_LENGTH || isSubmitting}>
      {isSubmitting ? '신청 중...' : '가입 신청'}
    </button>
  ) : (
    <button type="button" className="ma-btn ma-btn-primary" onClick={onBackToLogin}>로그인 화면으로</button>
  );

  return (
    <StepScreen step={step} total={TOTAL} title={titles[step - 1]}
      showProgress={step <= TOTAL}
      onBack={step === 2 ? () => goTo(1) : step === 3 ? () => goTo(2) : step === 4 ? () => { setConfirmPin(''); goTo(3); } : undefined}
      footer={footer}>

      {step === 1 && (
        <form id="signup-step1-form" onSubmit={handleStep1}>
          <PrivacyConsentBox id="signup-privacy" checked={privacyAgreed} onChange={setPrivacyAgreed} />
        </form>
      )}

      {step === 2 && (
        <form id="signup-step2-form" onSubmit={handleStep2} className="ma-form auth-flow-form-lg">
          <div className="ma-field">
            <label className="ma-label" htmlFor="signup-name">이름</label>
            <input id="signup-name" type="text" className="ma-input" autoComplete="name"
              placeholder="예: 박새봄" value={name}
              onChange={(e) => { setName(e.target.value); setErrorMsg(''); }} />
          </div>
          <div className="ma-field">
            <label className="ma-label" htmlFor="signup-phone">전화번호</label>
            <input id="signup-phone" type="tel" inputMode="numeric" className="ma-input"
              autoComplete="tel" placeholder="010-1234-5678" value={phone}
              onChange={(e) => { setPhone(formatPhoneNumber(e.target.value)); setErrorMsg(''); }} />
          </div>
          <div className="ma-field">
            <span className="ma-label" id="signup-part-label">파트</span>
            <div className="auth-part-grid" role="radiogroup" aria-labelledby="signup-part-label">
              {[...availableParts, '기타'].map((p) => {
                const selected = selectedPart === p;
                return (
                  <button key={p} type="button" role="radio" aria-checked={selected}
                    className={`auth-part-tile${selected ? ' is-selected' : ''}`}
                    onClick={() => { setSelectedPart(p); setErrorMsg(''); }}>{p}</button>
                );
              })}
            </div>
            {selectedPart === '기타' && (
              <input type="text" className="ma-input" placeholder="파트 이름을 직접 입력"
                aria-label="파트 직접 입력" value={customPart}
                onChange={(e) => setCustomPart(e.target.value)} />
            )}
          </div>
          <div className="ma-field">
            <span className="ma-label">
              <span>성별</span> <span className="auth-label-optional">선택</span>
            </span>
            <GenderToggle value={gender} onChange={setGender} />
          </div>
          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
        </form>
      )}

      {step === 3 && (
        <form id="signup-step3-form" onSubmit={handleStep3} className="ma-form">
          <PinField id="signup-pin" label="비밀번호" value={pin} autoComplete="new-password"
            onChange={(v) => { setPin(v); setErrorMsg(''); }} />
          <p className="auth-flow-hint">생일·같은 숫자 반복·연속 숫자·전화번호 뒷자리는 쓸 수 없습니다.</p>
          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
        </form>
      )}

      {step === 4 && (
        <form id="signup-step4-form" onSubmit={handleStep4} className="ma-form">
          <PinField id="signup-pin-confirm" label="비밀번호 다시 입력" value={confirmPin}
            autoComplete="new-password" disabled={isSubmitting}
            onChange={(v) => { setConfirmPin(v); setErrorMsg(''); }} />
          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
        </form>
      )}

      {step === 5 && (
        <p className="auth-flow-notice">
          가입 신청이 접수되었습니다. 운영진이 승인하면 이름과 비밀번호로 로그인할 수 있습니다.
        </p>
      )}
    </StepScreen>
  );
};

