import React from 'react';
import '../../styles/v3/memberAuth.css';

export interface PinSetupBannerProps {
  onSetupNow: () => void;
  onDismiss: () => void;
}

export const PinSetupBanner: React.FC<PinSetupBannerProps> = ({
  onSetupNow,
  onDismiss,
}) => {
  return (
    <aside className="ma-pin-banner" role="region" aria-label="PIN 설정 안내">
      <div className="ma-pin-banner-head">
        <div>
          <div className="ma-pin-banner-title">새 PIN을 설정해 주세요</div>
          <p className="ma-pin-banner-desc">
            보안을 위해 6자리 단원 PIN을 설정하면 내 정보 관리와 안전한 로그인을 이용할 수
            있습니다.
          </p>
        </div>
      </div>
      <div className="ma-btn-row">
        <button type="button" className="ma-btn ma-btn-primary" onClick={onSetupNow}>
          지금 PIN 설정하기
        </button>
        <button type="button" className="ma-btn ma-btn-secondary" onClick={onDismiss}>
          나중에
        </button>
      </div>
    </aside>
  );
};
