import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { PinResetRequestRecord, SuperMemberPinStatus } from '../../services/memberAuth';
import { sheetsService } from '../../services/sheets';
import '../../styles/v3/memberAuth.css';

interface IssuedClaimDisplay {
  memberName: string;
  claimCode: string;
  expiresAt?: string;
}

export const SuperMemberPinPanel: React.FC = () => {
  const [members, setMembers] = useState<SuperMemberPinStatus[]>([]);
  const [resetRequests, setResetRequests] = useState<PinResetRequestRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [issuedClaim, setIssuedClaim] = useState<IssuedClaimDisplay | null>(null);
  const [copied, setCopied] = useState(false);

  const loadPinStatus = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await sheetsService.superListPinStatus();
      if (!res.success) {
        setErrorMsg(res.message || '단원 비밀번호 현황을 불러오지 못했습니다.');
        return;
      }
      setMembers(res.members);
      setResetRequests(res.resetRequests);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPinStatus();
  }, [loadPinStatus]);

  const pinSetCount = useMemo(
    () => members.filter((m) => m.hasPin && !m.pinMustReset).length,
    [members]
  );
  const setupPercent =
    members.length > 0 ? Math.round((pinSetCount / members.length) * 100) : 0;

  const pendingRequests = useMemo(
    () => resetRequests.filter((r) => r.status === 'PENDING'),
    [resetRequests]
  );

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        String(m.part).toLowerCase().includes(q) ||
        m.phoneLast4.includes(q)
    );
  }, [members, searchQuery]);

  const handleResetPin = async (memberId: string, memberName: string) => {
    if (isProcessing) return;
    if (
      !window.confirm(
        `'${memberName}' 단원의 기존 비밀번호와 세션을 초기화하고 6자리 일회용 코드를 발급하시겠습니까?`
      )
    ) {
      return;
    }
    setIsProcessing(true);
    setErrorMsg('');
    setCopied(false);
    try {
      const res = await sheetsService.superResetMemberPin(memberId);
      if (!res.success || !res.claimCode) {
        setErrorMsg(res.message || '비밀번호 초기화에 실패했습니다.');
        return;
      }
      setIssuedClaim({
        memberName,
        claimCode: res.claimCode,
        expiresAt: res.expiresAt,
      });
      await loadPinStatus();
    } finally {
      setIsProcessing(false);
    }
  };

  const handleIssueClaimCode = async (memberId: string, memberName: string) => {
    if (isProcessing) return;
    setIsProcessing(true);
    setErrorMsg('');
    setCopied(false);
    try {
      const res = await sheetsService.superIssueClaimCode(memberId);
      if (!res.success || !res.claimCode) {
        setErrorMsg(res.message || '일회용 코드 발급에 실패했습니다.');
        return;
      }
      setIssuedClaim({
        memberName,
        claimCode: res.claimCode,
        expiresAt: res.expiresAt,
      });
      await loadPinStatus();
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCopyClaim = async (code: string) => {
    try {
      await navigator.clipboard?.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="ma-stack">
      <section className="ma-super-card ma-stack">
        <div className="ma-label">
          <span>단원 비밀번호 설정 현황</span>
          <button
            type="button"
            className="ma-btn ma-btn-secondary"
            onClick={() => void loadPinStatus()}
            disabled={isLoading}
          >
            {isLoading ? '불러오는 중...' : '새로고침'}
          </button>
        </div>

        <div className="ma-alert ma-alert-info">
          설정 완료 {pinSetCount}명 / 전체 {members.length}명 ({setupPercent}%) · 대기 중 초기화
          요청 {pendingRequests.length}건
        </div>

        {errorMsg && (
          <div className="ma-alert ma-alert-error" role="alert">
            {errorMsg}
          </div>
        )}

        {issuedClaim && (
          <div className="ma-code-reveal" role="status">
            <span className="ma-hint">
              {issuedClaim.memberName} 단원 일회용 6자리 인증 코드 (지금 1회만 표시됩니다. 24시간
              유효)
            </span>
            <div className="ma-code-value">{issuedClaim.claimCode}</div>
            <div className="ma-btn-row">
              <button
                type="button"
                className="ma-btn ma-btn-primary"
                onClick={() => void handleCopyClaim(issuedClaim.claimCode)}
              >
                {copied ? '복사 완료' : '코드 복사'}
              </button>
              <button
                type="button"
                className="ma-btn ma-btn-secondary"
                onClick={() => setIssuedClaim(null)}
              >
                닫기
              </button>
            </div>
          </div>
        )}
      </section>

      {pendingRequests.length > 0 && (
        <section className="ma-super-card ma-stack">
          <div className="ma-label">
            <span>대기 중인 비밀번호 초기화 요청 ({pendingRequests.length}건)</span>
          </div>
          <div className="ma-stack-sm">
            {pendingRequests.map((req) => (
              <div key={req.id} className="ma-list-card">
                <div className="ma-label">
                  <strong>
                    {req.inputName} (뒷자리 {req.inputPhoneLast4 || '----'})
                  </strong>
                  <span className="ma-status-pill is-warn">대기 중</span>
                </div>
                <div className="ma-hint">요청 시각: {req.createdAt}</div>
                {req.memberId ? (
                  <button
                    type="button"
                    className="ma-btn ma-btn-primary"
                    disabled={isProcessing}
                    onClick={() => void handleResetPin(req.memberId!, req.inputName)}
                  >
                    비밀번호 초기화 &amp; 일회용 코드 발급
                  </button>
                ) : (
                  <span className="ma-hint">
                    명부와 자동 매칭되지 않았습니다. 아래 단원 목록에서 직접 찾아 처리해 주세요.
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="ma-super-card ma-stack">
        <div className="ma-label">
          <span>단원별 비밀번호 관리 ({filteredMembers.length}명)</span>
        </div>

        <input
          type="text"
          className="ma-input"
          placeholder="이름, 파트, 전화 뒷자리 검색"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />

        <div className="ma-stack-sm">
          {filteredMembers.map((member) => {
            const statusPill = member.pinMustReset
              ? { label: '초기화 필요', cls: 'is-warn' }
              : member.hasPin
                ? { label: '설정됨', cls: 'is-active' }
                : { label: '미설정', cls: 'is-muted' };

            return (
              <div key={member.id} className="ma-list-card">
                <div className="ma-label">
                  <strong>
                    {member.name} ({member.part} · {member.phoneLast4 || '----'})
                  </strong>
                  <span className={`ma-status-pill ${statusPill.cls}`}>{statusPill.label}</span>
                </div>
                <div className="ma-hint">
                  상태: {member.memberStatus}
                  {member.pinSetAt ? ` · 비밀번호 설정일: ${member.pinSetAt}` : ''}
                </div>
                <div className="ma-btn-row">
                  <button
                    type="button"
                    className="ma-btn ma-btn-danger"
                    disabled={isProcessing}
                    onClick={() => void handleResetPin(member.id, member.name)}
                  >
                    비밀번호 초기화 &amp; 코드 발급
                  </button>
                  <button
                    type="button"
                    className="ma-btn ma-btn-secondary"
                    disabled={isProcessing}
                    onClick={() => void handleIssueClaimCode(member.id, member.name)}
                  >
                    일회용 코드 발급
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
