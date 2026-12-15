-- ==============================================================================
-- Plan 26 Phase 3: members 테이블 직접 읽기 차단 (분리 마이그레이션)
--
-- 스위치(app_config.memberAuthEnforced = 'true')를 켠 뒤 리뷰어가 적용한다.
-- 20261213010000_member_auth_enforce.sql 이 먼저 적용되어 있어야 하고,
-- 앱은 fn_get_initial_snapshot / fn_admin_get_members_private 로만 단원을 읽는다
-- (클라이언트 코드에 members 테이블 직접 REST 조회·실시간 구독 없음을 grep으로 확인함).
-- security definer RPC는 소유자 권한으로 실행되므로 영향이 없다. 멱등.
-- ==============================================================================
drop policy if exists "Allow read members" on members;
revoke select on table members from anon, authenticated;

notify pgrst, 'reload schema';
