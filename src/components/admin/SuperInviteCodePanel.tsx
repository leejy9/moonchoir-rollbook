import React, { useCallback, useEffect, useState } from 'react';
import type { InviteCodeRecord } from '../../services/memberAuth';
import { sheetsService } from '../../services/sheets';
import '../../styles/v3/memberAuth.css';

interface InviteStatusBadge {
  label: string;
  tone: 'is-active' | 'is-warn' | 'is-muted' | 'is-danger';
  canRevoke: boolean;
}

function resolveInviteStatus(invite: InviteCodeRecord): InviteStatusBadge {
  if (invite.revokedAt) {
    return { label: '폐기', tone: 'is-danger', canRevoke: false };
  }
  if (invite.usedCount >= invite.maxUses) {
    return { label: '소진', tone: 'is-muted', canRevoke: false };
  }
  if (invite.expiresAt && new Date(invite.expiresAt).getTime() <= Date.now()) {
    return { label: '만료', tone: 'is-warn', canRevoke: false };
  }
  return { label: '활성', tone: 'is-active', canRevoke: true };
}

function formatDateTimeShort(iso: string | null): string {
  if (!iso) return '무기한';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const SuperInviteCodePanel: React.FC = () => {
  const [invites, setInvites] = useState<InviteCodeRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Form state (default: 1회용, 7일, 준단원)
  const [maxUses, setMaxUses] = useState('1');
  const [expiresInDays, setExpiresInDays] = useState('7');
  const [defaultMemberStatus, setDefaultMemberStatus] = useState('준단원');
  const [note, setNote] = useState('');

  // One-time revealed raw code
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadInvites = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await sheetsService.superListInviteCodes();
      if (!res.success) {
        setErrorMsg(res.message || '초대 코드 목록을 불러오지 못했습니다.');
        return;
      }
      setInvites(res.invites);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');
    setStatusMsg('');
    setCopied(false);

    const parsedMaxUses = Math.max(1, Number.parseInt(maxUses, 10) || 1);
    const trimmedDays = expiresInDays.trim();
    const parsedDays =
      trimmedDays === '' || Number.parseInt(trimmedDays, 10) <= 0
        ? null
        : Number.parseInt(trimmedDays, 10);

    setIsSubmitting(true);
    try {
      const res = await sheetsService.superCreateInviteCode({
        maxUses: parsedMaxUses,
        expiresInDays: parsedDays,
        defaultMemberStatus: defaultMemberStatus.trim() || '준단원',
        note: note.trim(),
      });

      if (!res.success || !res.inviteCode) {
        setErrorMsg(res.message || '초대 코드 발급에 실패했습니다.');
        return;
      }

      setIssuedCode(res.inviteCode);
      setNote('');
      setStatusMsg('새 초대 코드가 발급되었습니다.');
      await loadInvites();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevoke = async (id: string, codeHint: string) => {
    if (isSubmitting) return;
    if (!window.confirm(`초대 코드(${codeHint})를 즉시 폐기하시겠습니까?`)) return;
    setErrorMsg('');
    setStatusMsg('');
    setIsSubmitting(true);
    try {
      const res = await sheetsService.superRevokeInviteCode(id);
      if (!res.success) {
        setErrorMsg(res.message || '초대 코드 폐기에 실패했습니다.');
        return;
      }
      setStatusMsg(`초대 코드(${codeHint})가 폐기되었습니다.`);
      await loadInvites();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="ma-stack">
      <section className="ma-super-card ma-stack">
        <div className="ma-label">
          <span>새 초대 코드 발급</span>
          <span className="ma-label-badge">기본 1회용</span>
        </div>

        {errorMsg && (
          <div className="ma-alert ma-alert-error" role="alert">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="ma-alert ma-alert-success" role="status">
            {statusMsg}
          </div>
        )}

        {issuedCode && (
          <div className="ma-code-reveal" role="status">
            <span className="ma-hint">
              발급된 초대 코드 (지금 1회만 표시됩니다. 복사해서 전달해 주세요.)
            </span>
            <div className="ma-code-value">{issuedCode}</div>
            <div className="ma-btn-row">
              <button
                type="button"
                className="ma-btn ma-btn-primary"
                onClick={() => void handleCopy(issuedCode)}
              >
                {copied ? '복사 완료' : '코드 복사'}
              </button>
              <button
                type="button"
                className="ma-btn ma-btn-secondary"
                onClick={() => setIssuedCode(null)}
              >
                닫기
              </button>
            </div>
          </div>
        )}

        <form className="ma-stack" onSubmit={handleCreate}>
          <div className="ma-btn-row">
            <div className="ma-field" style={{ flex: 1 }}>
              <label className="ma-label" htmlFor="invite-max-uses">
                사용 횟수
              </label>
              <input
                id="invite-max-uses"
                type="number"
                min={1}
                max={500}
                className="ma-input"
                value={maxUses}
                onChange={(e) => setMaxUses(e.target.value)}
                required
              />
            </div>

            <div className="ma-field" style={{ flex: 1 }}>
              <label className="ma-label" htmlFor="invite-expires-days">
                만료일 (일)
              </label>
              <input
                id="invite-expires-days"
                type="number"
                min={0}
                max={365}
                className="ma-input"
                placeholder="비우면 무기한"
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
              />
            </div>
          </div>

          <div className="ma-field">
            <label className="ma-label" htmlFor="invite-default-status">
              가입 시 기본 단원 상태
            </label>
            <input
              id="invite-default-status"
              type="text"
              className="ma-input"
              placeholder="예: 준단원, 정단원, 객원"
              value={defaultMemberStatus}
              onChange={(e) => setDefaultMemberStatus(e.target.value)}
              required
            />
          </div>

          <div className="ma-field">
            <label className="ma-label" htmlFor="invite-note">
              메모 (선택)
            </label>
            <input
              id="invite-note"
              type="text"
              className="ma-input"
              placeholder="예: 2026 겨울 신입 오디션 합격자"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <button type="submit" className="ma-btn ma-btn-primary" disabled={isSubmitting}>
            {isSubmitting ? '발급 중...' : '초대 코드 발급'}
          </button>
        </form>
      </section>

      <section className="ma-super-card ma-stack">
        <div className="ma-label">
          <span>발급된 초대 코드 목록 ({invites.length}건)</span>
          <button
            type="button"
            className="ma-btn ma-btn-secondary"
            onClick={() => void loadInvites()}
            disabled={isLoading}
          >
            {isLoading ? '불러오는 중...' : '새로고침'}
          </button>
        </div>

        {invites.length === 0 ? (
          <p className="ma-hint">발급된 초대 코드가 없습니다.</p>
        ) : (
          <div className="ma-stack-sm">
            {invites.map((invite) => {
              const status = resolveInviteStatus(invite);
              return (
                <div key={invite.id} className="ma-list-card">
                  <div className="ma-label">
                    <strong>{invite.codeHint}</strong>
                    <span className={`ma-status-pill ${status.tone}`}>{status.label}</span>
                  </div>
                  <div className="ma-hint">
                    사용 {invite.usedCount} / {invite.maxUses} · 기본 상태{' '}
                    {invite.defaultMemberStatus} · 만료 {formatDateTimeShort(invite.expiresAt)}
                  </div>
                  {invite.note && <div className="ma-hint">메모: {invite.note}</div>}
                  {status.canRevoke && (
                    <button
                      type="button"
                      className="ma-btn ma-btn-danger"
                      disabled={isSubmitting}
                      onClick={() => void handleRevoke(invite.id, invite.codeHint)}
                    >
                      즉시 폐기
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
