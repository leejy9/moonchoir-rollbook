-- ==============================================================================
-- Phase 1 RPC Contract Regression Check (Plan 23)
-- Runs inside a rolled-back transaction against the real schema and RPCs.
-- ==============================================================================
begin;

do $$
declare
  v_admin_token text := repeat('p', 64);
  v_res jsonb;
  v_member record;
  v_log record;
  v_sched record;
  v_rsvp record;
  v_snap jsonb;
  v_snap_sched jsonb;
  v_cnt integer;
begin
  -- Seed an admin session for operator RPC calls
  insert into admin_sessions (token_hash, tier, expires_at)
  values (fn_admin_token_hash(v_admin_token), 'admin', now() + interval '1 hour');

  -- --------------------------------------------------------------------------
  -- P1-1: fn_register_and_bind_member (nested, privilege escalation, idempotent, duplicate)
  -- --------------------------------------------------------------------------
  -- 1a. Nested frontend shape { member: {...}, deviceId } + privilege escalation attempt
  v_res := fn_register_and_bind_member(jsonb_build_object(
    'member', jsonb_build_object(
      'id', 'p1_mem_nested',
      'name', '김신규',
      'part', '테너',
      'phone', '010-1234-5678',
      'phoneLast4', '',
      'role', 'ADMIN',
      'status', 'MERGED',
      'mergedIntoId', 'p1_other',
      'boundDeviceId', 'dev_inner'
    ),
    'deviceId', 'dev_top'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'P1-1a FAIL: nested register returned %', v_res;
  end if;
  if v_res->>'existingMemberId' <> 'p1_mem_nested' then
    raise exception 'P1-1a FAIL: expected existingMemberId p1_mem_nested, got %', v_res;
  end if;

  select * into v_member from members where id = 'p1_mem_nested';
  if not found or v_member.name <> '김신규' or v_member.role <> 'MEMBER'
     or v_member.status <> 'ACTIVE' or v_member.merged_into_id is not null
     or v_member.bound_device_id <> 'dev_top' or v_member.phone_last4 <> '5678' then
    raise exception 'P1-1a FAIL: unexpected member row: %', to_jsonb(v_member);
  end if;

  -- 1b. Same-id retry idempotency
  v_res := fn_register_and_bind_member(jsonb_build_object(
    'id', 'p1_mem_nested',
    'name', '김신규',
    'phone', '010-1234-5678',
    'deviceId', 'dev_top'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'P1-1b FAIL: idempotent retry failed: %', v_res;
  end if;
  select count(*) into v_cnt from members where id = 'p1_mem_nested';
  if v_cnt <> 1 then
    raise exception 'P1-1b FAIL: expected 1 row, got %', v_cnt;
  end if;

  -- 1c. Duplicate (name, phone) with different id -> clean conflict JSON
  v_res := fn_register_and_bind_member(jsonb_build_object(
    'id', 'p1_mem_dup',
    'name', '김신규',
    'phone', '01012345678',
    'deviceId', 'dev_other'
  ));
  if coalesce((v_res->>'success')::boolean, true) is not false
     or v_res->>'existingMemberId' <> 'p1_mem_nested' then
    raise exception 'P1-1c FAIL: expected duplicate conflict for p1_mem_nested, got %', v_res;
  end if;

  -- 1d. Empty name returns clean JSON instead of HTTP 400
  v_res := fn_register_and_bind_member(jsonb_build_object('deviceId', 'dev_empty'));
  if coalesce((v_res->>'success')::boolean, true) is not false then
    raise exception 'P1-1d FAIL: empty name should return success=false, got %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- P1-2: fn_clear_attendance (accepts adminNote + timestamp, safe default)
  -- --------------------------------------------------------------------------
  v_res := fn_clear_attendance(jsonb_build_object(
    'adminToken', v_admin_token,
    'scheduleId', 'p1_sch_1',
    'memberId', 'p1_mem_nested',
    'memberName', '김신규',
    'part', '테너',
    'adminNote', '관리자 출결 취소 (초기화)',
    'timestamp', '2026-10-15 20:00:00'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'P1-2a FAIL: fn_clear_attendance returned %', v_res;
  end if;
  select * into v_log from attendance_logs
   where schedule_id = 'p1_sch_1' and member_id = 'p1_mem_nested'
   order by seq desc limit 1;
  if v_log.admin_note <> '관리자 출결 취소 (초기화)' or v_log.timestamp <> '2026-10-15 20:00:00' then
    raise exception 'P1-2a FAIL: unexpected clear log %', to_jsonb(v_log);
  end if;

  -- 2b. Default adminNote when omitted still contains '취소'
  v_res := fn_clear_attendance(jsonb_build_object(
    'adminToken', v_admin_token,
    'scheduleId', 'p1_sch_1',
    'memberId', 'p1_mem_nested'
  ));
  select * into v_log from attendance_logs
   where schedule_id = 'p1_sch_1' and member_id = 'p1_mem_nested'
   order by seq desc limit 1;
  if position('취소' in v_log.admin_note) = 0 then
    raise exception 'P1-2b FAIL: default admin_note lacks 취소: %', v_log.admin_note;
  end if;

  -- --------------------------------------------------------------------------
  -- P1-3: fn_submit_rsvp (explicit isAdmin + expired token -> ADMIN_AUTH_REQUIRED)
  -- --------------------------------------------------------------------------
  insert into schedules (id, title, date, start_time, end_time, location_name, location_id,
    latitude, longitude, radius_meters, description, program_id, target_audience_type,
    target_parts, target_member_ids)
  values ('p1_sch_past', '지난 연습', '2020-01-01', '19:30', '21:30', '연습실', 'loc_old',
    37.5123, 127.0456, 120, '기존 설명', 'card_old', 'PARTS',
    array['소프라노', '알토'], array['p1_mem_nested']);

  -- 3a. Member submission (even with adminToken attached, no isAdmin) is rejected after cutoff
  v_res := fn_submit_rsvp(jsonb_build_object(
    'scheduleId', 'p1_sch_past',
    'memberId', 'p1_mem_nested',
    'status', 'ABSENT',
    'reason', '단원 시도',
    'adminToken', v_admin_token
  ));
  if coalesce((v_res->>'success')::boolean, true) is not false
     or position('마감' in coalesce(v_res->>'message', '')) = 0 then
    raise exception 'P1-3a FAIL: expected cutoff rejection without isAdmin, got %', v_res;
  end if;

  -- 3b. Explicit isAdmin=true with invalid token returns ADMIN_AUTH_REQUIRED
  v_res := fn_submit_rsvp(jsonb_build_object(
    'scheduleId', 'p1_sch_past',
    'memberId', 'p1_mem_nested',
    'status', 'ABSENT',
    'isAdmin', true,
    'adminToken', repeat('x', 64)
  ));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'P1-3b FAIL: expected ADMIN_AUTH_REQUIRED, got %', v_res;
  end if;

  -- 3c. Explicit isAdmin=true with valid adminToken succeeds on past schedule
  v_res := fn_submit_rsvp(jsonb_build_object(
    'scheduleId', 'p1_sch_past',
    'memberId', 'p1_mem_nested',
    'status', 'ABSENT',
    'reason', '관리자 지정 사유결석',
    'isAdmin', true,
    'adminToken', v_admin_token
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'P1-3c FAIL: admin rsvp failed: %', v_res;
  end if;
  select * into v_rsvp from rsvp_votes
   where schedule_id = 'p1_sch_past' and member_id = 'p1_mem_nested';
  if not found or v_rsvp.status <> 'ABSENT' or v_rsvp.reason <> '관리자 지정 사유결석' then
    raise exception 'P1-3c FAIL: unexpected rsvp row %', to_jsonb(v_rsvp);
  end if;

  -- --------------------------------------------------------------------------
  -- P1-4 & P1-5: fn_update_schedule / fn_batch_update_schedules
  -- --------------------------------------------------------------------------
  -- 5a. Partial update without array keys preserves target_parts/target_member_ids
  --     while explicitly clearing programId and description
  v_res := fn_batch_update_schedules(jsonb_build_object(
    'adminToken', v_admin_token,
    'schedules', jsonb_build_array(
      jsonb_build_object(
        'id', 'p1_sch_past',
        'programId', '',
        'description', null
      )
    )
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'P1-5a FAIL: batch update failed: %', v_res;
  end if;
  select * into v_sched from schedules where id = 'p1_sch_past';
  if v_sched.program_id <> '' or v_sched.description <> ''
     or v_sched.location_id <> 'loc_old'
     or v_sched.target_parts <> array['소프라노', '알토']
     or v_sched.target_member_ids <> array['p1_mem_nested'] then
    raise exception 'P1-5a FAIL: unexpected schedule row %', to_jsonb(v_sched);
  end if;

  -- 5b. Explicit empty arrays clear target_parts/target_member_ids
  v_res := fn_update_schedule(jsonb_build_object(
    'adminToken', v_admin_token,
    'id', 'p1_sch_past',
    'targetAudienceType', 'ALL',
    'targetParts', '[]'::jsonb,
    'targetMemberIds', '[]'::jsonb,
    'locationId', ''
  ));
  select * into v_sched from schedules where id = 'p1_sch_past';
  if v_sched.location_id <> '' or v_sched.target_parts <> '{}'::text[]
     or v_sched.target_member_ids <> '{}'::text[] then
    raise exception 'P1-5b FAIL: explicit clear failed %', to_jsonb(v_sched);
  end if;

  -- --------------------------------------------------------------------------
  -- P1-6: fn_get_initial_snapshot includes targetLat/targetLon + latitude/longitude
  -- --------------------------------------------------------------------------
  v_snap := fn_get_initial_snapshot();
  select elem into v_snap_sched
    from jsonb_array_elements(v_snap->'data'->'schedules') elem
   where elem->>'id' = 'p1_sch_past'
   limit 1;
  if (v_snap_sched->>'targetLat')::double precision <> 37.5123
     or (v_snap_sched->>'targetLon')::double precision <> 127.0456
     or (v_snap_sched->>'latitude')::double precision <> 37.5123
     or (v_snap_sched->>'longitude')::double precision <> 127.0456 then
    raise exception 'P1-6 FAIL: snapshot schedule coords mismatch: %', v_snap_sched;
  end if;

  -- --------------------------------------------------------------------------
  -- Privilege guard: internal __impl / __body functions must not be executable by anon/authenticated
  -- --------------------------------------------------------------------------
  if has_function_privilege('anon', 'fn_register_and_bind_member__impl(jsonb)', 'execute')
     or has_function_privilege('authenticated', 'fn_register_and_bind_member__impl(jsonb)', 'execute')
     or has_function_privilege('anon', 'fn_clear_attendance__impl(jsonb)', 'execute')
     or has_function_privilege('anon', 'fn_update_schedule__body(jsonb)', 'execute') then
    raise exception 'Privilege FAIL: internal helper executable by anon/authenticated';
  end if;
end
$$;

rollback;
