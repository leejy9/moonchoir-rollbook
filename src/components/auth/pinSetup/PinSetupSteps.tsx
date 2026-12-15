import React from 'react';
import { formatPhoneNumber } from '../../../utils/memberPhone';
import { PinField } from '../PinField';
import { PrivacyConsentBox } from '../PrivacyConsentBox';

export const PIN_SETUP_PHONE_HINT =
  '명부에 등록된 번호를 입력해 주세요. 보안을 위해 저장된 번호는 미리 보여드리지 않습니다.';

export const PinSetupIntroContent: React.FC<{ pinMustReset: boolean }> = ({ pinMustReset }) => (
  <p className="pin-setup-intro-body">
    {pinMustReset
      ? '운영진이 비밀번호를 초기화했습니다. 받은 코드를 입력해 새 비밀번호를 만들어 주세요.'
      : '보안을 위해 앞으로는 이름과 비밀번호로 로그인합니다. 지금 비밀번호를 만들어 두세요.'}
  </p>
);

export interface PinSetupConsentContentProps {
  checked: boolean;
  errorMsg: string;
  onChange: (checked: boolean) => void;
}

export const PinSetupConsentContent: React.FC<PinSetupConsentContentProps> = ({
  checked,
  errorMsg,
  onChange,
}) => (
  <div className="ma-form">
    <PrivacyConsentBox
      checked={checked}
      onChange={onChange}
      id="pin-setup-privacy-consent"
    />
    {errorMsg && (
      <div className="ma-alert ma-alert-error" role="alert">
        {errorMsg}
      </div>
    )}
  </div>
);

export interface PinSetupIdentityContentProps {
  formId: string;
  name: string;
  phone: string;
  claimCode: string;
  showClaimCode: boolean;
  errorMsg: string;
  subHint: string;
  onNameChange: (next: string) => void;
  onPhoneChange: (next: string) => void;
  onClaimCodeChange: (next: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const PinSetupIdentityContent: React.FC<PinSetupIdentityContentProps> = ({
  formId,
  name,
  phone,
  claimCode,
  showClaimCode,
  errorMsg,
  subHint,
  onNameChange,
  onPhoneChange,
  onClaimCodeChange,
  onSubmit,
}) => (
  <form id={formId} onSubmit={onSubmit} className="ma-form">
    <div className="ma-field">
      <label className="ma-label" htmlFor="pin-setup-name">
        이름
      </label>
      <input
        id="pin-setup-name"
        type="text"
        className="ma-input"
        autoComplete="name"
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
      />
    </div>

    <div className="ma-field">
      <label className="ma-label" htmlFor="pin-setup-phone">
        전화번호
      </label>
      <input
        id="pin-setup-phone"
        type="tel"
        inputMode="numeric"
        autoComplete="tel"
        className="ma-input"
        placeholder="010-1234-5678"
        value={phone}
        onChange={(e) => onPhoneChange(formatPhoneNumber(e.target.value))}
      />
      <p className="pin-setup-phone-hint">{PIN_SETUP_PHONE_HINT}</p>
    </div>

    {showClaimCode && (
      <div className="ma-field">
        <label className="ma-label" htmlFor="pin-setup-claim-code">
          인증 코드
        </label>
        <input
          id="pin-setup-claim-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          className="ma-input"
          placeholder="6자리 숫자"
          value={claimCode}
          onChange={(e) => onClaimCodeChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
      </div>
    )}

    {errorMsg && (
      <div className="ma-alert ma-alert-error pin-setup-flow-alert" role="alert">
        <div>{errorMsg}</div>
        {subHint && <p className="pin-setup-flow-subhint">{subHint}</p>}
      </div>
    )}
  </form>
);

export interface PinSetupPinStepContentProps {
  formId: string;
  inputId: string;
  label: string;
  value: string;
  disabled?: boolean;
  errorMsg: string;
  onChange: (next: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const PinSetupPinStepContent: React.FC<PinSetupPinStepContentProps> = ({
  formId,
  inputId,
  label,
  value,
  disabled = false,
  errorMsg,
  onChange,
  onSubmit,
}) => (
  <form id={formId} onSubmit={onSubmit} className="ma-form">
    <PinField
      id={inputId}
      label={label}
      value={value}
      onChange={onChange}
      autoComplete="new-password"
      disabled={disabled}
    />
    {errorMsg && (
      <div className="ma-alert ma-alert-error" role="alert">
        {errorMsg}
      </div>
    )}
  </form>
);
