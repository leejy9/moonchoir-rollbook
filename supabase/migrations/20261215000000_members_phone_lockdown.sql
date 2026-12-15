-- ==============================================================================
-- Moonchoir Rollbook — Plan 26b T1: Members Phone Lockdown
-- (20261215000000_members_phone_lockdown.sql)
--
-- 1. members 직접 SELECT 정책 삭제 및 members / members_public 권한 회수
--    (members_public 뷰는 삭제하지 않고 권한만 회수)
-- 2. fn_get_initial_snapshot(): 스위치와 무관하게 phone을 항상 ''로 마스킹
--    (복사 원본: supabase/migrations/20261213010000_member_auth_enforce.sql:946-1156)
-- 3. fn_update_member__body(): 빈 phone / phoneLast4로 기존 값을 덮지 않도록 방어
--    (복사 원본: supabase/migrations/20261128010000_fix_rpc_sync_phase3.sql:290-402)
--
-- Idempotent: 두 번 실행해도 안전하다.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. members / members_public 직접 조회 권한 회수 (뷰 삭제 금지)
-- ------------------------------------------------------------------------------
drop policy if exists "Allow read members" on members;
revoke select on table members from public, anon, authenticated;
revoke all on table members_public from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 2. fn_get_initial_snapshot()
-- 복사 원본: supabase/migrations/20261213010000_member_auth_enforce.sql:946-1156
-- 변경: :971 한 줄만 'phone', '' (v_masked는 boundDeviceId가 계속 사용)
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
  v_masked boolean := fn_member_auth_enforced();
begin
  -- 1. Members (explicit '+09:00' offset for KST wall-clock timestamp)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'name', m.name,
      'part', m.part,
      'phoneLast4', m.phone_last4,
      'phone', '',
      'role', m.role,
      'status', m.status,
      'joinedAt', m.joined_at,
      'memberStatus', m.member_status,
      'note', m.note,
      'boundDeviceId', case when v_masked then '' else m.bound_device_id end,
      'boundDeviceAt', m.bound_device_at,
      'mergedIntoId', m.merged_into_id,
      'gender', m.gender,
      'hasPin', (coalesce(mc.pin_hash, '') <> ''),
      'pinMustReset', coalesce(mc.pin_must_reset, false),
      'privacyAgreedAt', m.privacy_agreed_at,
      'createdAt', to_char(m.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
    ) order by m.name
  ), '[]'::jsonb) into v_members
    from members m
    left join member_credentials mc on mc.member_id = m.id;

  -- 2. Schedules (targetLat/targetLon alongside latitude/longitude)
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

-- ------------------------------------------------------------------------------
-- 3. fn_update_member__body(p_payload jsonb)
-- 복사 원본: supabase/migrations/20261128010000_fix_rpc_sync_phase3.sql:290-402
-- 변경: :319-320 두 줄만 nullif(trim(...), '')로 빈 전화번호 덮어쓰기 방지
-- ------------------------------------------------------------------------------
create or replace function fn_update_member__body(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_member_id text := p_payload->>'id';
  v_current_status text;
  v_new_status text;
  v_histories jsonb;
  v_history jsonb;
  v_hist_id text;
  v_hist_start text;
  v_hist_end text;
  v_hist_status text;
  v_hist_part text;
  v_hist_reason text;
  v_prev_day text;
  v_today text := to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD');
begin
  select member_status into v_current_status from members where id = v_member_id;
  if not found then
    return jsonb_build_object('success', false, 'message', '단원 정보를 찾을 수 없습니다.');
  end if;

  -- 1. Master row
  update members
     set name = coalesce(p_payload->>'name', name),
         part = coalesce(p_payload->>'part', part),
         phone_last4 = coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), phone_last4),
         phone = coalesce(nullif(trim(p_payload->>'phone'), ''), phone),
         role = coalesce(p_payload->>'role', role),
         status = coalesce(p_payload->>'status', status),
         joined_at = coalesce(p_payload->>'joinedAt', joined_at),
         member_status = coalesce(p_payload->>'memberStatus', member_status),
         note = coalesce(p_payload->>'note', note),
         updated_at = now()
   where id = v_member_id;

  v_new_status := coalesce(p_payload->>'memberStatus', v_current_status);

  -- 2. Resolve history items array (supports new historyItems[] and legacy single historyItem)
  if jsonb_typeof(p_payload->'historyItems') = 'array'
     and jsonb_array_length(p_payload->'historyItems') > 0 then
    v_histories := p_payload->'historyItems';
  elsif jsonb_typeof(p_payload->'historyItem') = 'object' then
    v_histories := jsonb_build_array(p_payload->'historyItem');
  elsif v_new_status is distinct from v_current_status then
    v_histories := jsonb_build_array(
      jsonb_build_object(
        'id', 'hist_' || replace(gen_random_uuid()::text, '-', ''),
        'status', v_new_status,
        'part', coalesce(p_payload->>'part', ''),
        'startDate', v_today,
        'endDate', '2999-12-31',
        'reason', '상태를 [' || v_new_status || ']으로 변경'
      )
    );
  end if;

  if v_histories is not null then
    for v_history in
      select elem
        from jsonb_array_elements(v_histories) with ordinality as t(elem, ord)
       where jsonb_typeof(elem) = 'object'
       order by coalesce(nullif(elem->>'startDate', ''), v_today) asc, ord asc
    loop
      v_hist_id := coalesce(nullif(v_history->>'id', ''),
                            'hist_' || replace(gen_random_uuid()::text, '-', ''));
      v_hist_start := coalesce(nullif(v_history->>'startDate', ''), v_today);
      v_hist_end := coalesce(nullif(v_history->>'endDate', ''), '2999-12-31');
      v_hist_status := coalesce(nullif(v_history->>'status', ''), v_new_status, '');
      v_hist_part := coalesce(nullif(v_history->>'part', ''), p_payload->>'part', '');
      v_hist_reason := coalesce(v_history->>'reason', '');
      v_prev_day := to_char((v_hist_start::date - 1), 'YYYY-MM-DD');

      -- 3. Close overlapping open periods strictly before storing this period
      update member_status_history
         set end_date = case when start_date < v_hist_start then v_prev_day else v_hist_start end
       where member_id = v_member_id
         and id <> v_hist_id
         and end_date >= v_hist_start;

      -- 4. Upsert period row
      insert into member_status_history (
        id, member_id, name, status, part, start_date, end_date, reason, created_at
      ) values (
        v_hist_id,
        v_member_id,
        coalesce(p_payload->>'name', ''),
        v_hist_status,
        v_hist_part,
        v_hist_start,
        v_hist_end,
        v_hist_reason,
        fn_get_kst_now_string()
      )
      on conflict (id) do update
         set name = excluded.name,
             status = excluded.status,
             part = excluded.part,
             start_date = excluded.start_date,
             end_date = excluded.end_date,
             reason = excluded.reason,
             received_at = now();
    end loop;
  end if;

  return jsonb_build_object('success', true, 'message', '단원 정보가 수정되었습니다.');
end;
$$;

revoke all on function fn_update_member__body(jsonb) from public, anon, authenticated;

notify pgrst, 'reload schema';
