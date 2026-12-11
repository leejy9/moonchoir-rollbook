-- ==============================================================================
-- Moonchoir Rollbook — Phase 1 RPC Contract Fixes (Plan 23)
-- 1. P1-1: fn_register_and_bind_member + __impl (nested/flat payload, role guard, idempotency)
-- 2. P1-2: fn_clear_attendance__impl (accept adminNote + timestamp, default '관리자 출결 취소 (초기화)')
-- 3. P1-3: fn_submit_rsvp (expired adminToken -> ADMIN_AUTH_REQUIRED, KST cutoff guard)
-- 4. P1-5: fn_update_schedule__body (explicit clear for programId/locationId/description/checkInPin/seriesId)
-- 5. P1-6: fn_get_initial_snapshot (include targetLat/targetLon alongside latitude/longitude)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- P1-1a. fn_register_and_bind_member__impl
-- 복사 원본: supabase/migrations/20261119000001_rpc_functions.sql:463-514
-- ------------------------------------------------------------------------------
create or replace function fn_register_and_bind_member__impl(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_name text;
  v_phone text;
  v_existing_id text;
  v_new_id text;
  v_device_id text;
begin
  -- Accept both nested { member: {...}, deviceId } and flat { id, name, ..., deviceId }
  if jsonb_typeof(p_payload->'member') = 'object' then
    p_payload := (p_payload->'member') || (p_payload - 'member');
  end if;

  v_name := trim(coalesce(p_payload->>'name', ''));
  if v_name = '' then
    return jsonb_build_object(
      'success', false,
      'message', '이름을 입력해 주세요.'
    );
  end if;

  v_phone := regexp_replace(coalesce(p_payload->>'phone', ''), '[^0-9]', '', 'g');
  v_new_id := coalesce(nullif(trim(p_payload->>'id'), ''), 'mem_new_' || extract(epoch from now())::bigint);
  v_device_id := coalesce(
    nullif(trim(p_payload->>'deviceId'), ''),
    nullif(trim(p_payload->>'boundDeviceId'), ''),
    ''
  );

  -- 0. Idempotency: network retry with the same member id
  if exists (select 1 from members where id = v_new_id) then
    return jsonb_build_object(
      'success', true,
      'message', '단원 가입 및 기기 연동 완료',
      'existingMemberId', v_new_id
    );
  end if;

  -- 1. Check duplicate active/inactive member by name + normalized phone (only when phone is non-empty)
  if v_phone <> '' then
    select id into v_existing_id
      from members
     where trim(name) = v_name
       and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_phone
       and status in ('ACTIVE', 'INACTIVE')
     limit 1;

    if v_existing_id is not null then
      return jsonb_build_object(
        'success', false,
        'message', '이미 등록된 단원입니다.',
        'existingMemberId', v_existing_id
      );
    end if;
  end if;

  -- 2. Insert new member
  insert into members (
    id, name, part, phone_last4, phone, role, status, joined_at,
    member_status, note, bound_device_id, bound_device_at
  ) values (
    v_new_id,
    v_name,
    coalesce(nullif(trim(p_payload->>'part'), ''), '소프라노'),
    coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), right(v_phone, 4)),
    coalesce(p_payload->>'phone', ''),
    coalesce(nullif(trim(p_payload->>'role'), ''), 'MEMBER'),
    'ACTIVE',
    coalesce(nullif(trim(p_payload->>'joinedAt'), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD')),
    coalesce(nullif(trim(p_payload->>'memberStatus'), ''), '정단원'),
    coalesce(p_payload->>'note', ''),
    v_device_id,
    fn_get_kst_now_string()
  );

  return jsonb_build_object(
    'success', true,
    'message', '단원 가입 및 기기 연동 완료',
    'existingMemberId', v_new_id
  );
end;
$$;

revoke all on function fn_register_and_bind_member__impl(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- P1-1b. fn_register_and_bind_member (public wrapper)
-- 복사 원본: supabase/migrations/20261121000000_security_hardening.sql:495-506
-- ------------------------------------------------------------------------------
create or replace function fn_register_and_bind_member(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_flat jsonb;
  v_device_id text;
begin
  -- Merge nested member first, then top-level keys win (e.g. top-level deviceId)
  if jsonb_typeof(p_payload->'member') = 'object' then
    v_flat := (p_payload->'member') || (p_payload - 'member');
    v_device_id := coalesce(
      nullif(trim(p_payload->>'deviceId'), ''),
      nullif(trim(p_payload->'member'->>'boundDeviceId'), ''),
      nullif(trim(p_payload->'member'->>'deviceId'), ''),
      ''
    );
  else
    v_flat := coalesce(p_payload, '{}'::jsonb);
    v_device_id := coalesce(
      nullif(trim(p_payload->>'deviceId'), ''),
      nullif(trim(p_payload->>'boundDeviceId'), ''),
      ''
    );
  end if;

  -- Self-registration may never assign a privileged role, status, or merge pointer
  return fn_register_and_bind_member__impl(
    (v_flat - 'adminToken' - 'role' - 'status' - 'mergedIntoId')
      || jsonb_build_object(
        'role', 'MEMBER',
        'status', 'ACTIVE',
        'deviceId', v_device_id
      )
  );
end;
$$;

revoke all on function fn_register_and_bind_member(jsonb) from public;
grant execute on function fn_register_and_bind_member(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- P1-2. fn_clear_attendance__impl
-- 복사 원본: supabase/migrations/20261119000001_rpc_functions.sql:294-319
-- ------------------------------------------------------------------------------
create or replace function fn_clear_attendance__impl(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_log_id text := 'clear_' || replace(gen_random_uuid()::text, '-', '');
begin
  insert into attendance_logs (
    id, timestamp, schedule_id, member_id, member_name, part,
    auth_method, is_verified_location, admin_note, device_id
  ) values (
    v_log_id,
    coalesce(nullif(trim(p_payload->>'timestamp'), ''), fn_get_kst_now_string()),
    p_payload->>'scheduleId',
    p_payload->>'memberId',
    coalesce(p_payload->>'memberName', ''),
    coalesce(p_payload->>'part', ''),
    'MANUAL_BY_ADMIN',
    true,
    coalesce(nullif(trim(p_payload->>'adminNote'), ''), '관리자 출결 취소 (초기화)'),
    coalesce(p_payload->>'deviceId', '')
  );

  return jsonb_build_object('success', true, 'message', '출석이 성공적으로 초기화되었습니다.');
end;
$$;

revoke all on function fn_clear_attendance__impl(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- P1-3. fn_submit_rsvp
-- 복사 원본: supabase/migrations/20261121000000_security_hardening.sql:424-475
-- ------------------------------------------------------------------------------
create or replace function fn_submit_rsvp(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_schedule_id text := p_payload->>'scheduleId';
  v_member_id text := p_payload->>'memberId';
  v_wants_admin boolean := coalesce((p_payload->>'isAdmin')::boolean, false);
  v_is_admin boolean := false;
  v_schedule_date text;
  v_schedule_time text;
  v_cutoff_time timestamptz;
begin
  -- The cutoff exemption applies only to explicit, verified operator requests.
  if v_wants_admin then
    if not fn_check_admin_token(p_payload->>'adminToken', 'admin') then
      return fn_admin_auth_required();
    end if;
    v_is_admin := true;
  end if;

  if not v_is_admin then
    select date, start_time into v_schedule_date, v_schedule_time
      from schedules where id = v_schedule_id;

    if nullif(trim(v_schedule_date), '') is not null
       and nullif(trim(v_schedule_time), '') is not null then
      v_cutoff_time := ((trim(v_schedule_date) || ' ' || trim(v_schedule_time) || ':00')::timestamp at time zone 'Asia/Seoul') - interval '1 hour';
      if now() >= v_cutoff_time then
        return jsonb_build_object('success', false, 'message', '연습 시작 1시간 전 투표 마감되었습니다.');
      end if;
    end if;
  end if;

  insert into rsvp_votes (
    id, schedule_id, member_id, member_name, part, status, reason, timestamp
  ) values (
    coalesce(p_payload->>'id', 'rsvp_' || replace(gen_random_uuid()::text, '-', '')),
    v_schedule_id,
    v_member_id,
    coalesce(p_payload->>'memberName', ''),
    coalesce(p_payload->>'part', ''),
    coalesce(p_payload->>'status', 'ATTEND'),
    coalesce(p_payload->>'reason', ''),
    coalesce(p_payload->>'timestamp', fn_get_kst_now_string())
  )
  on conflict (schedule_id, member_id) do update set
    status = excluded.status,
    reason = excluded.reason,
    timestamp = excluded.timestamp,
    received_at = now();

  return jsonb_build_object('success', true, 'message', '투표가 반영되었습니다.');
end;
$$;

revoke all on function fn_submit_rsvp(jsonb) from public;
grant execute on function fn_submit_rsvp(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- P1-5. fn_update_schedule__body
-- 복사 원본: supabase/migrations/20261124020000_fix_update_schedule_arrays.sql:8-56
-- ------------------------------------------------------------------------------
create or replace function fn_update_schedule__body(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
begin
  update schedules
     set title = coalesce(p_payload->>'title', title),
         date = coalesce(p_payload->>'date', date),
         start_time = coalesce(p_payload->>'startTime', start_time),
         end_time = coalesce(p_payload->>'endTime', end_time),
         location_name = coalesce(p_payload->>'locationName', location_name),
         location_id = case when p_payload ? 'locationId' then coalesce(p_payload->>'locationId', '') else location_id end,
         latitude = coalesce(nullif(p_payload->>'targetLat', '')::double precision, latitude),
         longitude = coalesce(nullif(p_payload->>'targetLon', '')::double precision, longitude),
         radius_meters = coalesce(nullif(p_payload->>'radiusMeters', '')::integer, radius_meters),
         category = coalesce(p_payload->>'category', category),
         check_in_pin = case when p_payload ? 'checkInPin' then coalesce(p_payload->>'checkInPin', '') else check_in_pin end,
         description = case when p_payload ? 'description' then coalesce(p_payload->>'description', '') else description end,
         program_id = case when p_payload ? 'programId' then coalesce(p_payload->>'programId', '') else program_id end,
         series_id = case when p_payload ? 'seriesId' then coalesce(p_payload->>'seriesId', '') else series_id end,
         series_index = coalesce(nullif(p_payload->>'seriesIndex', '')::integer, series_index),
         series_total = coalesce(nullif(p_payload->>'seriesTotal', '')::integer, series_total),
         is_archived = coalesce(nullif(p_payload->>'isArchived', '')::boolean, is_archived),
         is_cancelled = coalesce(nullif(p_payload->>'isCancelled', '')::boolean, is_cancelled),
         target_audience_type = coalesce(p_payload->>'targetAudienceType', target_audience_type),
         target_parts = case
           when not (p_payload ? 'targetParts') then target_parts
           when jsonb_typeof(p_payload->'targetParts') = 'array' then
             array(select jsonb_array_elements_text(p_payload->'targetParts'))
           when jsonb_typeof(p_payload->'targetParts') = 'string' and (p_payload->>'targetParts') != '' then
             string_to_array(p_payload->>'targetParts', ',')
           else '{}'::text[]
         end,
         target_member_ids = case
           when not (p_payload ? 'targetMemberIds') then target_member_ids
           when jsonb_typeof(p_payload->'targetMemberIds') = 'array' then
             array(select jsonb_array_elements_text(p_payload->'targetMemberIds'))
           when jsonb_typeof(p_payload->'targetMemberIds') = 'string' and (p_payload->>'targetMemberIds') != '' then
             string_to_array(p_payload->>'targetMemberIds', ',')
           else '{}'::text[]
         end,
         visibility = coalesce(p_payload->>'visibility', visibility),
         updated_at = now()
   where id = p_payload->>'id';

  return jsonb_build_object('success', true, 'message', '일정이 수정되었습니다.');
end;
$$;

revoke all on function fn_update_schedule__body(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- P1-6. fn_get_initial_snapshot
-- 복사 원본: supabase/migrations/20261127000000_v3_reactions_seen.sql:391-588
-- ------------------------------------------------------------------------------
create or replace function fn_get_initial_snapshot()
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_members jsonb;
  v_schedules jsonb;
  v_rsvp_votes jsonb;
  v_logs jsonb;
  v_locations jsonb;
  v_member_history jsonb;
  v_program_cards jsonb;
  v_comments jsonb;
  v_reactions jsonb;
  v_config jsonb;
begin
  -- 1. Members
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'name', m.name,
      'part', m.part,
      'phoneLast4', m.phone_last4,
      'phone', m.phone,
      'role', m.role,
      'status', m.status,
      'joinedAt', m.joined_at,
      'memberStatus', m.member_status,
      'note', m.note,
      'boundDeviceId', m.bound_device_id,
      'boundDeviceAt', m.bound_device_at,
      'mergedIntoId', m.merged_into_id,
      'createdAt', to_char(m.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SSOF')
    ) order by m.name
  ), '[]'::jsonb) into v_members from members m;

  -- 2. Schedules (targetLat/targetLon added alongside latitude/longitude for compatibility)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'title', s.title,
      'date', s.date,
      'startTime', s.start_time,
      'endTime', s.end_time,
      'locationName', s.location_name,
      'locationId', s.location_id,
      'latitude', s.latitude,
      'longitude', s.longitude,
      'targetLat', s.latitude,
      'targetLon', s.longitude,
      'radiusMeters', s.radius_meters,
      'category', s.category,
      'checkInPin', s.check_in_pin,
      'description', s.description,
      'programId', s.program_id,
      'seriesId', s.series_id,
      'seriesIndex', s.series_index,
      'seriesTotal', s.series_total,
      'isArchived', s.is_archived,
      'isCancelled', s.is_cancelled,
      'targetAudienceType', s.target_audience_type,
      'targetParts', coalesce(to_jsonb(s.target_parts), '[]'::jsonb),
      'targetMemberIds', coalesce(to_jsonb(s.target_member_ids), '[]'::jsonb),
      'visibility', s.visibility
    ) order by s.date, s.start_time
  ), '[]'::jsonb) into v_schedules from schedules s;

  -- 3. RSVP Votes
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'scheduleId', r.schedule_id,
      'memberId', r.member_id,
      'memberName', r.member_name,
      'part', r.part,
      'status', r.status,
      'reason', r.reason,
      'timestamp', r.timestamp
    )
  ), '[]'::jsonb) into v_rsvp_votes from rsvp_votes r;

  -- 4. Raw Attendance Logs (Ordered by seq to preserve append-order projection)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'timestamp', l.timestamp,
      'scheduleId', l.schedule_id,
      'memberId', l.member_id,
      'memberName', l.member_name,
      'part', l.part,
      'authMethod', l.auth_method,
      'isVerifiedLocation', l.is_verified_location,
      'adminNote', l.admin_note,
      'distanceMeters', l.distance_meters,
      'deviceId', l.device_id
    ) order by l.seq asc
  ), '[]'::jsonb) into v_logs from attendance_logs l;

  -- 5. Locations
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', loc.id,
      'name', loc.name,
      'address', loc.address,
      'detailAddress', loc.detail_address,
      'entranceNote', loc.entrance_note,
      'latitude', loc.latitude,
      'longitude', loc.longitude,
      'radiusMeters', loc.radius_meters,
      'isDefault', loc.is_default
    ) order by loc.name
  ), '[]'::jsonb) into v_locations from locations loc;

  -- 6. Member History
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', h.id,
      'memberId', h.member_id,
      'name', h.name,
      'status', h.status,
      'part', h.part,
      'startDate', h.start_date,
      'endDate', h.end_date,
      'reason', h.reason,
      'createdAt', h.created_at
    ) order by h.start_date desc
  ), '[]'::jsonb) into v_member_history from member_status_history h;

  -- 7. Program Cards
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'title', c.title,
      'description', c.description,
      'category', c.category,
      'defaultLocationId', c.default_location_id,
      'defaultStartTime', c.default_start_time,
      'defaultEndTime', c.default_end_time,
      'isArchived', c.is_archived,
      'createdAt', c.created_at,
      'targetAudienceType', c.target_audience_type,
      'targetParts', coalesce(to_jsonb(c.target_parts), '[]'::jsonb),
      'targetMemberIds', coalesce(to_jsonb(c.target_member_ids), '[]'::jsonb)
    ) order by c.created_at desc
  ), '[]'::jsonb) into v_program_cards from program_cards c;

  -- 8. Comments (Ordered by seq asc to preserve event projection folding)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', cmt.id,
      'scheduleId', cmt.schedule_id,
      'memberId', cmt.member_id,
      'memberName', cmt.member_name,
      'part', cmt.part,
      'action', cmt.action,
      'targetId', cmt.target_id,
      'text', cmt.text,
      'timestamp', cmt.timestamp,
      'deviceId', cmt.device_id,
      'receivedAt', to_char(cmt.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'mentionMemberIds', to_jsonb(cmt.mention_member_ids)
    ) order by cmt.seq asc
  ), '[]'::jsonb) into v_comments from schedule_comment_events cmt;

  -- 8b. Comment Reactions (Ordered by seq asc)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'commentId', r.comment_id,
      'scheduleId', r.schedule_id,
      'memberId', r.member_id,
      'emoji', r.emoji,
      'action', r.action,
      'deviceId', r.device_id,
      'receivedAt', to_char(r.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ) order by r.seq asc
  ), '[]'::jsonb) into v_reactions from comment_reaction_events r;

  -- 9. Config (Key-Value map from app_config)
  select coalesce(jsonb_object_agg(cfg.key, cfg.value), '{}'::jsonb)
    into v_config from app_config cfg;

  return jsonb_build_object(
    'success', true,
    'timestamp', fn_get_kst_now_string(),
    'data', jsonb_build_object(
      'members', v_members,
      'schedules', v_schedules,
      'rsvpVotes', v_rsvp_votes,
      'logs', v_logs,
      'locations', v_locations,
      'memberHistory', v_member_history,
      'programCards', v_program_cards,
      'comments', v_comments,
      'reactions', v_reactions,
      'config', v_config
    )
  );
end;
$$;

revoke all on function fn_get_initial_snapshot() from public;
grant execute on function fn_get_initial_snapshot() to anon, authenticated;

notify pgrst, 'reload schema';
