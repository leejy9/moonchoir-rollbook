import React, { useRef } from 'react';
import { IconBackspace } from '../Icons';
import '../../styles/v3/memberAuth.css';

export interface PinKeypadProps {
  value: string;
  onChange: (next: string) => void;
  onComplete?: (pin: string) => void;
  length?: number;
  disabled?: boolean;
  label?: string;
  error?: string;
  inputId?: string;
}

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export const PinKeypad: React.FC<PinKeypadProps> = ({
  value,
  onChange,
  onComplete,
  length = 6,
  disabled = false,
  label = '6자리 숫자 PIN',
  error,
  inputId = 'member-pin-input',
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const sanitized = value.replace(/\D/g, '').slice(0, length);

  const commit = (raw: string) => {
    if (disabled) return;
    const next = raw.replace(/\D/g, '').slice(0, length);
    onChange(next);
    if (next.length === length && next !== sanitized) {
      onComplete?.(next);
    }
  };

  const handleDigit = (digit: string) => {
    if (disabled || sanitized.length >= length) return;
    commit(sanitized + digit);
  };

  const handleBackspace = () => {
    if (disabled || sanitized.length === 0) return;
    onChange(sanitized.slice(0, -1));
  };

  const handleClear = () => {
    if (disabled || sanitized.length === 0) return;
    onChange('');
  };

  return (
    <div className="ma-pin-wrap">
      {label && (
        <label className="ma-label" htmlFor={inputId}>
          <span>{label}</span>
          <span className="ma-label-badge">{`${sanitized.length} / ${length}`}</span>
        </label>
      )}

      <div
        className={`ma-pin-dots${error ? ' is-error' : ''}`}
        onClick={() => inputRef.current?.focus()}
        role="group"
        aria-label={`${label} (${sanitized.length}/${length}자리 입력됨)`}
      >
        {Array.from({ length }).map((_, index) => (
          <span
            key={index}
            className={`ma-pin-dot${index < sanitized.length ? ' is-filled' : ''}`}
            aria-hidden="true"
          />
        ))}
      </div>

      <input
        ref={inputRef}
        id={inputId}
        type="password"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={length}
        value={sanitized}
        disabled={disabled}
        onChange={(e) => commit(e.target.value)}
        aria-label={label}
        className="ma-pin-hidden-input"
      />

      <div className="ma-keypad-grid" role="group" aria-label="PIN 숫자 키패드">
        {KEYPAD_DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            className="ma-keypad-key"
            disabled={disabled}
            onClick={() => handleDigit(digit)}
            aria-label={`숫자 ${digit}`}
          >
            {digit}
          </button>
        ))}

        <button
          type="button"
          className="ma-keypad-key is-action"
          disabled={disabled || sanitized.length === 0}
          onClick={handleClear}
          aria-label="전체 지우기"
        >
          전체지우기
        </button>

        <button
          type="button"
          className="ma-keypad-key"
          disabled={disabled}
          onClick={() => handleDigit('0')}
          aria-label="숫자 0"
        >
          0
        </button>

        <button
          type="button"
          className="ma-keypad-key is-action"
          disabled={disabled || sanitized.length === 0}
          onClick={handleBackspace}
          aria-label="한 자리 지우기"
        >
          <IconBackspace size={20} aria-hidden="true" />
        </button>
      </div>

      {error && (
        <div className="ma-alert ma-alert-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
};
