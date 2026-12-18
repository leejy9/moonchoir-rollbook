import React from 'react';
import type { DisplayMode, ThemeMode } from '../../services/displayMode';
import { InstallAppCard } from '../InstallAppCard';
import { SegmentedControl } from '../common/SegmentedControl';
import '../../styles/v3/memberAuth.css';

export interface ProfileSettingsSectionProps {
  displayMode: DisplayMode;
  onChangeDisplayMode: (mode: DisplayMode) => void;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onChangeBinding: () => void;
  onOpenMemberProfile?: () => void;
  onReplayStudioTour?: () => void;
  needsPinSetup?: boolean;
  onLogout?: () => Promise<void>;
  isLoggingOut: boolean;
}

const DISPLAY_MODE_LABELS: Record<DisplayMode, string> = {
  AUTO: '자동',
  DESKTOP: '데스크톱',
  MOBILE: '모바일',
};

const THEME_MODE_LABELS: Record<ThemeMode, string> = {
  LIGHT: '일반',
  DARK: '다크',
  SYSTEM: '시스템',
};

export const ProfileSettingsSection: React.FC<ProfileSettingsSectionProps> = ({
  displayMode,
  onChangeDisplayMode,
  themeMode,
  onChangeThemeMode,
  onChangeBinding,
  onOpenMemberProfile,
  onReplayStudioTour,
  needsPinSetup = false,
  onLogout,
  isLoggingOut,
}) => {
  const handleDisplayModeChange = (value: DisplayMode) => onChangeDisplayMode(value);
  const handleThemeModeChange = (value: ThemeMode) => onChangeThemeMode(value);

  return (
    <section className="profile-settings">
      <h2 className="profile-settings-title">앱 설정 및 관리</h2>
      <div className="profile-settings-menu">
        {onOpenMemberProfile && (
          <button
            type="button"
            className="profile-settings-menu-row profile-settings-action"
            onClick={onOpenMemberProfile}
          >
            <span>
              개인정보 관리하기
              {needsPinSetup && <span className="ma-settings-badge">비밀번호 설정</span>}
            </span>
            <span className="profile-settings-chevron" aria-hidden="true">›</span>
          </button>
        )}

        <div className="profile-settings-menu-row profile-settings-segment-row">
          <span>화면 표시 모드</span>
          <SegmentedControl
            ariaLabel="화면 표시 모드"
            value={displayMode}
            options={Object.entries(DISPLAY_MODE_LABELS).map(([value, label]) => ({
              value: value as DisplayMode,
              label,
            }))}
            onChange={handleDisplayModeChange}
          />
        </div>

        <div className="profile-settings-menu-row profile-settings-segment-row">
          <span>화면 테마</span>
          <SegmentedControl
            ariaLabel="화면 테마"
            value={themeMode}
            options={Object.entries(THEME_MODE_LABELS).map(([value, label]) => ({
              value: value as ThemeMode,
              label,
            }))}
            onChange={handleThemeModeChange}
          />
        </div>

        {onReplayStudioTour && (
          <button
            type="button"
            className="profile-settings-menu-row profile-settings-action"
            onClick={onReplayStudioTour}
          >
            <span>가이드 다시 보기</span>
            <span className="profile-settings-chevron" aria-hidden="true">›</span>
          </button>
        )}

        <InstallAppCard compact />

        <button
          type="button"
          className="profile-settings-menu-row profile-settings-action"
          onClick={onChangeBinding}
        >
          <span>브라우저 저장 단원 바꾸기</span>
          <span className="profile-settings-chevron" aria-hidden="true">›</span>
        </button>

        {onLogout && (
          <button
            type="button"
            className="profile-settings-menu-row profile-settings-action is-danger"
            onClick={() => void onLogout()}
            disabled={isLoggingOut}
          >
            <span>{isLoggingOut ? '로그아웃 처리 중...' : '로그아웃'}</span>
            <span className="profile-settings-chevron" aria-hidden="true">›</span>
          </button>
        )}
      </div>
    </section>
  );
};
