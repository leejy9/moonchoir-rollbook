import React, { useState } from 'react';
import {
  clearMemberSessionToken,
  getBoundDeviceProfile,
  getMemberSessionToken,
  setMemberSessionToken,
  updateBoundDeviceProfile,
} from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import type { BoundDeviceProfile, Member } from '../../types/rollbook';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { MemberClaimPinForm } from '../auth/MemberClaimPinForm';
import { MemberPinLoginForm } from '../auth/MemberPinLoginForm';
import { PinKeypad } from '../auth/PinKeypad';
import '../../styles/v3/memberAuth.css';

export interface MemberProfileSheetProps {
  member: Member;
  onClose: () => void;
  onProfileUpdated: (profile: BoundDeviceProfile) => void;
}

export const MemberProfileSheet: React.FC<MemberProfileSheetProps> = ({
  member,
  onClose,
  onProfileUpdated,
}) => {
  const [sessionToken, setSessionToken] = useState<string | null>(() => getMemberSessionToken());
  const [pinJustClaimed, setPinJustClaimed] = useState(false);
  const [forceClaimReset, setForceClaimReset] = useState(false);

  const isPinUnset =
    !pinJustClaimed &&
    (forceClaimReset || member.hasPin === false || member.pinMustReset === true);
  const canEdit = !isPinUnset && Boolean(sessionToken);

  // Editable fields (locked when !canEdit)
  const [name, setName] = useState(member.name);
  const [phone, setPhone] = useState(member.phone ? formatPhoneNumber(member.phone) : '');
  const [gender, setGender] = useState(member.gender || '');
  const [joinedAt, setJoinedAt] = useState((member.joinedAt || '').slice(0, 10));

  // Optional PIN change section
  const [showPinChange, setShowPinChange] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');

  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !sessionToken || isSaving) return;
    setErrorMsg('');
    setSuccessMsg('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg('이름을 입력해 주세요.');
      return;
    }

    const phoneDigits = phone.replace(/\D/g, '');
    if (phone.trim() && (phoneDigits.length < 10 || phoneDigits.length > 11)) {
      setErrorMsg('연락처는 10~11자리 휴대폰 번호로 입력해 주세요.');
      return;
    }

    if (joinedAt.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(joinedAt.trim())) {
      setErrorMsg('입단일자는 YYYY-MM-DD 형식으로 입력해 주세요.');
      return;
    }

    if (showPinChange) {
      if (!/^\d{6}$/.test(currentPin)) {
        setErrorMsg('현재 6자리 PIN을 입력해 주세요.');
        return;
      }
      if (!/^\d{6}$/.test(newPin)) {
        setErrorMsg('새 6자리 PIN을 입력해 주세요.');
        return;
      }
      if (newPin !== confirmNewPin) {
        setErrorMsg('새 PIN 확인이 일치하지 않습니다.');
        return;
      }
    }

    setIsSaving(true);
    try {
      const res = await sheetsService.memberUpdateProfile({
        memberToken: sessionToken,
        name: trimmedName,
        ...(phoneDigits.length >= 10 ? { phone: formatPhoneNumber(phoneDigits) } : {}),
        gender: gender.trim(),
        ...(joinedAt.trim() ? { joinedAt: joinedAt.trim() } : {}),
        ...(showPinChange ? { currentPin, newPin } : {}),
      });

      if (!res.success) {
        if (res.code === 'MEMBER_AUTH_REQUIRED') {
          clearMemberSessionToken();
          setSessionToken(null);
        }
        if (res.code === 'PIN_TOO_WEAK') {
          setNewPin('');
          setConfirmNewPin('');
          setErrorMsg(res.message || 'PIN을 다시 입력해 주세요.');
          return;
        }
        setErrorMsg(res.message || '개인정보 저장에 실패했습니다.');
        return;
      }

      if (res.token) {
        setMemberSessionToken(res.token);
        setSessionToken(res.token);
      }

      const nextName = res.member?.name || trimmedName;
      const nextLast4 =
        res.member?.phoneLast4 || (phoneDigits.length >= 4 ? phoneDigits.slice(-4) : member.phoneLast4);

      const updatedProfile =
        updateBoundDeviceProfile({
          name: nextName,
          phoneLast4: nextLast4,
        }) || getBoundDeviceProfile();

      await sheetsService.refreshRemoteData({ force: true });
      sheetsService.getMembers(true);

      if (updatedProfile) {
        onProfileUpdated(updatedProfile);
      }

      if (showPinChange) {
        setShowPinChange(false);
        setCurrentPin('');
        setNewPin('');
        setConfirmNewPin('');
      }
      setSuccessMsg('개인정보가 저장되었습니다.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAuthCompleted = (profile: BoundDeviceProfile) => {
    const token = getMemberSessionToken();
    setSessionToken(token);
    setPinJustClaimed(true);
    setErrorMsg('');
    setSuccessMsg('PIN 인증이 완료되었습니다. 이제 개인정보를 수정할 수 있습니다.');
    onProfileUpdated(profile);
  };

  return (
    <div
      className="profile-sheet-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="member-profile-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="profile-sheet-content">
        <div className="profile-sheet-header">
          <h2 id="member-profile-sheet-title" className="profile-sheet-title">
            개인정보 관리하기
          </h2>
          <button
            type="button"
            className="profile-sheet-close-btn"
            onClick={onClose}
            aria-label="닫기"
          >
            ×
          </button>
        </div>

        <div className="ma-stack">
          {isPinUnset && (
            <div className="ma-alert ma-alert-warning" role="status">
              보안을 위해 PIN을 먼저 설정해 주세요. PIN 설정을 완료하면 이름·연락처·성별·입단일자를
              수정할 수 있습니다.
            </div>
          )}

          {!isPinUnset && !sessionToken && (
            <div className="ma-alert ma-alert-info" role="status">
              개인정보 수정을 위해 PIN 로그인이 필요합니다.
            </div>
          )}

          {errorMsg && (
            <div className="ma-alert ma-alert-error" role="alert">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="ma-alert ma-alert-success" role="status">
              {successMsg}
            </div>
          )}

          <form className="ma-stack" onSubmit={handleSave}>
            <div className="ma-field">
              <label className="ma-label" htmlFor="profile-edit-name">
                <span>이름</span>
                {!canEdit && <span className="ma-label-badge">잠금</span>}
              </label>
              <input
                id="profile-edit-name"
                type="text"
                className="ma-input"
                value={name}
                disabled={!canEdit || isSaving}
                readOnly={!canEdit}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="ma-field">
              <label className="ma-label" htmlFor="profile-edit-phone">
                <span>연락처</span>
                {!canEdit && <span className="ma-label-badge">잠금</span>}
              </label>
              <input
                id="profile-edit-phone"
                type="tel"
                inputMode="tel"
                className="ma-input"
                placeholder={
                  member.phoneLast4 ? `현재 뒷자리 ${member.phoneLast4} (변경 시 전체 번호 입력)` : '010-0000-0000'
                }
                value={phone}
                maxLength={13}
                disabled={!canEdit || isSaving}
                readOnly={!canEdit}
                onChange={(e) => setPhone(formatPhoneNumber(e.target.value))}
              />
            </div>

            <div className="ma-field">
              <label className="ma-label" htmlFor="profile-edit-gender">
                <span>성별</span>
                {!canEdit && <span className="ma-label-badge">잠금</span>}
              </label>
              <input
                id="profile-edit-gender"
                type="text"
                className="ma-input"
                placeholder="예: 여성, 남성 또는 자유 입력"
                value={gender}
                disabled={!canEdit || isSaving}
                readOnly={!canEdit}
                onChange={(e) => setGender(e.target.value)}
              />
            </div>

            <div className="ma-field">
              <label className="ma-label" htmlFor="profile-edit-joined-at">
                <span>입단일자</span>
                {!canEdit && <span className="ma-label-badge">잠금</span>}
              </label>
              <input
                id="profile-edit-joined-at"
                type="date"
                className="ma-input"
                value={joinedAt}
                disabled={!canEdit || isSaving}
                readOnly={!canEdit}
                onChange={(e) => setJoinedAt(e.target.value)}
              />
            </div>

            {canEdit && (
              <>
                <button
                  type="button"
                  className="ma-btn ma-btn-secondary"
                  onClick={() => {
                    setShowPinChange((v) => !v);
                    setCurrentPin('');
                    setNewPin('');
                    setConfirmNewPin('');
                    setErrorMsg('');
                  }}
                >
                  {showPinChange ? 'PIN 변경 접기' : 'PIN 변경하기'}
                </button>

                {showPinChange && (
                  <div className="ma-list-card">
                    <PinKeypad
                      value={currentPin}
                      onChange={setCurrentPin}
                      label="현재 6자리 PIN"
                      inputId="profile-current-pin"
                      disabled={isSaving}
                    />
                    <PinKeypad
                      value={newPin}
                      onChange={setNewPin}
                      label="새 6자리 PIN"
                      inputId="profile-new-pin"
                      disabled={isSaving}
                    />
                    <PinKeypad
                      value={confirmNewPin}
                      onChange={setConfirmNewPin}
                      label="새 6자리 PIN 확인"
                      inputId="profile-confirm-new-pin"
                      disabled={isSaving}
                    />
                  </div>
                )}

                <button type="submit" className="ma-btn ma-btn-primary" disabled={isSaving}>
                  {isSaving ? '저장 중...' : '변경사항 저장'}
                </button>
              </>
            )}
          </form>

          {isPinUnset && (
            <div className="ma-list-card">
              <MemberClaimPinForm
                initialName={member.name}
                initialPhone={member.phone || ''}
                readOnlyName={true}
                requireClaimCode={forceClaimReset || member.pinMustReset === true}
                onSuccess={handleAuthCompleted}
              />
            </div>
          )}

          {!isPinUnset && !sessionToken && (
            <div className="ma-list-card">
              <MemberPinLoginForm
                initialName={member.name}
                initialPhone={member.phone || ''}
                readOnlyIdentity={true}
                onSuccess={handleAuthCompleted}
                onSwitchToClaim={() => setForceClaimReset(true)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
