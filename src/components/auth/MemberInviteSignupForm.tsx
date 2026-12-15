import React, { useMemo, useState } from 'react';
import type { BoundDeviceProfile, PartType } from '../../types/rollbook';
import { sheetsService } from '../../services/sheets';
import { completeMemberAuth } from '../../services/memberAuthSession';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { GenderToggle } from '../common/GenderToggle';
import { PinKeypad } from './PinKeypad';
import { PrivacyConsentBox } from './PrivacyConsentBox';
import '../../styles/v3/memberAuth.css';

export interface MemberInviteSignupFormProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  onBackToLogin?: () => void;
}

export const MemberInviteSignupForm: React.FC<MemberInviteSignupFormProps> = ({
  onSuccess,
  onBackToLogin,
}) => {
  const availableParts = useMemo(() => sheetsService.getParts(), []);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [inviteCode, setInviteCode] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [selectedPart, setSelectedPart] = useState<string>(availableParts[0] || '소프라노');
  const [customPart, setCustomPart] = useState('');
  const [gender, setGender] = useState<string>('');
  const [pinPhase, setPinPhase] = useState<'FIRST' | 'CONFIRM'>('FIRST');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [privacyAgreed, setPrivacyAgreed] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resolvedPart: PartType =
    selectedPart === '기타' ? (customPart.trim() || '기타') : (selectedPart as PartType);

  const handleStep1Next = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const clean = inviteCode.trim().toUpperCase().replace(/\s+/g, '');
    if (clean.length < 4) {
      setErrorMsg('운영진에게 받은 초대 코드를 입력해 주세요.');
      return;
    }
    setInviteCode(clean);
    setStep(2);
  };

  const handleStep2Next = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!name.trim()) return setErrorMsg('이름을 입력해 주세요.');
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 11) {
      return setErrorMsg('전화번호 10~11자리를 정확히 입력해 주세요.');
    }
    if (selectedPart === '기타' && !customPart.trim()) {
      return setErrorMsg('파트를 직접 입력해 주세요.');
    }
    if (!/^\d{6}$/.test(pin) || !/^\d{6}$/.test(confirmPin)) {
      return setErrorMsg('6자리 PIN을 두 번 입력해 주세요.');
    }
    if (pin !== confirmPin) {
      setConfirmPin('');
      return setErrorMsg('두 번 입력한 PIN이 일치하지 않습니다. 다시 확인해 주세요.');
    }
    setStep(3);
  };

  const handleFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');
    if (!privacyAgreed) return setErrorMsg('개인정보 수집 및 이용에 동의해 주세요.');

    const digits = phone.replace(/\D/g, '');
    setIsSubmitting(true);
    try {
      const res = await sheetsService.memberSignupWithInvite({
        inviteCode: inviteCode.trim().toUpperCase(),
        name: name.trim(),
        phone: formatPhoneNumber(digits),
        part: resolvedPart,
        ...(gender ? { gender } : {}),
        pin,
        privacyAgreed: true,
      });

      if (!res.success || !res.token || !res.member) {
        if (res.code === 'PIN_TOO_WEAK') {
          setPin('');
          setConfirmPin('');
          setPinPhase('FIRST');
          setStep(2);
          setErrorMsg(res.message || 'PIN을 다시 입력해 주세요.');
          return;
        }
        setErrorMsg(res.message || '신규 가입에 실패했습니다. 입력 내용을 확인해 주세요.');
        return;
      }

      const bound = await completeMemberAuth(res);
      if (bound) onSuccess(bound);
    } catch {
      setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="ma-form">
      <div className="ma-stepper" aria-label="신규 가입 단계">
        {[1, 2, 3].map((idx) => (
          <div
            key={idx}
            className={`ma-step-pill${step === idx ? ' is-current' : step > idx ? ' is-done' : ''}`}
          >
            {idx === 1 ? '1. 초대 코드' : idx === 2 ? '2. 정보 · PIN' : '3. 동의'}
          </div>
        ))}
      </div>

      {step === 1 && (
        <form onSubmit={handleStep1Next} className="ma-form">
          <div className="ma-field">
            <label className="ma-label" htmlFor="invite-code-input">
              초대 코드
            </label>
            <input
              id="invite-code-input"
              type="text"
              className="ma-input"
              placeholder="예: K7M3P9Q2"
              value={inviteCode}
              autoCapitalize="characters"
              onChange={(e) => {
                setInviteCode(e.target.value.toUpperCase());
                setErrorMsg('');
              }}
            />
            <span className="ma-hint">운영진에게 받은 초대 코드를 입력해 주세요.</span>
          </div>
          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
          <button type="submit" className="ma-btn ma-btn-primary">다음</button>
          {onBackToLogin && (
            <button type="button" className="ma-btn ma-btn-secondary" onClick={onBackToLogin}>
              로그인으로 돌아가기
            </button>
          )}
        </form>
      )}

      {step === 2 && (
        <form onSubmit={handleStep2Next} className="ma-form">
          <div className="ma-field">
            <label className="ma-label" htmlFor="invite-name">이름</label>
            <input
              id="invite-name"
              type="text"
              className="ma-input"
              placeholder="예: 박새봄"
              value={name}
              onChange={(e) => { setName(e.target.value); setErrorMsg(''); }}
            />
          </div>

          <div className="ma-field">
            <label className="ma-label" htmlFor="invite-phone">전화번호</label>
            <input
              id="invite-phone"
              type="tel"
              inputMode="numeric"
              className="ma-input"
              placeholder="010-1234-5678"
              value={phone}
              onChange={(e) => { setPhone(formatPhoneNumber(e.target.value)); setErrorMsg(''); }}
            />
          </div>

          <div className="ma-field">
            <span className="ma-label">파트</span>
            <div className="ma-chip-row">
              {[...availableParts, '기타'].map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`ma-chip${selectedPart === p ? ' is-selected' : ''}`}
                  onClick={() => { setSelectedPart(p); setErrorMsg(''); }}
                >
                  {p}
                </button>
              ))}
            </div>
            {selectedPart === '기타' && (
              <input
                type="text"
                className="ma-input"
                placeholder="파트 이름을 직접 입력"
                value={customPart}
                onChange={(e) => setCustomPart(e.target.value)}
              />
            )}
          </div>

          <div className="ma-field">
            <span className="ma-label">성별 (선택)</span>
            <GenderToggle value={gender} onChange={(next) => setGender(next)} />
          </div>

          {pinPhase === 'FIRST' ? (
            <PinKeypad
              value={pin}
              onChange={(next) => {
                setPin(next);
                setErrorMsg('');
                if (next.length === 6) setPinPhase('CONFIRM');
              }}
              label="새 PIN 6자리"
              inputId="invite-pin-first"
            />
          ) : (
            <PinKeypad
              value={confirmPin}
              onChange={(next) => { setConfirmPin(next); setErrorMsg(''); }}
              label="새 PIN 한 번 더 입력"
              inputId="invite-pin-confirm"
            />
          )}

          {pinPhase === 'CONFIRM' && (
            <button
              type="button"
              className="ma-btn ma-btn-link"
              onClick={() => { setPinPhase('FIRST'); setPin(''); setConfirmPin(''); }}
            >
              PIN 처음부터 다시 입력
            </button>
          )}

          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}
          <div className="ma-btn-row">
            <button type="button" className="ma-btn ma-btn-secondary" onClick={() => setStep(1)}>이전</button>
            <button type="submit" className="ma-btn ma-btn-primary">다음</button>
          </div>
        </form>
      )}

      {step === 3 && (
        <form onSubmit={handleFinalSubmit} className="ma-form">
          <div className="ma-summary-card">
            <div><strong>이름:</strong> {name.trim()} ({resolvedPart})</div>
            <div><strong>전화번호:</strong> {formatPhoneNumber(phone)}</div>
            {gender && <div><strong>성별:</strong> {gender}</div>}
          </div>

          <PrivacyConsentBox
            checked={privacyAgreed}
            onChange={(checked) => { setPrivacyAgreed(checked); setErrorMsg(''); }}
            disabled={isSubmitting}
            id="invite-privacy-consent"
          />

          {errorMsg && <div className="ma-alert ma-alert-error" role="alert">{errorMsg}</div>}

          <div className="ma-btn-row">
            <button
              type="button"
              className="ma-btn ma-btn-secondary"
              disabled={isSubmitting}
              onClick={() => setStep(2)}
            >
              이전
            </button>
            <button
              type="submit"
              className="ma-btn ma-btn-primary"
              disabled={isSubmitting || !privacyAgreed}
            >
              {isSubmitting ? '가입 중...' : '회원가입'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
