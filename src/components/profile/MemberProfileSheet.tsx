import React, { useEffect, useRef, useState } from 'react';
import {
  clearMemberSessionToken,
  getBoundDeviceProfile,
  getMemberSessionToken,
  setMemberSessionToken,
  updateBoundDeviceProfile,
} from '../../services/auth';
import type { MemberUpdateProfilePayload } from '../../services/memberAuth';
import { sheetsService } from '../../services/sheets';
import { useSheetTransition } from '../../hooks/useSheetTransition';
import type { BoundDeviceProfile, Member } from '../../types/rollbook';
import { formatPhoneNumber } from '../../utils/memberPhone';
import { MemberPinLoginForm } from '../auth/MemberPinLoginForm';
import { GenderToggle } from '../common/GenderToggle';
import { PinChangeWizard } from './PinChangeWizard';
import { ProfilePasswordGate } from './ProfilePasswordGate';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/authScreens.css';
import '../../styles/v3/profileSheet.css';

export interface MemberProfileSheetProps {
  member: Member;
  onClose: () => void;
  onProfileUpdated: (profile: BoundDeviceProfile) => void;
  onOpenPinSetup?: () => void;
}

type PhoneLoadState = 'idle' | 'loading' | 'loaded' | 'error';

const MemberProfileSheetBody: React.FC<MemberProfileSheetProps> = ({
  member,
  onClose,
  onProfileUpdated,
  onOpenPinSetup,
}) => {
  const { phaseClass, requestClose } = useSheetTransition(onClose);
  const [sessionToken, setSessionToken] = useState<string | null>(() => getMemberSessionToken());
  const [pinJustClaimed, setPinJustClaimed] = useState(false);

  const isPinUnset =
    !pinJustClaimed && (member.hasPin === false || member.pinMustReset === true);
  const canEdit = !isPinUnset && Boolean(sessionToken);

  const initialNameRef = useRef(member.name.trim());
  const initialGenderRef = useRef((member.gender || '').trim());
  const initialJoinedAtRef = useRef((member.joinedAt || '').slice(0, 10));
  const initialPhoneRef = useRef(member.phone ? formatPhoneNumber(member.phone) : '');

  const [name, setName] = useState(member.name);
  const [phone, setPhone] = useState(member.phone ? formatPhoneNumber(member.phone) : '');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [phoneLoadState, setPhoneLoadState] = useState<PhoneLoadState>('idle');
  const [gender, setGender] = useState(member.gender || '');
  const [genderTouched, setGenderTouched] = useState(false);
  const [joinedAt, setJoinedAt] = useState((member.joinedAt || '').slice(0, 10));

  const [showPinChange, setShowPinChange] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const phoneTouchedRef = useRef(false);

  // R14-1, R14-2: 세션 토큰이 있으면 열릴 때 memberSessionCheck로 본인 phone을 받아 채운다(저장소·members 미저장).
  useEffect(() => {
    if (!canEdit || !sessionToken) return;
    let cancelled = false;
    setPhoneLoadState('loading');

    void sheetsService
      .memberSessionCheck(sessionToken)
      .then((res) => {
        if (cancelled) return;
        if (!res.success || !res.valid) {
          if (res.code === 'MEMBER_AUTH_REQUIRED') {
            clearMemberSessionToken();
            setSessionToken(null);
            setPhoneLoadState('idle');
            return;
          }
          setPhoneLoadState('error');
          return;
        }
        const fetchedPhone = res.member?.phone ? formatPhoneNumber(res.member.phone) : '';
        initialPhoneRef.current = fetchedPhone;
        if (!phoneTouchedRef.current && fetchedPhone) {
          setPhone(fetchedPhone);
        }
        setPhoneLoadState('loaded');
      })
      .catch(() => {
        if (!cancelled) {
          setPhoneLoadState('error');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canEdit, sessionToken]);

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
    if (phoneTouched && phone.trim() && (phoneDigits.length < 10 || phoneDigits.length > 11)) {
      setErrorMsg('연락처는 10~11자리 휴대폰 번호로 입력해 주세요.');
      return;
    }

    if (joinedAt.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(joinedAt.trim())) {
      setErrorMsg('입단일자는 YYYY-MM-DD 형식으로 입력해 주세요.');
      return;
    }

    // R14-2, R14-3: 바뀐 칸만 전송. 번호 로딩 중/실패/빈칸이면 phone 키 미전송. 성별 미변경이면 gender 키 미전송.
    const payload: MemberUpdateProfilePayload = { memberToken: sessionToken };
    let changedCount = 0;

    if (trimmedName !== initialNameRef.current) {
      payload.name = trimmedName;
      changedCount += 1;
    }
    if (phoneTouched && phoneDigits.length >= 10) {
      const formatted = formatPhoneNumber(phoneDigits);
      if (formatted !== initialPhoneRef.current) {
        payload.phone = formatted;
        changedCount += 1;
      }
    }
    if (genderTouched && gender.trim() !== initialGenderRef.current) {
      payload.gender = gender.trim();
      changedCount += 1;
    }
    if (joinedAt.trim() && joinedAt.trim() !== initialJoinedAtRef.current) {
      payload.joinedAt = joinedAt.trim();
      changedCount += 1;
    }

    if (changedCount === 0) {
      setSuccessMsg('변경된 내용이 없습니다.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await sheetsService.memberUpdateProfile(payload);

      if (!res.success) {
        if (res.code === 'MEMBER_AUTH_REQUIRED') {
          clearMemberSessionToken();
          setSessionToken(null);
        }
        setErrorMsg(res.message || '개인정보 저장에 실패했습니다.');
        return;
      }

      if (res.token) {
        setMemberSessionToken(res.token);
        setSessionToken(res.token);
      }

      if (payload.name) initialNameRef.current = payload.name;
      if (payload.phone) initialPhoneRef.current = payload.phone;
      if (payload.gender !== undefined) initialGenderRef.current = payload.gender;
      if (payload.joinedAt) initialJoinedAtRef.current = payload.joinedAt;
      setPhoneTouched(false);
      phoneTouchedRef.current = false;
      setGenderTouched(false);

      const nextName = res.member?.name || trimmedName;
      const nextLast4 =
        res.member?.phoneLast4 ||
        (phoneDigits.length >= 4 ? phoneDigits.slice(-4) : member.phoneLast4);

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
    setSuccessMsg('비밀번호 인증이 완료되었습니다. 이제 개인정보를 수정할 수 있습니다.');
    onProfileUpdated(profile);
  };

  const phonePlaceholder =
    phoneLoadState === 'loading'
      ? '불러오는 중…'
      : member.phoneLast4
        ? `현재 뒷자리 ${member.phoneLast4} (변경 시 전체 번호 입력)`
        : '010-0000-0000';

  return (
    <>
      <div
        className={`mc-sheet-backdrop ${phaseClass}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-profile-sheet-title"
        onClick={(e) => {
          if (e.target === e.currentTarget) requestClose();
        }}
      >
        <div className="mc-sheet-panel">
          <div className="profile-sheet-header">
            <h2 id="member-profile-sheet-title" className="profile-sheet-title">
              개인정보 관리하기
            </h2>
            <button
              type="button"
              className="profile-sheet-close-btn"
              onClick={requestClose}
              aria-label="닫기"
            >
              ×
            </button>
          </div>

          <div className="ma-stack">
            {isPinUnset && (
              <div className="ma-alert ma-alert-warning" role="status">
                보안을 위해 비밀번호를 먼저 설정해 주세요. 비밀번호 설정을 완료하면 이름·연락처·성별·입단일자를
                수정할 수 있습니다.
              </div>
            )}

            {!isPinUnset && !sessionToken && (
              <div className="ma-alert ma-alert-info" role="status">
                개인정보 수정을 위해 비밀번호 로그인이 필요합니다.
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
              <div className="profile-sheet-pair-row">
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
                  <span className="ma-label">
                    <span>성별</span>
                    {!canEdit && <span className="ma-label-badge">잠금</span>}
                  </span>
                  <GenderToggle
                    value={gender}
                    disabled={!canEdit || isSaving}
                    onChange={(next) => {
                      setGender(next);
                      setGenderTouched(true);
                    }}
                  />
                </div>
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
                  placeholder={phonePlaceholder}
                  value={phone}
                  maxLength={13}
                  disabled={!canEdit || isSaving}
                  readOnly={!canEdit}
                  onChange={(e) => {
                    setPhone(formatPhoneNumber(e.target.value));
                    setPhoneTouched(true);
                    phoneTouchedRef.current = true;
                  }}
                />
                {phoneLoadState === 'error' && !phoneTouched && (
                  <p className="profile-sheet-phone-hint" role="status">
                    연락처를 불러오지 못했습니다.
                  </p>
                )}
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
                  <button type="submit" className="ma-btn ma-btn-primary" disabled={isSaving}>
                    {isSaving ? '저장 중...' : '저장'}
                  </button>
                  <button
                    type="button"
                    className="ma-btn ma-btn-secondary"
                    disabled={isSaving}
                    onClick={() => {
                      setErrorMsg('');
                      setSuccessMsg('');
                      setShowPinChange(true);
                    }}
                  >
                    비밀번호 변경
                  </button>
                </>
              )}
            </form>

            {isPinUnset && (
              <div className="ma-list-card">
                <p className="ma-help">
                  비밀번호 설정을 완료하면 이름·연락처·성별·입단일자를 수정할 수 있습니다.
                </p>
                <button
                  type="button"
                  className="ma-btn ma-btn-primary"
                  onClick={() => {
                    onClose();
                    onOpenPinSetup?.();
                  }}
                >
                  비밀번호 만들기
                </button>
              </div>
            )}

            {!isPinUnset && !sessionToken && (
              <div className="ma-list-card">
                <MemberPinLoginForm
                  initialName={member.name}
                  readOnlyIdentity={true}
                  onSuccess={handleAuthCompleted}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {showPinChange && sessionToken && (
        <PinChangeWizard
          memberToken={sessionToken}
          onBack={() => setShowPinChange(false)}
          onTokenUpdated={(nextToken) => setSessionToken(nextToken)}
          onPinLocked={(msg) => {
            setShowPinChange(false);
            setErrorMsg(msg);
          }}
          onSessionExpired={(msg) => {
            clearMemberSessionToken();
            setSessionToken(null);
            setShowPinChange(false);
            setErrorMsg(msg);
          }}
        />
      )}
    </>
  );
};

/**
 * 개인정보 관리하기: 비밀번호가 설정된 단원은 열 때마다 비밀번호를 먼저 확인하고(전체 화면),
 * 통과해야 수정 화면이 나온다. 비밀번호가 없는 단원은 설정 안내가 있는 화면을 바로 보여 준다.
 */
export const MemberProfileSheet: React.FC<MemberProfileSheetProps> = (props) => {
  const [unlocked, setUnlocked] = useState(false);
  const { member, onClose, onProfileUpdated } = props;
  const hasNoPassword = member.hasPin === false || member.pinMustReset === true;

  if (!hasNoPassword && !unlocked) {
    return (
      <ProfilePasswordGate
        memberName={member.name}
        onCancel={onClose}
        onVerified={(profile) => {
          onProfileUpdated(profile);
          setUnlocked(true);
        }}
      />
    );
  }
  return <MemberProfileSheetBody {...props} />;
};
