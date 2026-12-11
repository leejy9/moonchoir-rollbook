-- ==============================================================================
-- Phase 3 RPC Sync & Integrity Regression Check (Plan 23)
-- Runs inside a rolled-back transaction against the real schema and RPCs.
-- ==============================================================================
begin;

do $$
declare
  v_admin_token text := repeat('q', 64);
  v_res jsonb;
  v_mem record;
  v_cnt integer;
  v_sched record;
  v_loc record;
  v_snap jsonb;
  v_snap_mem jsonb;
begin
  insert into admin_sessions (token_hash, tier, expires_at)
  values (fn_admin_token_hash(v_admin_token), 'admin', now() + interval '1 hour');

  -- --------------------------------------------------------------------------
  -- P3-1: fn_bind_existing_member (unset phone_last4, phone backfill, boundDeviceId)
  -- --------------------------------------------------------------------------
  insert into members (id, name, part, phone_last4, phone, role, status, joined_at, member_status, created_at)
  values ('p3_mem_unset', '박과거', '소프라노', '0000', '', 'MEMBER', 'ACTIVE', '2026-01-01', '정단원', '2026-11-20T00:00:00Z'::timestamptz);

  v_res := fn_bind_existing_member(jsonb_build_object(
    'memberId', 'p3_mem_unset',
    'deviceId', 'dev_first',
    'phone', '010-1234-5678',
    'phoneLast4', '5678'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true
     or v_res->>'boundDeviceId' <> 'dev_first' then
    raise exception 'P3-1a FAIL: expected success + boundDeviceId dev_first, got %', v_res;
  end if;
  select * into v_mem from members where id = 'p3_mem_unset';
  if v_mem.phone <> '010-1234-5678' or v_mem.phone_last4 <> '5678' or v_mem.bound_device_id <> 'dev_first' then
    raise exception 'P3-1a FAIL: phone backfill not persisted: %', to_jsonb(v_mem);
  end if;

  -- Second browser preserves first boundDeviceId and returns it
  v_res := fn_bind_existing_member(jsonb_build_object(
    'memberId', 'p3_mem_unset',
    'deviceId', 'dev_second',
    'phone', '010-1234-5678',
    'phoneLast4', '5678'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true
     or v_res->>'boundDeviceId' <> 'dev_first' then
    raise exception 'P3-1b FAIL: expected first boundDeviceId preserved, got %', v_res;
  end if;

  -- Wrong phone rejected
  v_res := fn_bind_existing_member(jsonb_build_object(
    'memberId', 'p3_mem_unset',
    'deviceId', 'dev_third',
    'phone', '010-9999-0000',
    'phoneLast4', '0000'
  ));
  if coalesce((v_res->>'success')::boolean, true) is not false then
    raise exception 'P3-1c FAIL: wrong phone should be rejected: %', v_res;
  end if;

  -- NULL phone_last4 treated as unset
  insert into members (id, name, part, phone_last4, phone, role, status)
  values ('p3_mem_null_last4', '이널번호', '알토', null, '', 'MEMBER', 'ACTIVE');
  v_res := fn_bind_existing_member(jsonb_build_object(
    'memberId', 'p3_mem_null_last4',
    'deviceId', 'dev_null',
    'phone', '010-2222-3333',
    'phoneLast4', '3333'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'P3-1d FAIL: NULL phone_last4 should be allowed: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- P3-2: Comment RPCs idempotency on retry
  -- --------------------------------------------------------------------------
  v_res := fn_add_comment(jsonb_build_object(
    'id', 'p3_cmt_1', 'scheduleId', 'p3_sch_1', 'memberId', 'p3_mem_unset',
    'memberName', '박과거', 'part', '소프라노', 'text', '첫 댓글'
  ));
  v_res := fn_add_comment(jsonb_build_object(
    'id', 'p3_cmt_1', 'scheduleId', 'p3_sch_1', 'memberId', 'p3_mem_unset',
    'memberName', '박과거', 'part', '소프라노', 'text', '첫 댓글'
  ));
  select count(*) into v_cnt from schedule_comment_events where id = 'p3_cmt_1';
  if v_cnt <> 1 or coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'P3-2a FAIL: add_comment retry failed: cnt=% res=%', v_cnt, v_res;
  end if;

  v_res := fn_edit_comment(jsonb_build_object(
    'id', 'p3_cmt_edit_1', 'scheduleId', 'p3_sch_1', 'memberId', 'p3_mem_unset',
    'memberName', '박과거', 'part', '소프라노', 'targetId', 'p3_cmt_1', 'text', '수정 댓글'
  ));
  v_res := fn_edit_comment(jsonb_build_object(
    'id', 'p3_cmt_edit_1', 'scheduleId', 'p3_sch_1', 'memberId', 'p3_mem_unset',
    'memberName', '박과거', 'part', '소프라노', 'targetId', 'p3_cmt_1', 'text', '수정 댓글'
  ));
  select count(*) into v_cnt from schedule_comment_events where id = 'p3_cmt_edit_1';
  if v_cnt <> 1 then
    raise exception 'P3-2b FAIL: edit_comment retry failed: cnt=%', v_cnt;
  end if;

  v_res := fn_delete_comment(jsonb_build_object(
    'id', 'p3_cmt_del_1', 'scheduleId', 'p3_sch_1', 'memberId', 'p3_mem_unset',
    'memberName', '박과거', 'part', '소프라노', 'targetId', 'p3_cmt_1'
  ));
  v_res := fn_delete_comment(jsonb_build_object(
    'id', 'p3_cmt_del_1', 'scheduleId', 'p3_sch_1', 'memberId', 'p3_mem_unset',
    'memberName', '박과거', 'part', '소프라노', 'targetId', 'p3_cmt_1'
  ));
  select count(*) into v_cnt from schedule_comment_events where id = 'p3_cmt_del_1';
  if v_cnt <> 1 then
    raise exception 'P3-2c FAIL: delete_comment retry failed: cnt=%', v_cnt;
  end if;

  -- --------------------------------------------------------------------------
  -- P3-3: fn_register_member duplicate pre-check + status support
  -- --------------------------------------------------------------------------
  v_res := fn_register_member(jsonb_build_object(
    'adminToken', v_admin_token,
    'id', 'p3_mem_dup_check',
    'name', '박과거',
    'part', '소프라노',
    'phone', '01012345678'
  ));
  if coalesce((v_res->>'success')::boolean, true) is not false
     or v_res->>'existingMemberId' <> 'p3_mem_unset' then
    raise exception 'P3-3a FAIL: expected duplicate conflict for p3_mem_unset, got %', v_res;
  end if;

  v_res := fn_register_member(jsonb_build_object(
    'adminToken', v_admin_token,
    'id', 'p3_mem_inactive',
    'name', '최휴면',
    'part', '베이스',
    'status', 'INACTIVE',
    'phone', ''
  ));
  select * into v_mem from members where id = 'p3_mem_inactive';
  if not found or v_mem.status <> 'INACTIVE' then
    raise exception 'P3-3b FAIL: expected INACTIVE status, got %', to_jsonb(v_mem);
  end if;

  -- --------------------------------------------------------------------------
  -- P3-4: fn_update_member historyItems[] (auto-return 2-row persistence)
  -- --------------------------------------------------------------------------
  insert into member_status_history (id, member_id, name, status, part, start_date, end_date, reason)
  values ('p3_hist_0', 'p3_mem_unset', '박과거', '정단원', '소프라노', '2026-01-01', '2999-12-31', '초기 등록');

  v_res := fn_update_member(jsonb_build_object(
    'adminToken', v_admin_token,
    'id', 'p3_mem_unset',
    'name', '박과거',
    'part', '소프라노',
    'memberStatus', '휴단원',
    'historyItems', jsonb_build_array(
      jsonb_build_object(
        'id', 'p3_hist_1',
        'status', '휴단원',
        'part', '소프라노',
        'startDate', '2026-12-01',
        'endDate', '2027-02-28',
        'reason', '개인 사정'
      ),
      jsonb_build_object(
        'id', 'p3_hist_2',
        'status', '정단원',
        'part', '소프라노',
        'startDate', '2027-03-01',
        'endDate', '2999-12-31',
        'reason', '[자동복귀] 기간 종료'
      )
    )
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'P3-4 FAIL: update_member failed: %', v_res;
  end if;
  if (select end_date from member_status_history where id = 'p3_hist_0') <> '2026-11-30'
     or (select end_date from member_status_history where id = 'p3_hist_1') <> '2027-02-28'
     or (select start_date from member_status_history where id = 'p3_hist_2') <> '2027-03-01'
     or (select end_date from member_status_history where id = 'p3_hist_2') <> '2999-12-31' then
    raise exception 'P3-4 FAIL: unexpected history periods for p3_mem_unset';
  end if;

  -- --------------------------------------------------------------------------
  -- P3-5: fn_merge_members phone & device carry-over
  -- --------------------------------------------------------------------------
  insert into members (id, name, part, phone_last4, phone, role, status, bound_device_id, bound_device_at)
  values
    ('p3_rep', '김병합', '테너', '0000', '', 'MEMBER', 'ACTIVE', '', ''),
    ('p3_sec', '김병합', '테너', '7788', '010-5555-7788', 'MEMBER', 'ACTIVE', 'dev_sec', '2026-11-01 10:00:00');

  v_res := fn_merge_members(jsonb_build_object(
    'adminToken', v_admin_token,
    'canonicalId', 'p3_rep',
    'secondaryId', 'p3_sec'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'P3-5a FAIL: merge failed: %', v_res;
  end if;
  select * into v_mem from members where id = 'p3_rep';
  if v_mem.phone <> '010-5555-7788' or v_mem.phone_last4 <> '7788'
     or v_mem.bound_device_id <> 'dev_sec' or v_mem.bound_device_at <> '2026-11-01 10:00:00' then
    raise exception 'P3-5a FAIL: canonical did not inherit fields: %', to_jsonb(v_mem);
  end if;

  -- Do not overwrite bound_device_at when canonical already has bound_device_id
  insert into members (id, name, part, phone_last4, phone, role, status, bound_device_id, bound_device_at)
  values
    ('p3_rep2', '김보존', '테너', '1111', '010-0000-1111', 'MEMBER', 'ACTIVE', 'dev_rep2', ''),
    ('p3_sec2', '김보존', '테너', '2222', '010-0000-2222', 'MEMBER', 'ACTIVE', 'dev_sec2', '2026-11-01 12:00:00');
  v_res := fn_merge_members(jsonb_build_object(
    'adminToken', v_admin_token,
    'canonicalId', 'p3_rep2',
    'secondaryId', 'p3_sec2'
  ));
  select * into v_mem from members where id = 'p3_rep2';
  if v_mem.bound_device_id <> 'dev_rep2' or v_mem.bound_device_at <> '' then
    raise exception 'P3-5b FAIL: bound_device_at should not copy when bound_device_id already set: %', to_jsonb(v_mem);
  end if;

  -- --------------------------------------------------------------------------
  -- P3-6: fn_save_location / fn_delete_location (single default, cascade, promote)
  -- --------------------------------------------------------------------------
  v_res := fn_save_location(jsonb_build_object(
    'adminToken', v_admin_token,
    'id', 'p3_loc_a', 'name', 'A연습실', 'latitude', 37.5, 'longitude', 127.0,
    'radiusMeters', 100, 'isDefault', true
  ));
  insert into schedules (id, title, date, start_time, end_time, location_name, location_id, latitude, longitude, radius_meters)
  values ('p3_sch_loc', '장소 연동 테스트', '2026-12-05', '19:30', '21:30', 'B옛이름', 'p3_loc_b', 37.1, 127.1, 80);

  v_res := fn_save_location(jsonb_build_object(
    'adminToken', v_admin_token,
    'id', 'p3_loc_b', 'name', 'B새연습실', 'latitude', 37.6, 'longitude', 127.2,
    'radiusMeters', 150, 'isDefault', true
  ));
  select count(*) into v_cnt from locations where is_default = true;
  if v_cnt <> 1 or (select is_default from locations where id = 'p3_loc_a') is not false then
    raise exception 'P3-6a FAIL: expected single default location, count=%', v_cnt;
  end if;
  select * into v_sched from schedules where id = 'p3_sch_loc';
  if v_sched.location_name <> 'B새연습실' or v_sched.latitude <> 37.6
     or v_sched.longitude <> 127.2 or v_sched.radius_meters <> 150 then
    raise exception 'P3-6b FAIL: schedule not cascaded from location update: %', to_jsonb(v_sched);
  end if;

  v_res := fn_delete_location(jsonb_build_object('adminToken', v_admin_token, 'id', 'p3_loc_b'));
  select * into v_loc from locations where id = 'p3_loc_a';
  if not found or v_loc.is_default is not true then
    raise exception 'P3-6c FAIL: remaining location not promoted to default: %', to_jsonb(v_loc);
  end if;

  -- --------------------------------------------------------------------------
  -- P3-7: fn_get_initial_snapshot members.createdAt uses +09:00 offset
  -- --------------------------------------------------------------------------
  v_snap := fn_get_initial_snapshot();
  select elem into v_snap_mem
    from jsonb_array_elements(v_snap->'data'->'members') elem
   where elem->>'id' = 'p3_mem_unset'
   limit 1;
  if v_snap_mem->>'createdAt' <> '2026-11-20T09:00:00+09:00' then
    raise exception 'P3-7 FAIL: expected 2026-11-20T09:00:00+09:00, got %', v_snap_mem->>'createdAt';
  end if;

  -- Privilege guard
  if has_function_privilege('anon', 'fn_register_member__impl(jsonb)', 'execute')
     or has_function_privilege('anon', 'fn_update_member__body(jsonb)', 'execute')
     or has_function_privilege('anon', 'fn_merge_members__impl(jsonb)', 'execute')
     or has_function_privilege('anon', 'fn_save_location__impl(jsonb)', 'execute')
     or has_function_privilege('anon', 'fn_delete_location__impl(jsonb)', 'execute') then
    raise exception 'Privilege FAIL: internal helper executable by anon';
  end if;
end
$$;

rollback;
