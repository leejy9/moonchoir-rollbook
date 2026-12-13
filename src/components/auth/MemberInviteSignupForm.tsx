import React, { useMemo, useState } from 'react';
import {
  bindDeviceProfile,
  getBoundDeviceProfile,
  getOrCreateDeviceId,
  setMemberSessionToken,
} from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import type { BoundDeviceProfile, PartType } from '../../types/rollbook';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { PinKeypad } from './PinKeypad';
import { PrivacyConsentBox } from './PrivacyConsentBox';
import '../../styles/v3/memberAuth.css';

export interface MemberInviteSignupFormProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  onSwitchToClaim?: (prefill?: { name?: string; phone?: string }) => void;
}

const GENDER_PRESETS = ['선택 안 함', '여성', '남성', '직접입력'] as const;

export const MemberInviteSignupForm: React.FC<MemberInviteSignupFormProps> = ({
  onSuccess,
  onSwitchToClaim,
}) => {
  const availableParts = useMemo(() => sheetsService.getParts(), []);
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1
  const [inviteCode, setInviteCode] = useState('');

  // Step 2
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [selectedPart, setSelectedPart] = useState<string>(availableParts[0] || '소프라노');
  const [customPart, setCustomPart] = useState('');
  const [genderChoice, setGenderChoice] = useState<string>('선택 안 함');
  const [customGender, setCustomGender] = useState('');
  const [pinPhase, setPinPhase] = useState<'FIRST' | 'CONFIRM'>('FIRST');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  // Step 3
  const [privacyAgreed, setPrivacyAgreed] = useState(false);

  // Feedback
  const [errorMsg, setErrorMsg] = useState('');
  const [alreadyMember, setAlreadyMember] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resolvedPart: PartType =
    selectedPart === '기타' ? (customPart.trim() || '기타') : (selectedPart as PartType);
  const resolvedGender =
    genderChoice === '선택 안 함'
      ? ''
      : genderChoice === '직접입력'
        ? customGender.trim()
        : genderChoice;

  const handleNextFromStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleaned = inviteCode.trim().toUpperCase();
    if (cleaned.length < 4) {
      setErrorMsg('운영진에게 받은 초대 코드를 입력해 주세요.');
      return;
    }
    setInviteCode(cleaned);
    setStep(2);
  };

  const handleNextFromStep2 = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!name.trim()) {
      setErrorMsg('이름(실명)을 입력해 주세요.');
      return;
    }
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) {
      setErrorMsg('휴대폰 전체 번호(10~11자리)를 입력해 주세요.');
      return;
    }
    if (selectedPart === '기타' && !customPart.trim()) {
      setErrorMsg('기타 파트명을 입력해 주세요.');
      return;
    }
    if (!/^\d{6}$/.test(pin)) {
      setErrorMsg('사용할 6자리 숫자 PIN을 입력해 주세요.');
      return;
    }
    if (pin !== confirmPin) {
      setErrorMsg('두 번 입력한 PIN이 일치하지 않습니다.');
      setConfirmPin('');
      return;
    }
    setStep(3);
  };

  const handleFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');
    setAlreadyMember(false);

    if (!privacyAgreed) {
      setErrorMsg('개인정보 수집 및 이용에 동의해 주세요.');
      return;
    }

    const digits = phone.replace(/\D/g, '');
    setIsSubmitting(true);
    try {
      const res = await sheetsService.memberSignupWithInvite({
        inviteCode: inviteCode.trim().toUpperCase(),
        name: name.trim(),
        phone: formatPhoneNumber(digits),
        part: resolvedPart,
        ...(resolvedGender ? { gender: resolvedGender } : {}),
        pin,
        privacyAgreed: true,
      });

      if (!res.success || !res.token || !res.member) {
        if (res.code === 'ALREADY_MEMBER') {
          setAlreadyMember(true);
          setErrorMsg(
            res.message || '이미 등록된 단원입니다. 기존 단원 PIN 만들기로 이동해 주세요.'
          );
          return;
        }
        setErrorMsg(res.message || '신규 가입에 실패했습니다. 입력 내용을 확인해 주세요.');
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
    <div className="ma-stack">
      <div className="ma-stepper" aria-label="신규 가입 진행 단계">
        <span className={`ma-step-pill${step === 1 ? ' is-active' : ' is-done'}`}>
          1. 초대 코드
        </span>
        <span
          className={`ma-step-pill${step === 2 ? ' is-active' : step > 2 ? ' is-done' : ''}`}
        >
          2. 기본 정보·PIN
        </span>
        <span className={`ma-step-pill${step === 3 ? ' is-active' : ''}`}>3. 동의·완료</span>
      </div>

      {errorMsg && (
        <div className="ma-alert ma-alert-error" role="alert">
          <div className="ma-stack-sm" style={{ width: '100%' }}>
            <span>{errorMsg}</span>
            {alreadyMember && onSwitchToClaim && (
              <button
                type="button"
                className="ma-btn ma-btn-secondary"
                onClick={() =>
                  onSwitchToClaim({
                    name: name.trim(),
                    phone,
                  })
                }
              >
                기존 단원 PIN 만들기로 이동
              </button>
            )}
          </div>
        </div>
      )}

      {step === 1 && (
        <form className="ma-stack" onSubmit={handleNextFromStep1}>
          <div className="ma-field">
            <label className="ma-label" htmlFor="invite-code-input">
              초대 코드
            </label>
            <input
              id="invite-code-input"
              type="text"
              className="ma-input ma-input-code"
              placeholder="예: K7M3P9Q2"
              value={inviteCode}
              onChange={(e) =>
                setInviteCode(e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 16))
              }
              autoComplete="off"
              required
            />
            <span className="ma-hint">
              운영진에게 전달받은 초대 코드를 입력해 주세요. 대소문자는 자동으로 정리됩니다.
            </span>
          </div>

          <button
            type="submit"
            className="ma-btn ma-btn-primary"
            disabled={inviteCode.trim().length < 4}
          >
            다음 단계로
          </button>
        </form>
      )}

      {step === 2 && (
        <form className="ma-stack" onSubmit={handleNextFromStep2}>
          <div className="ma-field">
            <label className="ma-label" htmlFor="invite-name">
              이름 (실명)
            </label>
            <input
              id="invite-name"
              type="text"
              className="ma-input"
              placeholder="예: 박새봄"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="ma-field">
            <label className="ma-label" htmlFor="invite-phone">
              전화번호
            </label>
            <input
              id="invite-phone"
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

          <div className="ma-field">
            <span className="ma-label">파트</span>
            <div className="ma-chip-group" role="group" aria-label="파트 선택">
              {availableParts.map((part) => (
                <button
                  key={part}
                  type="button"
                  className={`ma-chip${selectedPart === part ? ' is-selected' : ''}`}
                  onClick={() => setSelectedPart(part)}
                >
                  {part}
                </button>
              ))}
              <button
                type="button"
                className={`ma-chip${selectedPart === '기타' ? ' is-selected' : ''}`}
                onClick={() => setSelectedPart('기타')}
              >
                기타 (직접입력)
              </button>
            </div>
            {selectedPart === '기타' && (
              <input
                type="text"
                className="ma-input"
                placeholder="파트명 직접 입력 (예: 피아노, 카운터테너)"
                value={customPart}
                onChange={(e) => setCustomPart(e.target.value)}
                required
              />
            )}
          </div>

          <div className="ma-field">
            <span className="ma-label">성별 (선택)</span>
            <div className="ma-chip-group" role="group" aria-label="성별 선택">
              {GENDER_PRESETS.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`ma-chip${genderChoice === option ? ' is-selected' : ''}`}
                  onClick={() => setGenderChoice(option)}
                >
                  {option}
                </button>
              ))}
            </div>
            {genderChoice === '직접입력' && (
              <input
                type="text"
                className="ma-input"
                placeholder="성별 직접 입력"
                value={customGender}
                onChange={(e) => setCustomGender(e.target.value)}
              />
            )}
          </div>

          {pinPhase === 'FIRST' ? (
            <PinKeypad
              value={pin}
              onChange={setPin}
              onComplete={(completed) => {
                setPin(completed);
                setConfirmPin('');
                setPinPhase('CONFIRM');
              }}
              label="로그인용 6자리 PIN 입력"
              inputId="invite-pin-first"
            />
          ) : (
            <div className="ma-stack-sm">
              <PinKeypad
                value={confirmPin}
                onChange={setConfirmPin}
                label="6자리 PIN 다시 입력 (확인)"
                inputId="invite-pin-confirm"
              />
              <button
                type="button"
                className="ma-btn ma-btn-link"
                onClick={() => {
                  setPinPhase('FIRST');
                  setPin('');
                  setConfirmPin('');
                }}
              >
                PIN 처음부터 다시 입력
              </button>
            </div>
          )}

          <div className="ma-btn-row">
            <button
              type="button"
              className="ma-btn ma-btn-secondary"
              onClick={() => {
                setErrorMsg('');
                setStep(1);
              }}
            >
              이전
            </button>
            <button
              type="submit"
              className="ma-btn ma-btn-primary"
              disabled={pinPhase !== 'CONFIRM' || confirmPin.length < 6}
            >
              다음 단계로
            </button>
          </div>
        </form>
      )}

      {step === 3 && (
        <form className="ma-stack" onSubmit={handleFinalSubmit}>
          <div className="ma-list-card">
            <div className="ma-hint">
              <strong>초대 코드:</strong> {inviteCode}
            </div>
            <div className="ma-hint">
              <strong>이름 / 파트:</strong> {name.trim()} ({resolvedPart})
            </div>
            <div className="ma-hint">
              <strong>전화번호:</strong> {phone}
              {resolvedGender ? ` · 성별: ${resolvedGender}` : ''}
            </div>
          </div>

          <PrivacyConsentBox
            checked={privacyAgreed}
            onChange={setPrivacyAgreed}
            disabled={isSubmitting}
            id="invite-privacy-consent"
          />

          <div className="ma-btn-row">
            <button
              type="button"
              className="ma-btn ma-btn-secondary"
              disabled={isSubmitting}
              onClick={() => {
                setErrorMsg('');
                setAlreadyMember(false);
                setStep(2);
              }}
            >
              이전
            </button>
            <button
              type="submit"
              className="ma-btn ma-btn-primary"
              disabled={isSubmitting || !privacyAgreed}
            >
              {isSubmitting ? '가입 처리 중...' : '가입 완료'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
