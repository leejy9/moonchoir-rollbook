import React, { useState } from 'react';
import type { BoundDeviceProfile } from '../../types/rollbook';
import { sheetsService } from '../../services/sheets';
import { completeMemberAuth } from '../../services/memberAuthSession';
import { PinField, PIN_LENGTH } from '../auth/PinField';
import { StepScreen } from '../auth/StepScreen';
import '../../styles/v3/memberAuth.css';

export interface ProfilePasswordGateProps {
  memberName: string;
  onVerified: (profile: BoundDeviceProfile) => void;
  onCancel: () => void;
}

/**
 * 개인정보 관리하기를 열 때마다 비밀번호를 먼저 확인하는 전체 화면.
 * 확인에 성공해야 수정 화면(MemberProfileSheet 본문)이 나타난다.
 * 서버 검증은 로그인과 같은 fn_member_login(이름+비밀번호)이라 실패 횟수 잠금도 그대로 적용된다.
 */
export const ProfilePasswordGate: React.FC<ProfilePasswordGateProps> = ({
  memberName,
  onVerified,
  onCancel,
}) => {
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || pin.length !== PIN_LENGTH) return;
    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const res = await sheetsService.memberLogin({ name: memberName.trim(), pin });
      if (!res.success || !res.token || !res.member) {
        setPin('');
        if (res.code === 'PIN_RESET_REQUIRED') {
          setErrorMsg('운영진이 비밀번호를 초기화했습니다. 홈의 비밀번호 만들기 화면에서 새로 설정해 주세요.');
          return;
        }
        setErrorMsg(res.message || '비밀번호가 일치하지 않습니다.');
        return;
      }
      const bound = await completeMemberAuth(res);
      if (bound) onVerified(bound);
    } catch {
      setPin('');
      setErrorMsg('서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <StepScreen
      step={1}
      total={1}
      title="비밀번호 확인"
      subtitle="개인정보를 보호하기 위해 비밀번호를 한 번 더 확인합니다."
      showProgress={false}
      onBack={onCancel}
      backDisabled={isSubmitting}
      footer={
        <button
          type="submit"
          form="profile-gate-form"
          className="ma-btn ma-btn-primary"
          disabled={isSubmitting || pin.length !== PIN_LENGTH}
        >
          {isSubmitting ? '확인 중...' : '확인'}
        </button>
      }
    >
      <form id="profile-gate-form" className="ma-form" onSubmit={handleSubmit}>
        <PinField
          id="profile-gate-pin"
          label="비밀번호"
          value={pin}
          autoComplete="current-password"
          disabled={isSubmitting}
          onChange={(v) => {
            setPin(v);
            setErrorMsg('');
          }}
        />
        {errorMsg && (
          <div className="ma-alert ma-alert-error" role="alert">
            {errorMsg}
          </div>
        )}
      </form>
    </StepScreen>
  );
};
