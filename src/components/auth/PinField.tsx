import React, { useState } from 'react';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/stepScreen.css';

export const PIN_LENGTH = 6;

/** 숫자만 남기고 6자리로 자른다. 붙여넣기·자동완성으로 들어온 값도 같은 규칙. */
export function sanitizePin(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, PIN_LENGTH);
}

export interface PinFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  /** 로그인: 'current-password', PIN을 새로 만드는 화면: 'new-password' */
  autoComplete: 'current-password' | 'new-password';
  disabled?: boolean;
  placeholder?: string;
}

/**
 * Plan 26d R2: 일반 비밀번호 입력칸(점으로 가려짐, 폰에서는 숫자 키보드) + 보기/숨기기.
 * 6자리가 차도 자동으로 다음으로 넘어가지 않는다(호출부의 "다음"/"로그인" 버튼).
 */
export const PinField: React.FC<PinFieldProps> = ({
  id,
  label,
  value,
  onChange,
  autoComplete,
  disabled = false,
  placeholder = '••••••',
}) => {
  const [visible, setVisible] = useState(false);

  return (
    <div className="ma-field pin-field">
      <label className="ma-label pin-field-label" htmlFor={id}>
        <span>{label}</span>
        <span className="pin-field-sub">6자리 숫자</span>
      </label>
      <div className="pin-field-row">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={PIN_LENGTH}
          autoComplete={autoComplete}
          className="ma-input pin-field-input"
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => onChange(sanitizePin(e.target.value))}
        />
        <button
          type="button"
          className="pin-field-toggle"
          aria-pressed={visible}
          aria-label={visible ? '비밀번호 숨기기' : '비밀번호 보기'}
          disabled={disabled}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? '숨기기' : '보기'}
        </button>
      </div>
    </div>
  );
};
