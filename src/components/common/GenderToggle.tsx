import React from 'react';
import '../../styles/v3/authScreens.css';

export type StoredGenderValue = '남성' | '여성';

export interface GenderToggleProps {
  value: string;
  onChange: (next: StoredGenderValue) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

const GENDER_OPTIONS: Array<{ label: string; value: StoredGenderValue }> = [
  { label: '남자', value: '남성' },
  { label: '여자', value: '여성' },
];

/**
 * Plan 26c R13-1 공용 성별 토글 (가입·개인정보 시트·관리자 창 재사용).
 * - 표시: 남자 / 여자, 저장값: 남성 / 여성
 * - 이미 선택된 칸 재클릭 시 해제되지 않음
 * - 그 밖의 기존 값('기타' 등)은 두 칸 모두 비선택 + "기존 입력값: ..." 안내 표시
 */
export const GenderToggle: React.FC<GenderToggleProps> = ({
  value,
  onChange,
  disabled = false,
  ariaLabel = '성별 선택',
}) => {
  const trimmed = value.trim();
  const isLegacyCustom = trimmed !== '' && trimmed !== '남성' && trimmed !== '여성';

  return (
    <div className="gender-toggle-wrap">
      <div className="gender-toggle-group" role="group" aria-label={ariaLabel}>
        {GENDER_OPTIONS.map((opt) => {
          const selected = trimmed === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              className={`gender-toggle-btn${selected ? ' is-selected' : ''}`}
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => {
                if (selected || disabled) return;
                onChange(opt.value);
              }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
      {isLegacyCustom && (
        <span className="gender-toggle-legacy">기존 입력값: {trimmed}</span>
      )}
    </div>
  );
};
