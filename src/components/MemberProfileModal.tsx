import React, { useEffect, useMemo, useState } from 'react';
import type { Member, Schedule, RawAttendanceLog, PartType, MemberStatus, RoleType, MemberStatusHistory } from '../types/rollbook';
import { formatMatrixHeaderDate, getKSTTimestampString, getKSTDateString, addDaysKST, normalizeToKSTTimestamp } from '../utils/date';
import { calculateCumulativeAttendanceWithLifecycle } from '../utils/attendanceStats';
import { formatPhoneNumber, resolvePhoneForSubmit } from '../utils/memberPhone';
import { sheetsService } from '../services/sheets';
import { RoundDatePicker } from './RoundDatePicker';
import { GenderToggle } from './common/GenderToggle';
import '../styles/v3/profileSheet.css';

function addMonthsKST(dateStr: string, months: number): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return getKSTDateString();
  const [y, m, d] = dateStr.split('-').map(Number);
  const target = new Date(y, m - 1 + months, d, 12, 0, 0);
  return getKSTDateString(target);
}

interface MemberProfileModalProps {
  member: Member | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (
    updated: Member,
    historyItem?: MemberStatusHistory,
    historyItems?: MemberStatusHistory[]
  ) => Promise<void>;
  onDelete?: (memberId: string) => Promise<void>;
  schedules?: Schedule[];
  logs?: RawAttendanceLog[];
}

export const MemberProfileModal: React.FC<MemberProfileModalProps> = (props) => {
  if (!props.isOpen || !props.member) return null;
  return <MemberProfileModalContent key={props.member.id} {...props} member={props.member} />;
};

const getTodayDateString = () => getKSTDateString();

const MemberProfileModalContent: React.FC<MemberProfileModalProps & { member: Member }> = ({
  member,
  onClose,
  onSave,
  onDelete,
  schedules = [],
  logs: _logs = [],
}) => {
  const [todayStr] = useState(getTodayDateString);
  const [currentNow, setCurrentNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setCurrentNow(new Date()), 10000);
    return () => clearInterval(timer);
  }, []);

  const [formData, setFormData] = useState<Member>(() => {
    const rawPhone = member.phone ? String(member.phone) : '';
    const rawLast4 = member.phoneLast4 !== undefined && member.phoneLast4 !== null
      ? String(member.phoneLast4)
      : (rawPhone ? rawPhone.replace(/\D/g, '').slice(-4) : '');
    return {
      ...member,
      name: String(member.name || ''),
      phone: rawPhone,
      phoneLast4: rawLast4,
      joinedAt: member.joinedAt ? String(member.joinedAt) : (member.createdAt ? String(member.createdAt).slice(0, 10) : ''),
      memberStatus: member.memberStatus || (member.role === 'ADMIN' ? '선생님' : '정단원'),
      note: member.note ? String(member.note) : '',
      statusHistory: member.statusHistory || [],
    };
  });
  const [genderDirty, setGenderDirty] = useState(false);
  // 신규 단원 추가 모드: 서버 신규 등록 함수(fn_register_member__impl)가 성별을 저장하지 않으므로
  // 이 모드에서는 성별 토글을 숨겨 "눌렀는데 저장 후 비는" 함정을 막는다(Plan 26c R17-1 보완).
  const isNewMember = useMemo(
    () => !sheetsService.getMembers(true, true).some((m) => m.id === member.id),
    [member.id]
  );

  const [initialData] = useState(() => ({
    name: String(member.name || ''),
    part: member.part,
    phone: member.phone ? String(member.phone) : '',
    phoneLast4: member.phoneLast4 !== undefined && member.phoneLast4 !== null ? String(member.phoneLast4) : '',
    memberStatus: member.memberStatus || (member.role === 'ADMIN' ? '선생님' : '정단원'),
    role: member.role,
    joinedAt: member.joinedAt ? String(member.joinedAt) : (member.createdAt ? String(member.createdAt).slice(0, 10) : ''),
    gender: String(member.gender || '').trim(),
    note: member.note ? String(member.note) : '',
  }));

  // 레거시 단원: 전체 번호 없이 뒷자리 4자리만 등록된 경우. 번호를 비워 두어도
  // 기존 뒷자리로 저장되므로 입력을 강제하지 않는다 (T2).
  const [isLegacyPhoneOnly] = useState(
    () =>
      String(member.phone || '').trim() === '' &&
      String(member.phoneLast4 || '').replace(/\D/g, '').length === 4
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const STANDARD_PARTS = ['소프라노', '알토', '테너', '베이스', '선생님', '객원'];
  const [isCustomPart, setIsCustomPart] = useState(
    () => !STANDARD_PARTS.includes(formData.part) && Boolean(formData.part)
  );
  const [customPartInput, setCustomPartInput] = useState(() =>
    !STANDARD_PARTS.includes(formData.part) ? String(formData.part || '') : ''
  );

  const STANDARD_STATUSES = ['정단원', '준단원', '휴단원', '퇴단원', '선생님', '객원'];
  const [isCustomStatus, setIsCustomStatus] = useState(
    () => !STANDARD_STATUSES.includes(formData.memberStatus as string) && Boolean(formData.memberStatus)
  );
  const [customStatusInput, setCustomStatusInput] = useState(() =>
    !STANDARD_STATUSES.includes(formData.memberStatus as string) ? String(formData.memberStatus || '') : ''
  );

  // 특정 기간 한정 적용 (토글) 및 기간 설정 팝업 상태
  const activeCustomHistory = useMemo(() => {
    if (!member.statusHistory || member.statusHistory.length === 0) return null;
    const today = getKSTDateString();
    return (
      member.statusHistory.find(
        (h) => h.startDate <= today && h.endDate >= today && h.endDate !== '2999-12-31'
      ) || null
    );
  }, [member.statusHistory]);

  const [isCustomPeriod, setIsCustomPeriod] = useState<boolean>(() => Boolean(activeCustomHistory));
  const [showPeriodModal, setShowPeriodModal] = useState<boolean>(false);
  const [historyStartDate, setHistoryStartDate] = useState<string>(
    () => activeCustomHistory?.startDate || getTodayDateString()
  );
  const [historyEndDate, setHistoryEndDate] = useState<string>(
    () => activeCustomHistory?.endDate || '2999-12-31'
  );
  const [historyReason, setHistoryReason] = useState<string>(
    () => activeCustomHistory?.reason || ''
  );

  // 팝업 모달 내부 작업용 임시 상태
  const [modalStartDate, setModalStartDate] = useState<string>(getTodayDateString);
  const [modalEndDate, setModalEndDate] = useState<string>(() => addMonthsKST(getTodayDateString(), 3));
  const [modalReason, setModalReason] = useState<string>('');
  const [modalError, setModalError] = useState<string>('');

  // 토글 스위치 클릭 핸들러
  const handleToggleCustomPeriod = () => {
    if (isCustomPeriod) {
      setIsCustomPeriod(false);
      setHistoryEndDate('2999-12-31');
      setHistoryReason('');
    } else {
      setModalStartDate(historyStartDate || todayStr);
      setModalEndDate(historyEndDate !== '2999-12-31' ? historyEndDate : addMonthsKST(todayStr, 3));
      setModalReason(historyReason || '');
      setModalError('');
      setShowPeriodModal(true);
    }
  };

  // 팝업 모달 열기 (요약 카드 또는 수정 버튼 클릭 시)
  const handleOpenPeriodModal = () => {
    setModalStartDate(historyStartDate || todayStr);
    setModalEndDate(historyEndDate !== '2999-12-31' ? historyEndDate : addMonthsKST(todayStr, 3));
    setModalReason(historyReason || '');
    setModalError('');
    setShowPeriodModal(true);
  };

  // 팝업 모달 취소
  const handleCancelPeriodModal = () => {
    setModalError('');
    setShowPeriodModal(false);
    if (historyEndDate === '2999-12-31' && !activeCustomHistory) {
      setIsCustomPeriod(false);
    }
  };

  // 팝업 모달 적용 완료
  const handleApplyPeriodModal = () => {
    if (!modalStartDate) {
      setModalError('적용 시작일을 선택해주세요.');
      return;
    }
    if (modalEndDate !== '2999-12-31' && modalEndDate < modalStartDate) {
      setModalError('적용 종료일은 시작일보다 빠를 수 없습니다.');
      return;
    }
    setHistoryStartDate(modalStartDate);
    setHistoryEndDate(modalEndDate || '2999-12-31');
    setHistoryReason(modalReason.trim());
    setIsCustomPeriod(true);
    setModalError('');
    setShowPeriodModal(false);
  };

  // 변경 사항(isDirty) 감지 (모든 필드 안전 문자열 변환 후 trim)
  const isDirty = useMemo(() => {
    return (
      String(formData.name || '').trim() !== String(initialData.name || '').trim() ||
      formData.part !== initialData.part ||
      String(formData.phone || '').trim() !== String(initialData.phone || '').trim() ||
      String(formData.phoneLast4 || '').trim() !== String(initialData.phoneLast4 || '').trim() ||
      formData.memberStatus !== initialData.memberStatus ||
      formData.role !== initialData.role ||
      String(formData.joinedAt || '') !== String(initialData.joinedAt || '') ||
      String(formData.gender || '').trim() !== String(initialData.gender || '').trim() ||
      String(formData.note || '').trim() !== String(initialData.note || '').trim() ||
      isCustomPeriod !== Boolean(activeCustomHistory) ||
      (isCustomPeriod && (
        historyStartDate !== (activeCustomHistory?.startDate || todayStr) ||
        historyEndDate !== (activeCustomHistory?.endDate || '2999-12-31') ||
        historyReason !== (activeCustomHistory?.reason || '')
      ))
    );
  }, [formData, initialData, isCustomPeriod, activeCustomHistory, historyStartDate, todayStr, historyEndDate, historyReason]);

  // 안전 닫기 핸들러 (수정사항 존재 시 확인창 표시)
  const handleAttemptClose = () => {
    if (isDirty) {
      setShowDiscardConfirm(true);
    } else {
      onClose();
    }
  };

  // 단원의 출결 통계 계산 (단일 통합 엔진 calculateCumulativeAttendanceWithLifecycle 기반 SSOT)
  const { attendedCount, attendanceRate, totalPastSessions } = useMemo(() => {
    const summaries = calculateCumulativeAttendanceWithLifecycle(
      [formData],
      schedules,
      sheetsService.getLogs(),
      getKSTDateString(currentNow),
      sheetsService.getRSVPVotes(),
      sheetsService.getConfig().lateGraceMinutes ?? 10,
      sheetsService.getMembers(true, true),
      currentNow
    );
    const summary = summaries[0];
    if (!summary) {
      return { attendedCount: 0, attendanceRate: 100, totalPastSessions: 0 };
    }
    return {
      attendedCount: summary.attended + summary.late,
      attendanceRate: summary.attendanceRate,
      totalPastSessions: summary.totalSessions,
    };
  }, [schedules, formData, currentNow]);

  // 최신순 일정 정렬
  const sortedSchedules = useMemo(() => {
    return [...schedules].sort((a, b) => b.date.localeCompare(a.date));
  }, [schedules]);

  const handlePhoneInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = formatPhoneNumber(e.target.value);
    const digits = formatted.replace(/\D/g, '');
    const last4 = digits.length >= 4 ? digits.slice(-4) : digits;
    setFormData((prev) => ({
      ...prev,
      phone: formatted,
      phoneLast4: last4,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!String(formData.name || '').trim()) {
      setErrorMessage('단원 이름을 입력해주세요.');
      return;
    }

    // 레거시 단원은 전체 번호 없이 뒷자리 4자리만 있다. 번호를 건드리지 않았다면
    // 기존 뒷자리를 보존하고 저장을 허용한다 (파트·상태만 바꾸는 경우 차단 방지).
    const phoneResolution = resolvePhoneForSubmit(
      String(formData.phone || ''),
      String(initialData.phoneLast4 || '')
    );
    if (!phoneResolution.ok) {
      setErrorMessage(phoneResolution.error || '연락처를 확인해주세요.');
      return;
    }

    const finalPhone = phoneResolution.phone;
    const finalLast4 = phoneResolution.phoneLast4;
    const finalPart = isCustomPart ? (customPartInput.trim() || '기타') : formData.part;

    let newHistoryItem: MemberStatusHistory | undefined;
    let pendingHistoryItems: MemberStatusHistory[] = [];
    let currentHistories = formData.statusHistory ? [...formData.statusHistory] : [];
    const isStatusChanged = formData.memberStatus !== initialData.memberStatus;
    const isPartChanged = finalPart !== initialData.part;

    if (isCustomPeriod) {
      // 1. 특정 기간 한정 적용 (토글 ON): 사용자가 팝업에서 지정한 기간과 사유로 등록
      const targetStart = historyStartDate.trim() || todayStr;
      const targetEnd = historyEndDate.trim() || '2999-12-31';
      const prevDayStr = addDaysKST(targetStart, -1);

      currentHistories = currentHistories.map((h) => {
        if (h.endDate >= targetStart) {
          return { ...h, endDate: h.startDate < targetStart ? prevDayStr : targetStart };
        }
        return h;
      });

      const newHistoryItems: MemberStatusHistory[] = [];
      newHistoryItem = {
        id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        memberId: formData.id,
        status: formData.memberStatus || '정단원',
        part: finalPart as PartType,
        startDate: targetStart,
        endDate: targetEnd,
        reason: historyReason.trim() || `[${formData.memberStatus}] 특정 기간 한정 적용`,
        createdAt: getKSTTimestampString(),
      };
      currentHistories.push(newHistoryItem);
      newHistoryItems.push(newHistoryItem);

      // 기간이 명시적으로 종료되는 경우: 기간 종료 익일부로 기존 상태(예: 정단원)로의 자동 복귀 이력도 함께 생성
      if (targetEnd < '2999-12-31') {
        const returnDate = addDaysKST(targetEnd, 1);
        const returnStatus = initialData.memberStatus || '정단원';
        const returnItem: MemberStatusHistory = {
          id: `hist_${Date.now() + 1}_${Math.random().toString(36).substring(2, 6)}`,
          memberId: formData.id,
          status: returnStatus,
          part: (initialData.part || finalPart) as PartType,
          startDate: returnDate,
          endDate: '2999-12-31',
          reason: `[자동복귀] ${formData.memberStatus} 기간 만료에 따른 [${returnStatus}] 원상 복귀`,
          createdAt: getKSTTimestampString(),
        };
        currentHistories.push(returnItem);
        newHistoryItems.push(returnItem);
      }
      pendingHistoryItems = newHistoryItems;
    } else if (isStatusChanged || isPartChanged) {
      // 2. 토글이 꺼져 있어도 상태나 파트가 변경된 경우: DB기록에는 항상 100% 무조건 누적 저장!
      // 과거의 무한 열린 이력(2999-12-31)이 미래 일정을 가로막지 않도록 어제 날짜로 자동 마감하고 새 상태 등록
      const yesterday = addDaysKST(todayStr, -1);
      currentHistories = currentHistories.map((h) => {
        if (h.endDate >= todayStr) {
          return { ...h, endDate: yesterday };
        }
        return h;
      });

      newHistoryItem = {
        id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        memberId: formData.id,
        status: formData.memberStatus || '정단원',
        part: finalPart as PartType,
        startDate: todayStr,
        endDate: '2999-12-31',
        reason: isStatusChanged 
          ? `단원 상태를 [${formData.memberStatus}]으로 변경`
          : `단원 파트를 [${finalPart}]으로 변경`,
        createdAt: getKSTTimestampString(),
      };
      currentHistories.push(newHistoryItem);
      pendingHistoryItems = [newHistoryItem];
    }

    const { gender: currentGender, ...restFormData } = formData;
    const updatedMember: Member = {
      ...restFormData,
      name: String(formData.name || '').trim(),
      part: finalPart as PartType,
      phone: finalPhone,
      phoneLast4: finalLast4,
      note: String(formData.note || '').trim(),
      statusHistory: currentHistories,
      ...(genderDirty ? { gender: currentGender } : {}),
    };

    try {
      setIsSubmitting(true);
      setErrorMessage('');
      await onSave(
        updatedMember,
        newHistoryItem,
        pendingHistoryItems.length > 0 ? pendingHistoryItems : undefined
      );
      onClose();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : '저장 중 오류가 발생했습니다.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!onDelete || !member) return;
    try {
      setIsSubmitting(true);
      await onDelete(member.id);
      onClose();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : '삭제 중 오류가 발생했습니다.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={handleAttemptClose}>
      <div
        className="modal-container member-profile-modal-modern"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="modal-header-modern">
          <div className="profile-header-meta">
            <span className="profile-pill-tag">{formData.part}</span>
            <div className="profile-header-title-wrap">
              <h2 className="modal-heading-name">{formData.name}</h2>
              <span className="modal-heading-sub">인적사항 상세</span>
            </div>
          </div>
          <button
            type="button"
            className="btn-modal-round-close"
            onClick={handleAttemptClose}
            aria-label="닫기"
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div className="modal-body-scrollable">
          {errorMessage && (
            <div className="profile-alert-danger">
              ⚠️ {errorMessage}
            </div>
          )}

          {/* R17-2: 읽기 전용 비밀번호·동의 상태 줄 */}
          <div className="admin-member-info-strip" role="status">
            <span>
              {member.hasPin === true
                ? member.privacyAgreedAt && member.privacyAgreedAt.trim()
                  ? `비밀번호 설정됨 · 동의일 ${member.privacyAgreedAt.trim().slice(0, 10)}`
                  : '비밀번호 설정됨'
                : '비밀번호 미설정'}
            </span>
          </div>

          {/* Quick Stats Summary Card (Toss Minimalist) */}
          <div className="profile-stats-card-modern">
            <div className="stat-col">
              <span className="stat-label-modern">나의 출석률</span>
              <strong className="stat-value-highlight">{attendanceRate}%</strong>
            </div>
            <div className="stat-v-divider" />
            <div className="stat-col">
              <span className="stat-label-modern">인정 출석</span>
              <strong className="stat-value-modern">{attendedCount}회</strong>
            </div>
            <div className="stat-v-divider" />
            <div className="stat-col">
              <span className="stat-label-modern">총 연습 회차</span>
              <strong className="stat-value-modern">{totalPastSessions}회</strong>
            </div>
          </div>

          <form id="member-profile-form" onSubmit={handleSubmit} className="modern-form-wrapper">
            <div className="form-responsive-grid">
              <div className="admin-form-pair-row">
                <div className="modern-field-group">
                  <label className="modern-field-label">단원명 *</label>
                  <input
                    type="text"
                    className="modern-input"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="예: 김하은"
                    required
                  />
                </div>

                <div className="modern-field-group">
                  <label className="modern-field-label">파트 *</label>
                  <div className="modern-select-wrapper">
                    <select
                      className="modern-select"
                      value={isCustomPart ? '__CUSTOM__' : formData.part}
                      onChange={(e) => {
                        if (e.target.value === '__CUSTOM__') {
                          setIsCustomPart(true);
                        } else {
                          setIsCustomPart(false);
                          setFormData({ ...formData, part: e.target.value as PartType });
                        }
                      }}
                    >
                      {STANDARD_PARTS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                      {!STANDARD_PARTS.includes(formData.part) && Boolean(formData.part) && (
                        <option value={formData.part}>{formData.part} (기존 지정)</option>
                      )}
                      <option value="__CUSTOM__">✏️ 직접 입력</option>
                    </select>
                  </div>
                </div>
              </div>

              {isCustomPart && (
                <div className="admin-form-full-row">
                  <input
                    type="text"
                    className="modern-input"
                    value={customPartInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomPartInput(val);
                      setFormData((prev) => ({ ...prev, part: (val.trim() || '기타') as PartType }));
                    }}
                    placeholder="새 파트명 직접 입력 (예: 카운터테너, 반주자, 임원)"
                    required={isCustomPart}
                    autoFocus
                  />
                </div>
              )}

              <div className={`admin-form-pair-row${isNewMember ? ' is-single' : ''}`}>
                <div className="modern-field-group">
                  <label className="modern-field-label">연락처 *</label>
                  <input
                    type="tel"
                    className="modern-input"
                    value={formData.phone || ''}
                    onChange={handlePhoneInputChange}
                    placeholder={isLegacyPhoneOnly ? '010-0000-0000 (변경할 때만 입력)' : '010-0000-0000'}
                    maxLength={13}
                    required={!isLegacyPhoneOnly}
                  />
                  {isLegacyPhoneOnly && (
                    <span className="modern-input-hint">
                      기존 번호(뒷자리: ****-{initialData.phoneLast4})가 보존됩니다. 변경하려면 전체 11자리를 입력하세요.
                    </span>
                  )}
                </div>

                {!isNewMember && (
                  <div className="modern-field-group">
                    <span className="modern-field-label">성별</span>
                    <GenderToggle
                      value={formData.gender || ''}
                      onChange={(next) => {
                        setFormData((prev) => ({ ...prev, gender: next }));
                        setGenderDirty(true);
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="modern-field-group full-width">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label className="modern-field-label">단원 상태 구분 *</label>
                  <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                    현재: <strong style={{ color: '#1e293b' }}>{formData.memberStatus || '정단원'}</strong>
                  </span>
                </div>

                {/* 가로 일체형 세그먼트 토글 바 (iOS/토스 스타일) */}
                <div
                  className="status-segmented-control"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    background: '#f1f5f9',
                    borderRadius: '12px',
                    padding: '4px',
                    gap: '2px',
                    border: '1px solid #e2e8f0',
                    marginTop: '6px',
                    overflowX: 'auto',
                    scrollbarWidth: 'none',
                  }}
                >
                  {[
                    { key: '정단원', label: '정단원' },
                    { key: '준단원', label: '준단원' },
                    { key: '휴단원', label: '휴단' },
                    { key: '퇴단원', label: '퇴단' },
                    { key: '선생님', label: '선생님' },
                    { key: '객원', label: '객원' },
                    { key: '__CUSTOM__', label: '✏️ 기타' },
                  ].map((chip) => {
                    const isSelected = chip.key === '__CUSTOM__'
                      ? isCustomStatus
                      : (!isCustomStatus && (formData.memberStatus === chip.key || (chip.key === '휴단원' && formData.memberStatus === '휴단') || (chip.key === '퇴단원' && formData.memberStatus === '퇴단')));

                    return (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={() => {
                          if (chip.key === '__CUSTOM__') {
                            setIsCustomStatus(true);
                            if (customStatusInput.trim()) {
                              setFormData((prev) => ({ ...prev, memberStatus: customStatusInput.trim() as MemberStatus }));
                            }
                          } else {
                            setIsCustomStatus(false);
                            setFormData((prev) => ({ ...prev, memberStatus: chip.key as MemberStatus }));
                          }
                        }}
                        style={{
                          flex: 1,
                          minWidth: '44px',
                          minHeight: '38px',
                          padding: '6px 4px',
                          borderRadius: '8px',
                          border: 'none',
                          background: isSelected ? '#ffffff' : 'transparent',
                          color: isSelected ? '#1d4ed8' : '#64748b',
                          fontWeight: isSelected ? 700 : 500,
                          fontSize: '0.84rem',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          whiteSpace: 'nowrap',
                          boxShadow: isSelected
                            ? '0 1px 3px rgba(0, 0, 0, 0.1), 0 1px 2px rgba(0, 0, 0, 0.06)'
                            : 'none',
                          transition: 'all 0.18s cubic-bezier(0.4, 0, 0.2, 1)',
                        }}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>

                {isCustomStatus && (
                  <input
                    type="text"
                    className="modern-input"
                    style={{ marginTop: '8px' }}
                    value={customStatusInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomStatusInput(val);
                      setFormData((prev) => ({ ...prev, memberStatus: (val.trim() || '기타') as MemberStatus }));
                    }}
                    placeholder="단원 상태 직접 입력 (예: 임원진, 특별휴단, 명예단원)"
                    required={isCustomStatus}
                    autoFocus
                  />
                )}

                {/* 특정 기간 한정 적용 토글 및 설명 카드 (스크린샷 2 일치) */}
                <div
                  className={`period-setting-toggle-box ${isCustomPeriod ? 'active' : ''}`}
                  style={{
                    marginTop: '12px',
                    padding: '12px 14px',
                    background: isCustomPeriod ? '#f0fdf4' : '#f8fafc',
                    border: isCustomPeriod ? '1px solid #86efac' : '1px solid #e2e8f0',
                    borderRadius: '10px',
                    transition: 'all 0.2s ease',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: 'pointer',
                    }}
                    onClick={handleToggleCustomPeriod}
                  >
                    <div>
                      <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span>🕒</span>
                        <span>특정 기간 한정 적용</span>
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '3px' }}>
                        {isCustomPeriod
                          ? `[${formData.memberStatus}] 상태를 지정된 기간 동안만 임시 적용합니다.`
                          : '기본 상시 적용 (상태 변경 시 시트 DB 이력에 항상 자동 기록됩니다)'}
                      </div>
                    </div>
                    <div className="modern-switch" style={{ marginLeft: '12px', flexShrink: 0 }}>
                      <input
                        type="checkbox"
                        id="toggle-custom-period"
                        checked={isCustomPeriod}
                        onChange={(e) => {
                          e.stopPropagation();
                          handleToggleCustomPeriod();
                        }}
                      />
                      <span className="modern-switch-slider" />
                    </div>
                  </div>

                  {isCustomPeriod && (
                    <div
                      className="period-summary-card"
                      style={{
                        marginTop: '10px',
                        paddingTop: '8px',
                        borderTop: '1px dashed #bbf7d0',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: '#15803d', fontWeight: 600 }}>
                        <span className="period-badge" style={{ padding: '1px 5px', fontSize: '0.7rem' }}>기간 한정</span>
                        <span>{historyStartDate} ~ {historyEndDate === '2999-12-31' ? '무기한' : historyEndDate}</span>
                        {historyReason && <span style={{ color: '#64748b', fontWeight: 400 }}>({historyReason})</span>}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenPeriodModal();
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#047857',
                          fontWeight: 700,
                          fontSize: '0.78rem',
                          cursor: 'pointer',
                          textDecoration: 'underline',
                          padding: '2px 4px',
                        }}
                      >
                        수정
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="admin-form-pair-row">
                <div className="modern-field-group">
                  <label className="modern-field-label">시스템 역할</label>
                  <div className="modern-select-wrapper">
                    <select
                      className="modern-select"
                      value={formData.role}
                      onChange={(e) =>
                        setFormData({ ...formData, role: e.target.value as RoleType })
                      }
                    >
                      <option value="MEMBER">일반 단원</option>
                      <option value="ADMIN">관리자·선생님</option>
                      <option value="GUEST">객원</option>
                    </select>
                  </div>
                </div>

                <div className="modern-field-group">
                  <label className="modern-field-label">입단일</label>
                  <RoundDatePicker
                    value={formData.joinedAt || ''}
                    onChange={(date) => setFormData({ ...formData, joinedAt: date })}
                    placeholder="입단일 선택"
                  />
                </div>
              </div>
            </div>

            <div className="modern-field-group" style={{ marginTop: '12px' }}>
              <label className="modern-field-label">특이사항 / 메모 (직책, 담당 역할 등)</label>
              <textarea
                className="modern-textarea"
                rows={2}
                value={formData.note || ''}
                onChange={(e) => setFormData({ ...formData, note: e.target.value })}
                placeholder="예: 파트장, 악보계, 총무, 10월 둘째주 해외출장 등"
              />
            </div>
          </form>

          {/* Status & Part Lifecycle History Timeline */}
          {formData.statusHistory && formData.statusHistory.length > 0 && (
            <div className="profile-section-block" style={{ marginTop: '16px', marginBottom: '16px' }}>
              <div className="attendance-section-title-row">
                <h4 className="section-title-compact">🕒 상태 및 파트 변경 이력</h4>
                <span className="section-subtitle-compact">총 {formData.statusHistory.length}건 기록됨</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
                {formData.statusHistory.map((hist, idx) => (
                  <div
                    key={hist.id || idx}
                    style={{
                      padding: '10px 14px',
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: '8px',
                      fontSize: '0.85rem',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '6px',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                        <span style={{ fontWeight: 700, color: '#1e293b' }}>
                          {hist.status} ({hist.part})
                        </span>
                        <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                          {hist.startDate} ~ {hist.endDate === '2999-12-31' ? '영구' : hist.endDate}
                        </span>
                      </div>
                      {hist.reason && (
                        <div style={{ fontSize: '0.8rem', color: '#475569', marginTop: '2px' }}>
                          💬 {hist.reason}
                        </div>
                      )}
                    </div>
                    <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
                      {hist.createdAt ? hist.createdAt.slice(0, 10) : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section 2: Attendance Records List (Scrollable List) */}
          <div className="profile-attendance-section">
            <div className="attendance-section-title-row">
              <h4 className="section-title-compact">📋 출결 기록</h4>
              <span className="section-subtitle-compact">
                총 {schedules.length}회차 중 인정 출석 {attendedCount}회
              </span>
            </div>

            {sortedSchedules.length > 0 ? (
              <div className="attendance-list-table-card">
                <div className="attendance-list-table-header">
                  <span className="col-head col-date">날짜</span>
                  <span className="col-head col-title">일정명</span>
                  <span className="col-head col-status">출결 상태</span>
                </div>
                <div className="attendance-list-scroll-body">
                  {sortedSchedules.map((sch) => {
                    const headerDate = formatMatrixHeaderDate(sch.date);
                    const rec = sheetsService.reconcileMemberAttendance(
                      formData.id,
                      sch.id,
                      undefined,
                      currentNow
                    );
                    const status = rec?.finalStatus || '결석';
                    const isAttend = status === '출석' || status === '수동인정';
                    const isLate = status === '지각';
                    const isExcused = status === '사유결석';
                    const isExempt = status === '미참' || status === '모수제외';
                    const isPending = status === '대기';

                    let badgeClass = 'badge-absent';
                    if (isAttend) badgeClass = 'badge-attend';
                    else if (isLate) badgeClass = 'badge-late';
                    else if (isExcused) badgeClass = 'badge-excused';
                    else if (isExempt) badgeClass = 'badge-exempt';
                    else if (isPending) badgeClass = 'badge-pending';

                    const memberVote = sheetsService.getRSVPVotes(sch.id).find((v) => v.memberId === formData.id);
                    const voteTime = memberVote?.timestamp ? normalizeToKSTTimestamp(memberVote.timestamp) : '';

                    return (
                      <div key={sch.id} className="attendance-record-row">
                        <span className="col-cell col-date">
                          <strong>{headerDate.dateLabel}</strong>
                        </span>
                        <div className="col-cell col-title">
                          <span className="record-sch-title">{sch.title}</span>
                          <span className="record-sch-cat">{sch.category}</span>
                        </div>
                        <div className="col-cell col-status" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '2px' }}>
                          <span className={`record-badge ${badgeClass}`}>
                            {isExempt ? '미참' : status}
                          </span>
                          {memberVote ? (
                            <span style={{ fontSize: '11px', color: '#64748B' }} title={voteTime ? `투표 일시: ${voteTime}` : undefined}>
                              투표: {memberVote.status === 'ATTEND' ? '참석' : memberVote.status === 'ABSENT' ? '불참' : '지각'}
                              {voteTime && ` (${voteTime.slice(5, 16)})`}
                            </span>
                          ) : (
                            <span style={{ fontSize: '10.5px', color: '#94A3B8' }}>미투표</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="attendance-empty-box">등록된 연습 일정이 없습니다.</div>
            )}
          </div>

          {/* Delete Danger Section */}
          {showDeleteConfirm ? (
            <div className="profile-delete-confirm-box">
              <p className="delete-confirm-text">
                정말로 <strong>{formData.name}</strong> 단원을 명부에서 삭제하시겠습니까?
                <br />
                서버 단원명부 정보도 함께 삭제됩니다.
              </p>
              <div className="delete-confirm-btn-row">
                <button
                  type="button"
                  className="btn-cancel-action"
                  onClick={() => setShowDeleteConfirm(false)}
                  disabled={isSubmitting}
                >
                  취소
                </button>
                <button
                  type="button"
                  className="btn-danger-confirm"
                  onClick={handleDelete}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? '삭제 중...' : '확인, 완전히 삭제'}
                </button>
              </div>
            </div>
          ) : (
            onDelete && (
              <div className="profile-delete-trigger-row">
                <button
                  type="button"
                  className="btn-text-danger-link"
                  onClick={() => setShowDeleteConfirm(true)}
                  disabled={isSubmitting}
                >
                  🗑️ 단원 삭제하기
                </button>
              </div>
            )
          )}
        </div>

        {/* Modal Footer */}
        <div className="modal-footer-modern">
          <button
            type="button"
            className="btn-modal-cancel"
            onClick={handleAttemptClose}
            disabled={isSubmitting}
          >
            닫기
          </button>
          <button
            type="submit"
            form="member-profile-form"
            className="btn-modal-submit"
            disabled={isSubmitting}
          >
            {isSubmitting ? '저장 중...' : '💾 인적사항 저장'}
          </button>
        </div>

        {/* Period & Reason Setting Popup Modal */}
        {showPeriodModal && (
          <div className="period-modal-overlay" onClick={handleCancelPeriodModal}>
            <div
              className="period-modal-dialog"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
            >
              <div className="period-modal-header">
                <div>
                  <h3 className="period-modal-title">
                    📅 [{formData.memberStatus}] 기간 및 사유 설정
                  </h3>
                  <p className="period-modal-subtitle">
                    단원의 상태가 유효한 적용 기간과 사유를 설정합니다.
                  </p>
                </div>
                <button
                  type="button"
                  className="period-modal-close-btn"
                  onClick={handleCancelPeriodModal}
                  aria-label="닫기"
                >
                  ✕
                </button>
              </div>

              <div className="period-modal-body">
                {/* 시작일 */}
                <div className="period-form-group">
                  <label className="period-form-label">
                    적용 시작일 <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <RoundDatePicker
                    value={modalStartDate}
                    onChange={setModalStartDate}
                  />
                  <div className="period-quick-presets">
                    <button
                      type="button"
                      className={`quick-chip-btn ${modalStartDate === todayStr ? 'active' : ''}`}
                      onClick={() => setModalStartDate(todayStr)}
                    >
                      오늘 ({todayStr})
                    </button>
                    <button
                      type="button"
                      className={`quick-chip-btn ${modalStartDate === addDaysKST(todayStr, 7) ? 'active' : ''}`}
                      onClick={() => setModalStartDate(addDaysKST(todayStr, 7))}
                    >
                      1주일 후
                    </button>
                  </div>
                </div>

                {/* 종료일 */}
                <div className="period-form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label className="period-form-label">
                      적용 종료일 <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    {modalEndDate === '2999-12-31' && (
                      <span className="period-infinite-badge">♾️ 기한 없음 (영구)</span>
                    )}
                  </div>
                  <RoundDatePicker
                    value={modalEndDate === '2999-12-31' ? '' : modalEndDate}
                    placeholder="종료 날짜를 선택하세요"
                    onChange={(val) => setModalEndDate(val)}
                  />
                  <div className="period-quick-presets">
                    <button
                      type="button"
                      className={`quick-chip-btn ${modalEndDate === addMonthsKST(modalStartDate, 1) ? 'active' : ''}`}
                      onClick={() => setModalEndDate(addMonthsKST(modalStartDate, 1))}
                    >
                      +1개월
                    </button>
                    <button
                      type="button"
                      className={`quick-chip-btn ${modalEndDate === addMonthsKST(modalStartDate, 3) ? 'active' : ''}`}
                      onClick={() => setModalEndDate(addMonthsKST(modalStartDate, 3))}
                    >
                      +3개월
                    </button>
                    <button
                      type="button"
                      className={`quick-chip-btn ${modalEndDate === addMonthsKST(modalStartDate, 6) ? 'active' : ''}`}
                      onClick={() => setModalEndDate(addMonthsKST(modalStartDate, 6))}
                    >
                      +6개월
                    </button>
                    <button
                      type="button"
                      className={`quick-chip-btn ${modalEndDate === '2999-12-31' ? 'active' : ''}`}
                      onClick={() => setModalEndDate('2999-12-31')}
                    >
                      ♾️ 영구/무기한
                    </button>
                  </div>
                </div>

                {/* 변경 사유 */}
                <div className="period-form-group">
                  <label className="period-form-label">
                    변경 사유 (선택)
                  </label>
                  <input
                    type="text"
                    className="modern-input"
                    value={modalReason}
                    onChange={(e) => setModalReason(e.target.value)}
                    placeholder="예: 개인 사정으로 휴단, 해외 출장, 학업 등"
                  />
                  <div className="period-quick-presets">
                    {['개인 사정', '해외 출장', '학업/시험', '건강/치료', '육아/가사', '임시 활동'].map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`quick-chip-btn ${modalReason === r ? 'active' : ''}`}
                        onClick={() => setModalReason(r)}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>

                {modalError && (
                  <div style={{ color: '#ef4444', fontSize: '0.82rem', fontWeight: 600 }}>
                    ⚠️ {modalError}
                  </div>
                )}
              </div>

              <div className="period-modal-footer">
                <button
                  type="button"
                  className="period-modal-cancel-btn"
                  onClick={handleCancelPeriodModal}
                >
                  취소
                </button>
                <button
                  type="button"
                  className="period-modal-apply-btn"
                  onClick={handleApplyPeriodModal}
                >
                  적용 완료
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Discard Unsaved Changes Confirm Dialog */}
        {showDiscardConfirm && (
          <div className="nested-confirm-overlay" onClick={() => setShowDiscardConfirm(false)}>
            <div className="nested-confirm-dialog" onClick={(e) => e.stopPropagation()}>
              <h3 className="nested-confirm-title">변경된 내용을 저장하지 않고 닫으시겠습니까?</h3>
              <p className="nested-confirm-desc">
                작성 중이던 수정사항이 모두 초기화됩니다. 계속 진행하시겠습니까?
              </p>
              <div className="nested-confirm-btn-row">
                <button
                  type="button"
                  className="btn-keep-editing"
                  onClick={() => setShowDiscardConfirm(false)}
                >
                  계속 작성하기
                </button>
                <button
                  type="button"
                  className="btn-discard-exit"
                  onClick={() => {
                    setShowDiscardConfirm(false);
                    onClose();
                  }}
                >
                  저장 안 하고 닫기
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
