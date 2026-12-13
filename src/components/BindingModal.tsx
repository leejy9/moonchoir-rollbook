import React, { useState } from 'react';
import { sheetsService } from '../services/sheets';
import type { BoundDeviceProfile } from '../types/rollbook';
import { useBlockingOverlay } from '../hooks/useBlockingOverlay';
import { InstallAppCard } from './InstallAppCard';
import { MemberPinLoginForm } from './auth/MemberPinLoginForm';
import { MemberInviteSignupForm } from './auth/MemberInviteSignupForm';
import { MemberClaimPinForm } from './auth/MemberClaimPinForm';
import { LegacyPhoneBindingForm } from './auth/LegacyPhoneBindingForm';
import moonchoirLogo from '../assets/moonchoir-logo.png';
import '../styles/v3/memberAuth.css';

interface BindingModalProps {
  onSuccess: (profile: BoundDeviceProfile) => void;
  onClose?: () => void;
}

type AuthMode = 'LOGIN' | 'INVITE' | 'CLAIM' | 'LEGACY';

export const BindingModal: React.FC<BindingModalProps> = ({ onSuccess, onClose }) => {
  useBlockingOverlay(true);
  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [claimPrefill, setClaimPrefill] = useState<{
    name?: string;
    phone?: string;
    requireClaimCode?: boolean;
  }>({});

  const isAuthEnforced = sheetsService.getConfig().memberAuthEnforced === 'true';
  const effectiveMode: AuthMode = isAuthEnforced && mode === 'LEGACY' ? 'LOGIN' : mode;

  const handleSwitchToClaim = (prefill?: {
    name?: string;
    phone?: string;
    requireClaimCode?: boolean;
  }) => {
    setClaimPrefill(prefill || {});
    setMode('CLAIM');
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
          <div className="modal-badge">문콰이어 단원 인증</div>
          <h2 className="modal-title">
            {effectiveMode === 'LOGIN'
              ? '단원 PIN 로그인'
              : effectiveMode === 'INVITE'
                ? '초대 코드 신규 가입'
                : effectiveMode === 'CLAIM'
                  ? '기존 단원 PIN 만들기'
                  : '기존 전화번호 연동'}
          </h2>
          <p className="modal-desc">
            {effectiveMode === 'LOGIN'
              ? '이름, 전화번호와 6자리 PIN으로 로그인해 주세요.'
              : effectiveMode === 'INVITE'
                ? '운영진에게 받은 초대 코드로 새 단원 계정을 만듭니다.'
                : effectiveMode === 'CLAIM'
                  ? '이미 명부에 등록된 단원이라면 6자리 PIN을 새로 설정할 수 있습니다.'
                  : '명부에서 이름을 선택하고 전화번호로 연동합니다.'}
          </p>
        </div>

        <InstallAppCard compact />

        {effectiveMode !== 'LEGACY' && (
          <div className="ma-mode-tabs" role="tablist" aria-label="인증 방식 선택">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === 'LOGIN'}
              className={`ma-mode-tab${effectiveMode === 'LOGIN' ? ' is-active' : ''}`}
              onClick={() => setMode('LOGIN')}
            >
              PIN 로그인
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === 'INVITE'}
              className={`ma-mode-tab${effectiveMode === 'INVITE' ? ' is-active' : ''}`}
              onClick={() => setMode('INVITE')}
            >
              초대 코드 가입
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === 'CLAIM'}
              className={`ma-mode-tab${effectiveMode === 'CLAIM' ? ' is-active' : ''}`}
              onClick={() => setMode('CLAIM')}
            >
              PIN 처음 만들기
            </button>
          </div>
        )}

        {effectiveMode === 'LOGIN' && (
          <MemberPinLoginForm
            onSuccess={onSuccess}
            onSwitchToClaim={handleSwitchToClaim}
          />
        )}

        {effectiveMode === 'INVITE' && (
          <MemberInviteSignupForm
            onSuccess={onSuccess}
            onSwitchToClaim={handleSwitchToClaim}
          />
        )}

        {effectiveMode === 'CLAIM' && (
          <MemberClaimPinForm
            key={`${claimPrefill.name || ''}-${claimPrefill.phone || ''}-${claimPrefill.requireClaimCode ? '1' : '0'}`}
            initialName={claimPrefill.name}
            initialPhone={claimPrefill.phone}
            requireClaimCode={claimPrefill.requireClaimCode}
            onSuccess={onSuccess}
          />
        )}

        {effectiveMode === 'LEGACY' && (
          <LegacyPhoneBindingForm
            onSuccess={onSuccess}
            onBack={() => setMode('LOGIN')}
          />
        )}

        {!isAuthEnforced && effectiveMode !== 'LEGACY' && (
          <button
            type="button"
            className="ma-btn ma-btn-link"
            style={{ width: '100%', marginTop: '6px' }}
            onClick={() => setMode('LEGACY')}
          >
            기존 전화번호 연동으로 로그인
          </button>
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
