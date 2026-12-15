import React, { useState } from 'react';
import moonchoirLogo from '../assets/moonchoir-logo.png';
import type { BoundDeviceProfile } from '../types/rollbook';
import { sheetsService } from '../services/sheets';
import { useBlockingOverlay } from '../hooks/useBlockingOverlay';
import { InstallAppCard } from './InstallAppCard';
import { MemberPinLoginForm } from './auth/MemberPinLoginForm';
import { PinResetForm } from './auth/PinResetForm';
import { MemberInviteSignupForm } from './auth/MemberInviteSignupForm';
import { LegacyPhoneBindingForm } from './auth/LegacyPhoneBindingForm';
import '../styles/v3/memberAuth.css';
import '../styles/v3/authScreens.css';

interface BindingModalProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  onClose?: () => void;
}

type AuthMode = 'LOGIN' | 'RESET' | 'SIGNUP' | 'LEGACY';

export const BindingModal: React.FC<BindingModalProps> = ({ onSuccess, onClose }) => {
  useBlockingOverlay(true);
  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [resetPrefill, setResetPrefill] = useState<{ step: 1 | 2; name?: string }>({
    step: 1,
  });

  const isAuthEnforced = sheetsService.getConfig().memberAuthEnforced === 'true';
  const effectiveMode: AuthMode = isAuthEnforced && mode === 'LEGACY' ? 'LOGIN' : mode;

  const openReset = (step: 1 | 2, name?: string) => {
    setResetPrefill({ step, name });
    setMode('RESET');
  };

  return (
    <div className="modal-overlay binding-modal-overlay">
      <div className="modal-card binding-modal-card">
        <div className="modal-header">
          <img
            src={moonchoirLogo}
            alt="Moonchoir"
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              margin: '0 auto 12px',
              display: 'block',
              objectFit: 'cover',
            }}
          />
          <h2 className="modal-title">
            {effectiveMode === 'LOGIN'
              ? '로그인'
              : effectiveMode === 'RESET'
                ? 'PIN 재설정'
                : effectiveMode === 'SIGNUP'
                  ? '회원가입'
                  : '전화번호로 들어가기'}
          </h2>
          {effectiveMode !== 'LOGIN' && (
            <p className="modal-desc">
              {effectiveMode === 'RESET'
                ? '운영진에게 재설정을 요청하거나 받은 인증 코드를 입력해 주세요.'
                : effectiveMode === 'SIGNUP'
                  ? '운영진에게 받은 초대 코드로 새 단원 계정을 만듭니다.'
                  : '명부에서 이름을 선택하고 전화번호로 연동합니다.'}
            </p>
          )}
        </div>

        <InstallAppCard compact />

        {effectiveMode === 'LOGIN' && (
          <>
            <MemberPinLoginForm
              onSuccess={onSuccess}
              onResetRequired={(name) => openReset(2, name)}
            />

            <div className="auth-footer-links">
              <div className="auth-footer-row">
                <span>PIN을 잊으셨나요?</span>
                <button
                  type="button"
                  className="auth-inline-link"
                  onClick={() => openReset(1)}
                >
                  PIN 재설정
                </button>
              </div>
              <hr className="auth-divider" />
              <div className="auth-footer-row">
                <span>처음 오셨나요?</span>
                <button
                  type="button"
                  className="auth-inline-link"
                  onClick={() => setMode('SIGNUP')}
                >
                  회원가입
                </button>
              </div>
              {!isAuthEnforced && (
                <button
                  type="button"
                  className="auth-legacy-btn"
                  onClick={() => setMode('LEGACY')}
                >
                  전화번호로 들어가기 (임시)
                </button>
              )}
            </div>
          </>
        )}

        {effectiveMode === 'RESET' && (
          <PinResetForm
            key={`${resetPrefill.step}-${resetPrefill.name || ''}`}
            initialStep={resetPrefill.step}
            initialName={resetPrefill.name}
            onSuccess={onSuccess}
            onBackToLogin={() => setMode('LOGIN')}
          />
        )}

        {effectiveMode === 'SIGNUP' && (
          <MemberInviteSignupForm
            onSuccess={onSuccess}
            onBackToLogin={() => setMode('LOGIN')}
          />
        )}

        {effectiveMode === 'LEGACY' && (
          <LegacyPhoneBindingForm
            onSuccess={onSuccess}
            onBack={() => setMode('LOGIN')}
          />
        )}

        {onClose && (
          <button
            type="button"
            className="btn-secondary-cancel"
            onClick={onClose}
            style={{ marginTop: '10px' }}
          >
            닫기
          </button>
        )}
      </div>
    </div>
  );
};
