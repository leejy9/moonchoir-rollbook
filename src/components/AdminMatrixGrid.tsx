import React, { useState } from 'react';
import { sheetsService } from '../services/sheets';
import type { Member, Schedule } from '../types/rollbook';
import { LiquidGauge } from './LiquidGauge';
import { formatMatrixHeaderDate, getKSTTimestampString, getKSTDateString } from '../utils/date';
import { isMemberRequiredForSchedule, resolveMergedMemberIds } from '../utils/attendanceStats';
import { getMatrixCellDisplay } from '../utils/matrixCell';
import {
  getDefaultArrivalTime,
  getLateThresholdTime,
  getNowKSTTime,
  resolveManualAttendanceTimestamp,
} from '../utils/manualAttendance';
import { RoundTimePicker } from './RoundTimePicker';

interface AdminMatrixGridProps {
  members: Member[];
  schedules: Schedule[];
  onDataChanged: () => void;
  onSelectMember?: (member: Member) => void;
  onAddNewMember?: () => void;
}

type StatusChoice = '출석' | '지각' | '사유결석' | '결석' | '초기화';

const STATUS_CHOICES: Array<{ key: StatusChoice; label: string; tone: string }> = [
  { key: '출석', label: '🟢 출석', tone: 'attend' },
  { key: '지각', label: '🟡 지각', tone: 'late' },
  { key: '사유결석', label: '🔴 사유결석', tone: 'excused' },
  { key: '결석', label: '⚪ 결석(노쇼)', tone: 'absent' },
  { key: '초기화', label: '🔄 초기화', tone: 'reset' },
];

interface CellPopoverTarget {
  member: Member;
  schedule: Schedule;
  currentStatus: string;
  checkInTime?: string;
  rsvpReason?: string;
  x: number;
  y: number;
}

export const AdminMatrixGrid: React.FC<AdminMatrixGridProps> = ({
  members,
  schedules,
  onDataChanged,
  onSelectMember,
  onAddNewMember,
}) => {
  const [sortField, setSortField] = useState<'name' | 'part' | 'rate'>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [popoverTarget, setPopoverTarget] = useState<CellPopoverTarget | null>(null);
  const [customNote, setCustomNote] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<StatusChoice | null>(null);
  const [arrivalTime, setArrivalTime] = useState('');
  const [arrivalError, setArrivalError] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);
  const [currentNow, setCurrentNow] = useState(() => new Date());
  React.useEffect(() => {
    const timer = setInterval(() => setCurrentNow(new Date()), 10000);
    return () => clearInterval(timer);
  }, []);
  const allMembersForIdentity = React.useMemo(
    () => {
      const combined = [...sheetsService.getMembers(true, true), ...members];
      return [...new Map(combined.map((member) => [member.id, member])).values()];
    },
    [members]
  );
  const aliasIdsByMemberId = React.useMemo(
    () =>
      new Map(
        members.map((member) => [
          member.id,
          resolveMergedMemberIds(member.id, allMembersForIdentity),
        ])
      ),
    [members, allMembersForIdentity]
  );

  // Pre-calculate reconciliations for all visible schedules
  const reconciliationsBySchedule = React.useMemo(() => {
    const map = new Map<string, ReturnType<typeof sheetsService.reconcileAttendance>>();
    const memberIds = new Set(members.map((member) => member.id));
    schedules.forEach((s) => {
      map.set(
        s.id,
        sheetsService
          .reconcileAttendance(s.id, currentNow)
          .filter((record) => memberIds.has(record.memberId))
      );
    });
    return map;
  }, [members, schedules, currentNow]);

  // Calculate cumulative stats for each member across filtered schedules
  const memberStats = React.useMemo(() => {
    const todayStr = getKSTDateString(currentNow);
    const map = new Map<
      string,
      { attended: number; late: number; excused: number; absent: number; exempt: number; rate: number }
    >();

    members.forEach((m) => {
      let attended = 0;
      let late = 0;
      let excused = 0;
      let absent = 0;
      let exempt = 0;
      let requiredSessions = 0;

      schedules.forEach((s) => {
        const recList = reconciliationsBySchedule.get(s.id) || [];
        const item = recList.find((r) => r.memberId === m.id);
        const isRequired = isMemberRequiredForSchedule(
          m,
          s.date,
          s,
          aliasIdsByMemberId.get(m.id),
          allMembersForIdentity
        );
        const isPastOrToday = s.date <= todayStr;
        const status = item?.finalStatus || (isRequired ? '결석' : '미참');
        const isPending = status === '대기';

        const hasCheckedIn =
          status === '출석' || status === '수동인정' || status === '지각';

        // 취소된 일정은 출석률 통계 모수(분모)에서 제외, 비필참 일정도 자발적 출석 시 모수에 포함
        if (
          !s.isCancelled &&
          !isPending &&
          (isRequired ? isPastOrToday || hasCheckedIn : hasCheckedIn)
        ) {
          requiredSessions += 1;
        }

        if (s.isCancelled) {
          exempt += 1;
        } else if (status === '출석' || status === '수동인정') {
          attended += 1;
        } else if (status === '지각') {
          late += 1;
        } else if (status === '사유결석') {
          excused += 1;
        } else if (
          isPending ||
          status === '미참' ||
          status === '모수제외' ||
          (!isPastOrToday && !hasCheckedIn)
        ) {
          exempt += 1;
        } else {
          absent += 1;
        }
      });

      // Standard rate formula: 지각도 1.0 인정 (별도 감점 없이 출석률 산출)
      const rate = requiredSessions > 0 ? Math.min(100, Math.round(((attended + late) / requiredSessions) * 100)) : 0;

      map.set(m.id, { attended, late, excused, absent, exempt, rate });
    });
    return map;
  }, [
    members,
    schedules,
    reconciliationsBySchedule,
    aliasIdsByMemberId,
    allMembersForIdentity,
    currentNow,
  ]);

  // Sorting
  const sortedMembers = React.useMemo(() => {
    return [...members].sort((a, b) => {
      if (sortField === 'rate') {
        const rateA = memberStats.get(a.id)?.rate || 0;
        const rateB = memberStats.get(b.id)?.rate || 0;
        return sortOrder === 'asc' ? rateA - rateB : rateB - rateA;
      }
      if (sortField === 'part') {
        const cmp = a.part.localeCompare(b.part);
        return sortOrder === 'asc' ? cmp : -cmp;
      }
      const cmp = a.name.localeCompare(b.name);
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [members, sortField, sortOrder, memberStats]);

  const toggleSort = (field: 'name' | 'part' | 'rate') => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder(field === 'rate' ? 'desc' : 'asc');
    }
  };

  // Open Popover on cell click
  const handleCellClick = (
    e: React.MouseEvent,
    member: Member,
    schedule: Schedule
  ) => {
    if (schedule.isCancelled) {
      alert('취소된 연습 일정입니다. 출결 상태를 수정할 수 없습니다.');
      return;
    }

    const recList = reconciliationsBySchedule.get(schedule.id) || [];
    const item = recList.find((r) => r.memberId === member.id);
    const rect = e.currentTarget.getBoundingClientRect();
    const isRequired = isMemberRequiredForSchedule(
      member,
      schedule.date,
      schedule,
      aliasIdsByMemberId.get(member.id),
      allMembersForIdentity
    );
    const defaultStatus = getMatrixCellDisplay({
      schedule,
      item,
      isRequired,
      now: currentNow,
    }).statusText;

    setPopoverTarget({
      member,
      schedule,
      currentStatus: defaultStatus,
      checkInTime: item?.checkInTime,
      rsvpReason: item?.rsvpReason,
      x: rect.left,
      y: rect.bottom + 4,
    });
    setCustomNote('');
    setSelectedStatus(null);
    setArrivalTime('');
    setArrivalError('');
  };

  const lateGraceMinutes = sheetsService.getConfig().lateGraceMinutes ?? 10;

  // 상태를 고르면 출석·지각은 시계에 미리 채울 도착 시각(오늘 일정은 지금 시각)을 정한다
  const handleChooseStatus = (choice: StatusChoice) => {
    setSelectedStatus(choice);
    setArrivalError('');
    if (popoverTarget && (choice === '출석' || choice === '지각')) {
      setArrivalTime(
        getDefaultArrivalTime({ status: choice, schedule: popoverTarget.schedule, lateGraceMinutes })
      );
    }
  };

  // Quick Status Override Handler
  const handleSetStatus = async (targetStatus: StatusChoice) => {
    if (!popoverTarget) return;

    const { member, schedule } = popoverTarget;

    // 출석/지각은 입력한 도착 시각을 로그 시각으로 쓴다(비우면 기존 기본 시각).
    let manualTimestamp = '';
    if (targetStatus === '출석' || targetStatus === '지각') {
      const resolved = resolveManualAttendanceTimestamp({
        status: targetStatus,
        schedule,
        inputTime: arrivalTime,
        lateGraceMinutes,
        defaultTimestamp:
          targetStatus === '출석'
            ? `${schedule.date}T${schedule.startTime}:00`
            : `${schedule.date}T${schedule.startTime.slice(0, 2)}:50:00`,
      });
      if (resolved.error !== undefined) {
        setArrivalError(resolved.error);
        return;
      }
      manualTimestamp = resolved.timestamp;
    }
    setArrivalError('');
    setIsUpdating(true);

    try {
      if (targetStatus === '출석') {
        await sheetsService.addCheckInLog({
          id: `log_manual_${Date.now()}`,
          scheduleId: schedule.id,
          memberId: member.id,
          memberName: member.name,
          part: member.part,
          timestamp: manualTimestamp,
          authMethod: 'MANUAL_BY_ADMIN',
          isVerifiedLocation: true,
          adminNote: customNote || '관리자 수동 출석 인정',
        });
      } else if (targetStatus === '지각') {
        // Log with late timestamp
        await sheetsService.addCheckInLog({
          id: `log_late_${Date.now()}`,
          scheduleId: schedule.id,
          memberId: member.id,
          memberName: member.name,
          part: member.part,
          timestamp: manualTimestamp,
          authMethod: 'MANUAL_BY_ADMIN',
          isVerifiedLocation: true,
          adminNote: customNote || '관리자 지각 처리',
        });
      } else if (targetStatus === '사유결석') {
        await sheetsService.submitRSVP(
          {
            id: `vote_admin_${Date.now()}`,
            scheduleId: schedule.id,
            memberId: member.id,
            memberName: member.name,
            part: member.part,
            status: 'ABSENT',
            reason: customNote || '관리자 지정 사유결석',
            timestamp: getKSTTimestampString(),
          },
          { isAdmin: true }
        );
      } else if (targetStatus === '결석') {
        // 관리자 결석/노쇼 처리
        await sheetsService.addCheckInLog({
          id: `log_absent_${Date.now()}`,
          scheduleId: schedule.id,
          memberId: member.id,
          memberName: member.name,
          part: member.part,
          timestamp: `${schedule.date}T${schedule.startTime}:00`,
          authMethod: 'MANUAL_BY_ADMIN',
          isVerifiedLocation: true,
          adminNote: customNote || '관리자 결석 처리 (노쇼)',
        });
      } else if (targetStatus === '초기화') {
        // 기존 수동 보정 로그 초기화 (원래 상태로 복귀)
        await sheetsService.clearAttendanceLog(schedule.id, member.id);
      }

      setPopoverTarget(null);
      onDataChanged();
    } finally {
      setIsUpdating(false);
    }
  };

  // Export CSV
  const handleExportCSV = () => {
    const headers = [
      '이름',
      '파트',
      '단원상태',
      ...schedules.map((s) => (s.isCancelled ? `${s.date}(${s.title})[취소]` : `${s.date}(${s.title})`)),
      '출석',
      '지각',
      '사유결석',
      '결석',
      '출석률(%)',
    ];
    const rows = sortedMembers.map((m) => {
      const stats = memberStats.get(m.id);
      const sessionStatuses = schedules.map((s) => {
        if (s.isCancelled) return '취소(미참)';
        const item = reconciliationsBySchedule.get(s.id)?.find((r) => r.memberId === m.id);
        return item?.finalStatus || '결석';
      });
      return [
        m.name,
        m.part,
        m.memberStatus || '정단원',
        ...sessionStatuses,
        stats?.attended || 0,
        stats?.late || 0,
        stats?.excused || 0,
        stats?.absent || 0,
        `${stats?.rate || 0}%`,
      ];
    });

    const csvContent = '\uFEFF' + [headers, ...rows].map((r) => r.map((c) => `"${c}"`).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `문콰이어_출결매트릭스_${getKSTTimestampString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="matrix-grid-card">
      <div className="matrix-toolbar">
        <div className="matrix-toolbar-left">
          <h3 className="matrix-title">📊 통합 출결 & 누적 통계 매트릭스</h3>
          <span className="matrix-sub">
            단원명을 클릭하면 인적사항을 관리할 수 있고, 셀을 클릭하면 출결 상태를 즉시 보정할 수 있습니다.
          </span>
        </div>
        <div className="matrix-toolbar-actions">
          {onAddNewMember && (
            <button
              type="button"
              className="btn btn-primary btn-sm btn-add-member"
              onClick={onAddNewMember}
            >
              + 신규 단원 등록
            </button>
          )}
          <button type="button" className="btn-csv-export" onClick={handleExportCSV}>
            📥 엑셀/CSV 다운로드
          </button>
        </div>
      </div>

      <div className="matrix-scroll-wrapper">
        <table className="matrix-table">
          <thead>
            <tr>
              {/* Sticky Left Headers */}
              <th className="sticky-col col-num">#</th>
              <th
                className="sticky-col col-name sortable"
                onClick={() => toggleSort('name')}
              >
                단원명 {sortField === 'name' ? (sortOrder === 'asc' ? '▲' : '▼') : ''}
              </th>
              <th
                className="sticky-col col-part sortable"
                onClick={() => toggleSort('part')}
              >
                파트 {sortField === 'part' ? (sortOrder === 'asc' ? '▲' : '▼') : ''}
              </th>
              <th className="sticky-col col-status">상태</th>

              {/* Dynamic Rehearsal Columns (Slim 60px Excel Style) */}
              {schedules.map((s) => {
                const recList = reconciliationsBySchedule.get(s.id) || [];
                const attendCount = recList.filter(
                  (r) => r.finalStatus === '출석' || r.finalStatus === '수동인정'
                ).length;
                const headerDate = formatMatrixHeaderDate(s.date);

                return (
                  <th
                    key={s.id}
                    className={`matrix-session-col ${s.isCancelled ? 'col-cancelled' : ''}`}
                    title={
                      s.isCancelled
                        ? `${s.title} (취소된 연습) - 출결 통계 모수 제외`
                        : `${s.title} (${headerDate.fullDate || s.date}) - 출석 ${attendCount}/${members.length}명`
                    }
                  >
                    <div className="session-col-header">
                      {s.isCancelled && <span className="session-cancelled-badge">취소</span>}
                      <span className="session-date-label">
                        {headerDate.dateLabel}
                      </span>
                      <span className="session-day-label">
                        {headerDate.dayLabel}
                      </span>
                    </div>
                  </th>
                );
              })}

              {/* Sticky Right Headers */}
              <th className="sticky-col-right col-att">출석</th>
              <th className="sticky-col-right col-late">지각</th>
              <th className="sticky-col-right col-abs">결석</th>
              <th
                className="sticky-col-right col-rate sortable"
                onClick={() => toggleSort('rate')}
              >
                출석률 {sortField === 'rate' ? (sortOrder === 'asc' ? '▲' : '▼') : ''}
              </th>
              <th className="sticky-col-right col-energy">에너지</th>
            </tr>
          </thead>

          <tbody>
            {sortedMembers.map((m, idx) => {
              const stats = memberStats.get(m.id);

              return (
                <tr key={m.id} className="matrix-row">
                  {/* Sticky Left Data */}
                  <td className="sticky-col col-num">{idx + 1}</td>
                  <td className="sticky-col col-name">
                    <button
                      type="button"
                      className="btn-member-name-link"
                      onClick={() => onSelectMember?.(m)}
                      title={`${m.name} 단원 인적사항 열람 및 수정`}
                    >
                      <span className="name-text">{m.name}</span>
                      <span className="profile-link-indicator">›</span>
                    </button>
                  </td>
                  <td className="sticky-col col-part">
                    <span className={`part-badge part-${m.part}`}>{m.part}</span>
                  </td>
                  <td className="sticky-col col-status">
                    <span className="member-status-pill">{m.memberStatus || '정단원'}</span>
                  </td>

                  {/* Rehearsal Cell Data */}
                  {schedules.map((s) => {
                    const recList = reconciliationsBySchedule.get(s.id) || [];
                    const item = recList.find((r) => r.memberId === m.id);
                    const isRequired = isMemberRequiredForSchedule(
                      m,
                      s.date,
                      s,
                      aliasIdsByMemberId.get(m.id),
                      allMembersForIdentity
                    );
                    const display = getMatrixCellDisplay({
                      schedule: s,
                      item,
                      isRequired,
                      now: currentNow,
                    });

                    return (
                      <td
                        key={s.id}
                        className={`matrix-cell ${display.badgeClass}`}
                        onClick={(e) => handleCellClick(e, m, s)}
                        title={
                          s.isCancelled
                            ? `${m.name} · ${s.date}: 취소된 연습 (모수 제외)`
                            : `${m.name} · ${s.date}: ${display.statusText}${item?.rsvpReason ? ` · 사유: ${item.rsvpReason}` : ''} - 클릭하여 수정`
                        }
                      >
                        <div className="matrix-cell-content">
                          <span className="cell-status-tag">{display.label}</span>
                          {display.sub && <span className="cell-time-sub">{display.sub}</span>}
                        </div>
                      </td>
                    );
                  })}

                  {/* Sticky Right Data */}
                  <td className="sticky-col-right col-att">{stats?.attended || 0}</td>
                  <td className="sticky-col-right col-late">{stats?.late || 0}</td>
                  <td className="sticky-col-right col-abs">{(stats?.absent || 0) + (stats?.excused || 0)}</td>
                  <td className="sticky-col-right col-rate">
                    <strong className="rate-num">{stats?.rate || 0}%</strong>
                  </td>
                  <td className="sticky-col-right col-energy">
                    <LiquidGauge percentage={stats?.rate || 0} size={32} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 셀 출결 수정: 상태 선택 → (출석·지각) 도착 시각 → 사유(선택) → 적용하기 */}
      {popoverTarget && (
        <div className="cell-popover-overlay" onClick={() => setPopoverTarget(null)}>
          <div
            className="cell-popover-menu"
            role="dialog"
            aria-modal="true"
            aria-label={`${popoverTarget.member.name} 출결 수정`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="popover-title-row">
              <strong>{popoverTarget.member.name}</strong>
              <span className="popover-date">
                {popoverTarget.schedule.date} {popoverTarget.schedule.startTime}
              </span>
            </div>
            <div className="popover-current">
              현재: <span className="current-status-tag">{popoverTarget.currentStatus}</span>
            </div>

            <div className="cell-edit-status-grid" role="radiogroup" aria-label="바꿀 상태">
              {STATUS_CHOICES.map((choice) => (
                <button
                  key={choice.key}
                  type="button"
                  role="radio"
                  aria-checked={selectedStatus === choice.key}
                  className={`cell-edit-status ${choice.tone} ${selectedStatus === choice.key ? 'selected' : ''}`}
                  onClick={() => handleChooseStatus(choice.key)}
                  disabled={isUpdating}
                >
                  {choice.label}
                </button>
              ))}
            </div>

            {(selectedStatus === '출석' || selectedStatus === '지각') && (
              <div className="popover-time-box">
                <label>도착 시각</label>
                <div className="cell-edit-time-row">
                  <RoundTimePicker
                    value={arrivalTime}
                    onChange={(time) => {
                      setArrivalTime(time);
                      setArrivalError('');
                    }}
                  />
                  {getKSTDateString() === popoverTarget.schedule.date && (
                    <button
                      type="button"
                      className="cell-edit-now"
                      onClick={() => {
                        setArrivalTime(getNowKSTTime());
                        setArrivalError('');
                      }}
                    >
                      지금
                    </button>
                  )}
                </div>
                <span className="popover-time-hint">
                  지각 기준은 {getLateThresholdTime(popoverTarget.schedule.startTime, lateGraceMinutes)} 이후입니다.
                </span>
                {arrivalError && <span className="popover-time-error">{arrivalError}</span>}
              </div>
            )}

            {selectedStatus && (
              <div className="popover-note-box">
                <label htmlFor="cell-edit-note" className="cell-edit-note-label">
                  사유 (선택)
                </label>
                <input
                  id="cell-edit-note"
                  type="text"
                  placeholder="예: QR 인식 안 됨, 배터리 방전"
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                />
              </div>
            )}

            <div className="cell-edit-actions">
              <button
                type="button"
                className="cell-edit-apply"
                disabled={!selectedStatus || isUpdating}
                onClick={() => selectedStatus && handleSetStatus(selectedStatus)}
              >
                {isUpdating ? '적용 중...' : '적용하기'}
              </button>
              <button type="button" className="cell-edit-cancel" onClick={() => setPopoverTarget(null)}>
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
