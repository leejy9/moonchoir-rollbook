import React, { useMemo, useState } from 'react';
import { bindDeviceProfile, getOrCreateDeviceId } from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import type { BoundDeviceProfile, Member } from '../../types/rollbook';
import { formatPhoneNumber } from '../../utils/memberPhone';
import '../../styles/v3/memberAuth.css';

export interface LegacyPhoneBindingFormProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  onBack: () => void;
}

export const LegacyPhoneBindingForm: React.FC<LegacyPhoneBindingFormProps> = ({
  onSuccess,
  onBack,
}) => {
  const availableParts = useMemo(() => sheetsService.getParts(), []);
  const [selectedPartFilter, setSelectedPartFilter] = useState<string>('전체');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [selectedMember, setSelectedMember] = useState<Member | null>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const members = sheetsService.getMembers().filter((m) => m.status === 'ACTIVE');
  const filteredMembers = members.filter((m) => {
    const matchPart = selectedPartFilter === '전체' || m.part === selectedPartFilter;
    const matchKeyword =
      !searchKeyword.trim() ||
      m.name.toLowerCase().includes(searchKeyword.trim().toLowerCase());
    return matchPart && matchKeyword;
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!selectedMember) {
      setErrorMsg('단원을 먼저 선택해 주세요.');
      return;
    }

    const inputDigits = phoneInput.replace(/\D/g, '');
    if (inputDigits.length < 10) {
      setErrorMsg('휴대폰 전체 번호(10~11자리)를 정확히 입력해 주세요.');
      return;
    }

    const inputLast4 = inputDigits.slice(-4);
    const targetLast4 = String(selectedMember.phoneLast4 || '').trim();
    const isUnsetLast4 = !targetLast4 || targetLast4 === '0000' || targetLast4 === '----';
    const effectiveLast4 = isUnsetLast4 ? inputLast4 : targetLast4;

    if (!isUnsetLast4 && inputLast4 !== targetLast4) {
      // 명부에 등록된 뒷자리를 메시지에 넣지 않는다(오입력으로 남의 번호를 알아낼 수 있다).
      setErrorMsg('입력하신 번호가 단원 명부에 등록된 정보와 일치하지 않습니다. 다시 확인해 주세요.');
      return;
    }

    const currentDeviceId = getOrCreateDeviceId();
    try {
      setIsSubmitting(true);
      await sheetsService.bindExistingMember(
        selectedMember.id,
        currentDeviceId,
        formatPhoneNumber(inputDigits),
        inputLast4
      );
      const profile = bindDeviceProfile(
        selectedMember.id,
        selectedMember.name,
        selectedMember.part,
        effectiveLast4,
        currentDeviceId
      );
      onSuccess(profile);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : '회원 확인 중 오류가 발생했습니다.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="ma-stack">
      <div className="ma-alert ma-alert-info">
        기존 전화번호 연동은 전환 기간 동안만 제공되는 보조 방식입니다. 로그인 후 내 활동에서
        6자리 비밀번호를 설정해 주세요.
      </div>

      {errorMsg && (
        <div className="ma-alert ma-alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      {!selectedMember ? (
        <>
          <div className="filter-scroll-row">
            {['전체', ...availableParts].map((p) => (
              <button
                key={p}
                type="button"
                className={`filter-chip ${selectedPartFilter === p ? 'active' : ''}`}
                onClick={() => setSelectedPartFilter(p)}
              >
                {p}
              </button>
            ))}
          </div>

          <input
            type="text"
            className="ma-input"
            placeholder="이름 검색 (예: 김하은)"
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
          />

          <div className="member-picker-list">
            {filteredMembers.length > 0 ? (
              filteredMembers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="member-picker-item"
                  onClick={() => {
                    setSelectedMember(m);
                    setErrorMsg('');
                    setPhoneInput('');
                  }}
                >
                  <span className={`part-badge part-${m.part}`}>{m.part}</span>
                  <span className="member-picker-name">{m.name}</span>
                  <span className="member-picker-arrow">선택</span>
                </button>
              ))
            ) : (
              <div className="ma-hint" style={{ textAlign: 'center', padding: '20px 8px' }}>
                해당하는 단원이 없습니다.
              </div>
            )}
          </div>
        </>
      ) : (
        <form onSubmit={handleSubmit} className="ma-stack">
          <div className="selected-card">
            <span className={`part-badge part-${selectedMember.part}`}>{selectedMember.part}</span>
            <span className="selected-name">{selectedMember.name} 단원님</span>
            <button
              type="button"
              className="btn-change"
              onClick={() => {
                setSelectedMember(null);
                setPhoneInput('');
                setErrorMsg('');
              }}
            >
              다른 단원 선택
            </button>
          </div>

          <div className="ma-field">
            <label className="ma-label" htmlFor="legacy-phone-input">
              연락처 확인 (휴대폰 전체 번호)
            </label>
            <input
              id="legacy-phone-input"
              type="tel"
              inputMode="tel"
              className="ma-input"
              placeholder="010-0000-0000"
              value={phoneInput}
              onChange={(e) => setPhoneInput(formatPhoneNumber(e.target.value))}
              maxLength={13}
              required
            />
          </div>

          <button type="submit" className="ma-btn ma-btn-primary" disabled={isSubmitting}>
            {isSubmitting ? '확인 중...' : '이 기기에 연동 완료'}
          </button>
        </form>
      )}

      <button type="button" className="ma-btn ma-btn-link" onClick={onBack}>
        비밀번호 로그인으로 돌아가기
      </button>
    </div>
  );
};
