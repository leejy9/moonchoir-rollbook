import React, { useCallback, useEffect, useState } from 'react';
import type { SignupRequestRecord } from '../../services/memberSignupRequests';
import { sheetsService } from '../../services/sheets';
import '../../styles/v3/memberAuth.css';
import '../../styles/v3/superSignupRequests.css';

export interface SuperSignupRequestPanelProps {
  onPendingCount?: (count: number) => void;
}

function formatStatusBadge(status: string): { label: string; className: string } {
  if (status === 'PENDING') return { label: '대기', className: 'srp-badge srp-badge-pending' };
  if (status === 'APPROVED') return { label: '승인', className: 'srp-badge srp-badge-approved' };
  if (status === 'REJECTED') return { label: '거절', className: 'srp-badge srp-badge-rejected' };
  return { label: status, className: 'srp-badge srp-badge-unknown' };
}

function formatShortTime(ts: string | null | undefined): string {
  if (!ts) return '';
  return ts.slice(0, 16).replace('T', ' ');
}

/**
 * Plan 26d R8: 최고 관리자 "가입 신청" 탭 패널.
 * 모든 서버 호출은 sheetsService를 통해서만 수행한다.
 */
export const SuperSignupRequestPanel: React.FC<SuperSignupRequestPanelProps> = ({
  onPendingCount,
}) => {
  const [requests, setRequests] = useState<SignupRequestRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const [activeApproveId, setActiveApproveId] = useState<number | null>(null);
  const [selectedStatus, setSelectedStatus] = useState('준단원');
  const [activeRejectId, setActiveRejectId] = useState<number | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [resolvedOpen, setResolvedOpen] = useState(false);

  const statusOptions = (() => {
    const configured = sheetsService.getMemberStatuses();
    if (!configured.length) return ['준단원'];
    return configured.includes('준단원') ? configured : ['준단원', ...configured];
  })();

  const loadRequests = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await sheetsService.superListSignupRequests();
      if (!res.success) {
        setErrorMsg(res.message || '가입 신청 목록을 불러오지 못했습니다.');
        return;
      }
      setRequests(res.requests);
      onPendingCount?.(res.pendingCount);
    } finally {
      setIsLoading(false);
    }
  }, [onPendingCount]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const handleOpenApprove = (id: number) => {
    setActiveRejectId(null);
    setRejectNote('');
    setActiveApproveId(id);
    setSelectedStatus('준단원');
    setErrorMsg('');
    setNoticeMsg('');
  };

  const handleOpenReject = (id: number) => {
    setActiveApproveId(null);
    setActiveRejectId(id);
    setRejectNote('');
    setErrorMsg('');
    setNoticeMsg('');
  };

  const handleConfirmApprove = async (id: number) => {
    if (busyId !== null) return;
    setBusyId(id);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await sheetsService.superApproveSignupRequest(id, selectedStatus || '준단원');
      if (!res.success) {
        if (res.code === 'ALREADY_RESOLVED') {
          setNoticeMsg('이미 처리된 신청입니다.');
          setActiveApproveId(null);
          await loadRequests();
          return;
        }
        if (res.code === 'NAME_TAKEN') {
          setErrorMsg('같은 이름의 단원이 이미 있어 승인할 수 없습니다. 거절하거나 운영진이 정리해 주세요.');
          return;
        }
        setErrorMsg(res.message || '승인 처리에 실패했습니다.');
        return;
      }
      setActiveApproveId(null);
      setNoticeMsg('가입 신청을 승인했습니다.');
      await loadRequests();
      await sheetsService.refreshRemoteData({ force: true });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReject = async (id: number) => {
    if (busyId !== null) return;
    setBusyId(id);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const trimmedNote = rejectNote.trim().slice(0, 200);
      const res = await sheetsService.superRejectSignupRequest(
        id,
        trimmedNote ? trimmedNote : undefined
      );
      if (!res.success) {
        if (res.code === 'ALREADY_RESOLVED') {
          setNoticeMsg('이미 처리된 신청입니다.');
          setActiveRejectId(null);
          await loadRequests();
          return;
        }
        setErrorMsg(res.message || '거절 처리에 실패했습니다.');
        return;
      }
      setActiveRejectId(null);
      setRejectNote('');
      setNoticeMsg('가입 신청을 거절했습니다.');
      await loadRequests();
    } finally {
      setBusyId(null);
    }
  };

  const pendingList = requests.filter((r) => r.status === 'PENDING');
  const resolvedList = requests.filter((r) => r.status !== 'PENDING');

  return (
    <div className="srp-panel">
      <div className="srp-header">
        <h3 className="srp-title">가입 신청 관리</h3>
        <button
          type="button"
          className="srp-refresh-btn"
          disabled={isLoading}
          onClick={() => void loadRequests()}
        >
          {isLoading ? '불러오는 중...' : '새로고침'}
        </button>
      </div>

      {errorMsg && (
        <div className="ma-alert ma-alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      {noticeMsg && (
        <div className="ma-alert ma-alert-info" role="status">
          {noticeMsg}
        </div>
      )}

      {pendingList.length === 0 ? (
        <div className="srp-empty">대기 중인 가입 신청이 없습니다.</div>
      ) : (
        <div className="srp-list">
          {pendingList.map((req) => {
            const badge = formatStatusBadge(req.status);
            const isBusy = busyId === req.id;
            const isApproveOpen = activeApproveId === req.id;
            const isRejectOpen = activeRejectId === req.id;

            return (
              <div key={req.id} className="srp-card">
                <div className="srp-card-top">
                  <span className="srp-name">{req.name}</span>
                  <span className={badge.className}>{badge.label}</span>
                </div>

                <div className="srp-meta">
                  <span>파트: {req.part || '-'}</span>
                  {req.gender && <span>성별: {req.gender}</span>}
                  <span>연락처: {req.phone}</span>
                  <span>신청: {formatShortTime(req.createdAt)}</span>
                </div>

                {!isApproveOpen && !isRejectOpen && (
                  <div className="srp-actions">
                    <button
                      type="button"
                      className="ma-btn ma-btn-primary"
                      disabled={isBusy}
                      onClick={() => handleOpenApprove(req.id)}
                    >
                      승인
                    </button>
                    <button
                      type="button"
                      className="ma-btn ma-btn-secondary"
                      disabled={isBusy}
                      onClick={() => handleOpenReject(req.id)}
                    >
                      거절
                    </button>
                  </div>
                )}

                {isApproveOpen && (
                  <div className="srp-inline-box">
                    <div className="ma-field">
                      <span className="ma-label">단원 상태</span>
                      <div className="srp-status-chips" role="group" aria-label="단원 상태">
                        {statusOptions.map((st) => {
                          const isSelected = selectedStatus === st;
                          return (
                            <button
                              key={st}
                              type="button"
                              className={`srp-status-chip${isSelected ? ' is-selected' : ''}`}
                              aria-pressed={isSelected}
                              disabled={isBusy}
                              onClick={() => setSelectedStatus(st)}
                            >
                              {st}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="srp-inline-actions">
                      <button
                        type="button"
                        className="ma-btn ma-btn-secondary"
                        disabled={isBusy}
                        onClick={() => setActiveApproveId(null)}
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        className="ma-btn ma-btn-primary"
                        disabled={isBusy}
                        onClick={() => void handleConfirmApprove(req.id)}
                      >
                        {isBusy ? '처리 중...' : '승인 확정'}
                      </button>
                    </div>
                  </div>
                )}

                {isRejectOpen && (
                  <div className="srp-inline-box">
                    <div className="ma-field">
                      <label className="ma-label" htmlFor={`srp-reject-note-${req.id}`}>
                        거절 사유 (선택)
                      </label>
                      <input
                        id={`srp-reject-note-${req.id}`}
                        type="text"
                        className="ma-input"
                        maxLength={200}
                        placeholder="사유를 입력할 수 있습니다 (최대 200자)"
                        value={rejectNote}
                        disabled={isBusy}
                        onChange={(e) => setRejectNote(e.target.value.slice(0, 200))}
                      />
                    </div>
                    <div className="srp-inline-actions">
                      <button
                        type="button"
                        className="ma-btn ma-btn-secondary"
                        disabled={isBusy}
                        onClick={() => setActiveRejectId(null)}
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        className="ma-btn ma-btn-primary"
                        disabled={isBusy}
                        onClick={() => void handleConfirmReject(req.id)}
                      >
                        {isBusy ? '처리 중...' : '거절 확정'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {resolvedList.length > 0 && (
        <div>
          <button
            type="button"
            className="srp-resolved-toggle"
            aria-expanded={resolvedOpen}
            onClick={() => setResolvedOpen((v) => !v)}
          >
            <span>처리된 신청 ({resolvedList.length})</span>
            <span>{resolvedOpen ? '접기' : '펼치기'}</span>
          </button>

          {resolvedOpen && (
            <div className="srp-list" style={{ marginTop: '8px' }}>
              {resolvedList.map((req) => {
                const badge = formatStatusBadge(req.status);
                return (
                  <div key={req.id} className="srp-resolved-row">
                    <div className="srp-resolved-top">
                      <span className="srp-name">{req.name}</span>
                      <span className={badge.className}>{badge.label}</span>
                    </div>
                    <div className="srp-resolved-meta">
                      {formatShortTime(req.resolvedAt) || formatShortTime(req.createdAt)}
                      {req.resolvedNote ? ` · ${req.resolvedNote}` : ''}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
