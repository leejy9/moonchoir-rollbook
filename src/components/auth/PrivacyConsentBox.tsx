import React from 'react';
import '../../styles/v3/memberAuth.css';

export interface PrivacyConsentBoxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
}

export const PrivacyConsentBox: React.FC<PrivacyConsentBoxProps> = ({
  checked,
  onChange,
  disabled = false,
  id = 'member-privacy-consent',
}) => {
  return (
    <div className="ma-privacy-box">
      <div className="ma-privacy-title">개인정보 수집·이용 안내</div>
      <ul className="ma-privacy-list">
        <li>
          <strong>수집 항목:</strong> 이름, 전화번호, 파트, 성별(선택)
        </li>
        <li>
          <strong>수집·이용 목적:</strong> 합창단 출석 확인, 연습·공연 일정 안내 및 운영진 연락
        </li>
        <li>
          <strong>위치정보 안내:</strong> 현장 출석 체크 시점의 연습실 반경 확인에만 사용되며
          서버에 영구 저장하지 않습니다.
        </li>
        <li>
          <strong>보관 및 삭제 문의:</strong> 단원 활동 기간 동안 보관하며, 퇴단 또는 개인정보
          삭제를 원할 경우 운영진에게 요청하시면 지체 없이 파기합니다.
        </li>
      </ul>

      <label className="ma-checkbox-row" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>[필수] 위 개인정보 수집 및 이용에 동의합니다.</span>
      </label>
    </div>
  );
};
