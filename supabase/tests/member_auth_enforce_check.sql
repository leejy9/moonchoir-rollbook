-- ==============================================================================
-- Plan 26 Phase 3 Verification Check (member_auth_enforce_check.sql)
-- Runs in a rolled-back transaction. Uses only security definer RPCs and
-- catalog checks (never SELECTs members as anon), so it is safe whether or not
-- the members direct-read lockdown migration has been applied.
-- ==============================================================================
begin;

do $$
declare
  v_admin_token text := repeat('e', 64);
  v_expired_admin text := repeat('x', 64);
  v_res jsonb;
  v_snap jsonb;
  v_snap_member jsonb;
  v_tok1 text;
  v_tok2 text;
  v_tok_expired text;
  v_tok_alias_target text;
  v_cnt integer;
  v_vote_id text;
  i integer;
  v_fn text;
begin
  -- Seed
  insert into admin_sessions (token_hash, tier, expires_at)
  values (fn_admin_token_hash(v_admin_token), 'admin', now() + interval '1 hour');

  insert into members (id, name, part, phone_last4, phone, role, status, joined_at, member_status, gender, bound_device_id)
  values
    ('p26e_1', '엔포스하나', '테너', '1111', '010-5555-1111', 'MEMBER', 'ACTIVE', '2025-01-01', '정단원', '', 'dev-secret-1'),
    ('p26e_2', '엔포스둘', '알토', '2222', '010-5555-2222', 'MEMBER', 'ACTIVE', '2025-01-01', '정단원', '', 'dev-secret-2'),
    ('p26e_alias', '엔포스하나구', '테너', '1111', '010-5555-1111', 'MEMBER', 'MERGED', '2024-01-01', '정단원', '', '');
  update members set merged_into_id = 'p26e_1' where id = 'p26e_alias';

  insert into member_credentials (member_id, pin_hash, pin_set_at)
  values ('p26e_1', crypt('123456', gen_salt('bf', 4)), '2026-12-13 10:00:00');

  insert into schedules (id, title, date, start_time, end_time)
  values ('p26e_sched', '엔포스 테스트 연습', '2099-01-01', '10:00', '12:00');

  v_tok1 := fn_issue_member_session('p26e_1')->>'token';
  v_tok2 := fn_issue_member_session('p26e_2')->>'token';
  v_tok_expired := fn_issue_member_session('p26e_2')->>'token';
  update member_sessions set expires_at = now() - interval '1 minute'
   where token_hash = fn_member_token_hash(v_tok_expired);

  -- --------------------------------------------------------------------------
  -- 0. Schema / privilege
  -- --------------------------------------------------------------------------
  foreach v_fn in array array['fn_member_auth_enforced()', 'fn_assert_member_actor(jsonb,text)'] loop
    if has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception 'T6-PRIV FAIL: % must be internal only', v_fn;
    end if;
  end loop;

  if not exists (select 1 from app_config where key = 'memberAuthEnforced') then
    raise exception 'T6-SWITCH FAIL: memberAuthEnforced key missing';
  end if;

  -- --------------------------------------------------------------------------
  -- 1. Switch OFF: legacy behaviour (no token needed)
  -- --------------------------------------------------------------------------
  update app_config set value = 'false' where key = 'memberAuthEnforced';

  v_res := fn_submit_rsvp(jsonb_build_object(
    'id', 'p26e_v_off', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_2',
    'memberName', '엔포스둘', 'part', '알토', 'status', 'ATTEND'));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-OFF FAIL: tokenless RSVP must succeed while switch is off: %', v_res;
  end if;

  v_res := fn_add_comment(jsonb_build_object(
    'id', 'p26e_c_off', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_2',
    'memberName', '엔포스둘', 'part', '알토', 'text', '토큰 없는 댓글'));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-OFF FAIL: tokenless comment must succeed while switch is off: %', v_res;
  end if;

  v_snap := fn_get_initial_snapshot();
  select m into v_snap_member
    from jsonb_array_elements(v_snap->'data'->'members') m where m->>'id' = 'p26e_1';
  if v_snap_member->>'phone' <> '' or v_snap_member->>'boundDeviceId' <> 'dev-secret-1' then
    raise exception 'T6-OFF FAIL: phone must be blank while boundDeviceId stays visible when switch is off: %', v_snap_member;
  end if;

  v_res := fn_bind_existing_member(jsonb_build_object(
    'memberId', 'p26e_2', 'phone', '010-5555-2222', 'deviceId', 'dev-new'));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-OFF FAIL: bind must work while switch is off: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- 2. Switch ON
  -- --------------------------------------------------------------------------
  update app_config set value = 'true' where key = 'memberAuthEnforced';
  if not fn_member_auth_enforced() then
    raise exception 'T6-SWITCH FAIL: helper must read true';
  end if;

  -- 2a. No token / other member's token / expired token -> MEMBER_AUTH_REQUIRED
  v_res := fn_submit_rsvp(jsonb_build_object(
    'id', 'p26e_v1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'status', 'ATTEND'));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: tokenless RSVP must be rejected: %', v_res;
  end if;

  v_res := fn_submit_rsvp(jsonb_build_object(
    'id', 'p26e_v1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'status', 'ATTEND', 'memberToken', v_tok2));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: another member token must be rejected: %', v_res;
  end if;

  v_res := fn_submit_rsvp(jsonb_build_object(
    'id', 'p26e_v1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_2',
    'memberName', '엔포스둘', 'part', '알토', 'status', 'ATTEND', 'memberToken', v_tok_expired));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: expired token must be rejected: %', v_res;
  end if;

  select count(*) into v_cnt from rsvp_votes where member_id = 'p26e_1';
  if v_cnt <> 0 then
    raise exception 'T6-ON FAIL: rejected RSVP must not store a vote (count=%)', v_cnt;
  end if;

  -- 2b. Own token succeeds and stores the vote
  v_res := fn_submit_rsvp(jsonb_build_object(
    'id', 'p26e_v2', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'status', 'ATTEND', 'memberToken', v_tok1));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ON FAIL: own token RSVP must succeed: %', v_res;
  end if;
  select count(*) into v_cnt from rsvp_votes where member_id = 'p26e_1' and schedule_id = 'p26e_sched';
  if v_cnt <> 1 then
    raise exception 'T6-ON FAIL: own token RSVP must store one vote (count=%)', v_cnt;
  end if;

  -- 2c. Merged alias id: representative's token may cancel the alias's vote
  insert into rsvp_votes (id, schedule_id, member_id, member_name, part, status, reason, timestamp)
  values ('p26e_v_alias', 'p26e_sched', 'p26e_alias', '엔포스하나구', '테너', 'ATTEND', '', '2026-12-13 10:00:00');
  v_res := fn_cancel_rsvp(jsonb_build_object(
    'scheduleId', 'p26e_sched', 'memberId', 'p26e_alias', 'memberToken', v_tok1));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ALIAS FAIL: representative token must cancel alias vote: %', v_res;
  end if;
  select count(*) into v_cnt from rsvp_votes where member_id = 'p26e_alias';
  if v_cnt <> 0 then
    raise exception 'T6-ALIAS FAIL: alias vote must be deleted (count=%)', v_cnt;
  end if;

  v_res := fn_cancel_rsvp(jsonb_build_object(
    'scheduleId', 'p26e_sched', 'memberId', 'p26e_1', 'memberToken', v_tok2));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: cancelling another member vote must be rejected: %', v_res;
  end if;
  select count(*) into v_cnt from rsvp_votes where member_id = 'p26e_1';
  if v_cnt <> 1 then
    raise exception 'T6-ON FAIL: rejected cancel must keep the vote (count=%)', v_cnt;
  end if;

  -- 2d. Operator token acts on behalf of a member (cancel + RSVP + manual attendance)
  v_res := fn_cancel_rsvp(jsonb_build_object(
    'scheduleId', 'p26e_sched', 'memberId', 'p26e_1', 'adminToken', v_admin_token));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ADMIN FAIL: operator cancel must succeed: %', v_res;
  end if;

  v_res := fn_submit_rsvp(jsonb_build_object(
    'id', 'p26e_v3', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'status', 'ABSENT', 'adminToken', v_admin_token));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ADMIN FAIL: operator RSVP on behalf must succeed: %', v_res;
  end if;

  v_res := fn_submit_rsvp(jsonb_build_object(
    'id', 'p26e_v4', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'status', 'ATTEND',
    'isAdmin', true, 'adminToken', v_expired_admin));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'T6-ADMIN FAIL: invalid admin token with isAdmin must keep ADMIN_AUTH_REQUIRED: %', v_res;
  end if;

  v_res := fn_record_attendance(jsonb_build_object(
    'id', 'p26e_att_admin', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'authMethod', 'MANUAL_BY_ADMIN',
    'adminToken', v_admin_token));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ADMIN FAIL: manual-by-admin attendance must keep working: %', v_res;
  end if;

  -- 2e. Attendance (QR) needs the member's own token
  v_res := fn_record_attendance(jsonb_build_object(
    'id', 'p26e_att_1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'authMethod', 'QR'));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: tokenless attendance must be rejected: %', v_res;
  end if;
  v_res := fn_record_attendance(jsonb_build_object(
    'id', 'p26e_att_1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'authMethod', 'QR', 'memberToken', v_tok1));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ON FAIL: own token attendance must succeed: %', v_res;
  end if;
  select count(*) into v_cnt from attendance_logs where id = 'p26e_att_1';
  if v_cnt <> 1 then
    raise exception 'T6-ON FAIL: attendance must be stored once (count=%)', v_cnt;
  end if;

  -- 2f. Comments: add / edit / delete
  v_res := fn_add_comment(jsonb_build_object(
    'id', 'p26e_c1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'text', '토큰 없음'));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: tokenless comment must be rejected: %', v_res;
  end if;
  v_res := fn_add_comment(jsonb_build_object(
    'id', 'p26e_c1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'text', '본인 댓글', 'memberToken', v_tok1));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ON FAIL: own comment must succeed: %', v_res;
  end if;
  select count(*) into v_cnt from schedule_comment_events where id = 'p26e_c1';
  if v_cnt <> 1 then
    raise exception 'T6-ON FAIL: comment must be stored once (count=%)', v_cnt;
  end if;

  v_res := fn_edit_comment(jsonb_build_object(
    'id', 'p26e_c1e', 'targetId', 'p26e_c1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'text', '남이 수정', 'memberToken', v_tok2));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: editing as another member must be rejected: %', v_res;
  end if;
  v_res := fn_edit_comment(jsonb_build_object(
    'id', 'p26e_c1e', 'targetId', 'p26e_c1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'text', '본인 수정', 'memberToken', v_tok1));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ON FAIL: own edit must succeed: %', v_res;
  end if;

  -- P1-1: 단원 2가 본인 memberId + 본인 토큰으로 단원 1의 댓글(p26e_c1) 수정·삭제 시도 → 거부
  v_res := fn_edit_comment(jsonb_build_object(
    'id', 'p26e_c1e_idor', 'targetId', 'p26e_c1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_2',
    'memberName', '엔포스둘', 'part', '알토', 'text', '타인 댓글 위조 수정', 'memberToken', v_tok2));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: editing another author comment with own memberId must be rejected: %', v_res;
  end if;
  v_res := fn_delete_comment(jsonb_build_object(
    'id', 'p26e_c1d_idor', 'targetId', 'p26e_c1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_2',
    'memberName', '엔포스둘', 'part', '알토', 'memberToken', v_tok2));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: deleting another author comment with own memberId must be rejected: %', v_res;
  end if;

  v_res := fn_delete_comment(jsonb_build_object(
    'id', 'p26e_c1d', 'targetId', 'p26e_c1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너'));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: tokenless delete must be rejected: %', v_res;
  end if;
  v_res := fn_delete_comment(jsonb_build_object(
    'id', 'p26e_c1d', 'targetId', 'p26e_c1', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_1',
    'memberName', '엔포스하나', 'part', '테너', 'adminToken', v_admin_token));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ADMIN FAIL: operator delete comment must succeed: %', v_res;
  end if;

  -- P1-3: fn_log_listen_session 토큰 없음·타인 토큰 거부
  v_res := fn_log_listen_session(jsonb_build_object(
    'chunkId', 'p26e_chunk_no_tok', 'memberId', 'p26e_1', 'pieceId', 'missing', 'trackId', 'missing', 'listenedSeconds', 30));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: tokenless listen session must be rejected: %', v_res;
  end if;
  v_res := fn_log_listen_session(jsonb_build_object(
    'chunkId', 'p26e_chunk_wrong_tok', 'memberId', 'p26e_1', 'pieceId', 'missing', 'trackId', 'missing', 'listenedSeconds', 30, 'memberToken', v_tok2));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: foreign-token listen session must be rejected: %', v_res;
  end if;

  -- 2g. Reactions, seen state
  v_res := fn_add_comment(jsonb_build_object(
    'id', 'p26e_c2', 'scheduleId', 'p26e_sched', 'memberId', 'p26e_2',
    'memberName', '엔포스둘', 'part', '알토', 'text', '반응 대상', 'memberToken', v_tok2));
  v_res := fn_add_reaction(jsonb_build_object(
    'id', 'p26e_r1', 'commentId', 'p26e_c2', 'memberId', 'p26e_1', 'emoji', '👍', 'action', 'ADD'));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: tokenless reaction must be rejected: %', v_res;
  end if;
  v_res := fn_add_reaction(jsonb_build_object(
    'id', 'p26e_r1', 'commentId', 'p26e_c2', 'memberId', 'p26e_1', 'emoji', '👍', 'action', 'ADD',
    'memberToken', v_tok1));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ON FAIL: own reaction must succeed: %', v_res;
  end if;

  v_res := fn_mark_seen(jsonb_build_object(
    'memberId', 'p26e_1', 'items', jsonb_build_array(jsonb_build_object('kind', 'news', 'scope', ''))));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: tokenless mark_seen must be rejected: %', v_res;
  end if;
  v_res := fn_mark_seen(jsonb_build_object(
    'memberId', 'p26e_1', 'memberToken', v_tok1,
    'items', jsonb_build_array(jsonb_build_object('kind', 'news', 'scope', ''))));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-ON FAIL: own mark_seen must succeed: %', v_res;
  end if;

  v_res := fn_get_seen_state(jsonb_build_object('memberIds', jsonb_build_array('p26e_1', 'p26e_alias')));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: tokenless get_seen_state must be rejected: %', v_res;
  end if;
  v_res := fn_get_seen_state(jsonb_build_object(
    'memberIds', jsonb_build_array('p26e_1', 'p26e_alias'), 'memberToken', v_tok1));
  if (v_res->>'success')::boolean is not true or jsonb_array_length(v_res->'rows') < 1 then
    raise exception 'T6-ON FAIL: own+alias get_seen_state must succeed with rows: %', v_res;
  end if;
  v_res := fn_get_seen_state(jsonb_build_object(
    'memberIds', jsonb_build_array('p26e_1', 'p26e_2'), 'memberToken', v_tok1));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T6-ON FAIL: get_seen_state for another member id must be rejected: %', v_res;
  end if;

  -- 2h. bind / register rejected
  v_res := fn_bind_existing_member(jsonb_build_object(
    'memberId', 'p26e_2', 'phone', '010-5555-2222', 'deviceId', 'dev-new2'));
  if v_res->>'code' <> 'MEMBER_AUTH_ENFORCED' then
    raise exception 'T6-ON FAIL: bind must be rejected when enforced: %', v_res;
  end if;
  v_res := fn_register_and_bind_member(jsonb_build_object(
    'name', '신규막기', 'part', '테너', 'phone', '010-7777-8888', 'deviceId', 'dev-x'));
  if v_res->>'code' <> 'MEMBER_AUTH_ENFORCED' then
    raise exception 'T6-ON FAIL: register must be rejected when enforced: %', v_res;
  end if;
  select count(*) into v_cnt from members where name = '신규막기';
  if v_cnt <> 0 then
    raise exception 'T6-ON FAIL: rejected register must not insert a member';
  end if;

  -- 2i. Snapshot masking (phoneLast4 stays; pin_hash never present)
  v_snap := fn_get_initial_snapshot();
  select m into v_snap_member
    from jsonb_array_elements(v_snap->'data'->'members') m where m->>'id' = 'p26e_1';
  if v_snap_member->>'phone' <> '' or v_snap_member->>'boundDeviceId' <> '' then
    raise exception 'T6-MASK FAIL: phone/boundDeviceId must be blank when enforced: %', v_snap_member;
  end if;
  if v_snap_member->>'phoneLast4' <> '1111' then
    raise exception 'T6-MASK FAIL: phoneLast4 must stay: %', v_snap_member;
  end if;
  if (v_snap_member->>'hasPin')::boolean is not true then
    raise exception 'T6-MASK FAIL: hasPin must stay true for a member with PIN: %', v_snap_member;
  end if;
  if v_snap::text like '%pin_hash%' or v_snap::text like '%$2a$%' then
    raise exception 'T6-MASK FAIL: snapshot must not contain pin_hash material';
  end if;

  -- 2j. fn_admin_get_members_private
  v_res := fn_admin_get_members_private(jsonb_build_object());
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'T6-PRIVATE FAIL: no token must be rejected: %', v_res;
  end if;
  v_res := fn_admin_get_members_private(jsonb_build_object('memberToken', v_tok1));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'T6-PRIVATE FAIL: member token must not open private list: %', v_res;
  end if;
  v_res := fn_admin_get_members_private(jsonb_build_object('adminToken', v_admin_token));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T6-PRIVATE FAIL: admin token must succeed: %', v_res;
  end if;
  select m into v_snap_member
    from jsonb_array_elements(v_res->'data') m where m->>'id' = 'p26e_1';
  if v_snap_member->>'phone' <> '010-5555-1111' or v_snap_member->>'boundDeviceId' <> 'dev-secret-1' then
    raise exception 'T6-PRIVATE FAIL: phone/boundDeviceId must be included: %', v_snap_member;
  end if;
  if v_res::text like '%pin_hash%' or v_res::text like '%$2a$%' then
    raise exception 'T6-PRIVATE FAIL: private list must not contain pin_hash material';
  end if;

  -- 2k. The switch cannot be flipped through SAVE_CONFIG
  v_res := fn_save_config(jsonb_build_object('adminToken', v_admin_token, 'memberAuthEnforced', 'false'));
  if not fn_member_auth_enforced() then
    raise exception 'T6-SWITCH FAIL: SAVE_CONFIG must not change memberAuthEnforced';
  end if;

  -- --------------------------------------------------------------------------
  -- 3. Lockdown (only when 20261213020000 has been applied)
  -- --------------------------------------------------------------------------
  if not exists (select 1 from pg_policies where tablename = 'members' and policyname = 'Allow read members') then
    if has_table_privilege('anon', 'members', 'select')
       or has_table_privilege('authenticated', 'members', 'select') then
      raise exception 'T6-LOCK FAIL: members policy dropped but SELECT privilege remains';
    end if;
  end if;
end;
$$;

rollback;
