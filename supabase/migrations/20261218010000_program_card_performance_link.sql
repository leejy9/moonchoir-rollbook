-- ==============================================================================
-- Migration: 20261218010000_program_card_performance_link.sql
-- Description: C-1 Link program_cards.performance_id -> performances(id) ON DELETE SET NULL
-- Target: Moonchoir Rollbook (Supabase PostgreSQL)
-- Safe to re-run: add column if not exists, create index if not exists, create or replace function
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Column & Index: program_cards.performance_id
-- ------------------------------------------------------------------------------
alter table program_cards
  add column if not exists performance_id text references performances(id) on delete set null;

create index if not exists idx_program_cards_performance_id
  on program_cards(performance_id);

-- ------------------------------------------------------------------------------
-- 2. fn_save_program_card__impl(p_payload jsonb)
-- 복사 원본: supabase/migrations/20261119000001_rpc_functions.sql:838-875
-- 래핑 원본: supabase/migrations/20261121000000_security_hardening.sql:281-342 (바깥 래퍼 무수정)
-- 변경:
--   1) set search_path = public, extensions 추가
--   2) performanceId / performance_id 선택적 수신 및 performances(id) 존재 검증 (archived_at 무관)
--   3) on conflict (id) do update set에 performance_id 조건부 갱신(키 생략 시 기존 값 보존)
--   4) targetParts / targetMemberIds jsonb_typeof 방어 (20261124020000_fix_update_schedule_arrays.sql:34-49 패턴)
--   5) 직후 revoke all from public, anon, authenticated
-- ------------------------------------------------------------------------------
create or replace function fn_save_program_card__impl(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_has_perf_key boolean := (p_payload ? 'performanceId') or (p_payload ? 'performance_id');
  v_perf_id text := nullif(trim(coalesce(p_payload->>'performanceId', p_payload->>'performance_id', '')), '');
  v_target_parts text[];
  v_target_member_ids text[];
begin
  if v_perf_id is not null and not exists (select 1 from performances where id = v_perf_id) then
    return jsonb_build_object('success', false, 'message', '연결할 공연을 찾을 수 없습니다.');
  end if;

  v_target_parts := case
    when jsonb_typeof(p_payload->'targetParts') = 'array' then
      array(select jsonb_array_elements_text(p_payload->'targetParts'))
    when jsonb_typeof(p_payload->'targetParts') = 'string' and (p_payload->>'targetParts') != '' then
      string_to_array(p_payload->>'targetParts', ',')
    else '{}'::text[]
  end;

  v_target_member_ids := case
    when jsonb_typeof(p_payload->'targetMemberIds') = 'array' then
      array(select jsonb_array_elements_text(p_payload->'targetMemberIds'))
    when jsonb_typeof(p_payload->'targetMemberIds') = 'string' and (p_payload->>'targetMemberIds') != '' then
      string_to_array(p_payload->>'targetMemberIds', ',')
    else '{}'::text[]
  end;

  insert into program_cards (
    id, title, description, category, default_location_id,
    default_start_time, default_end_time, is_archived, created_at,
    target_audience_type, target_parts, target_member_ids, performance_id
  ) values (
    p_payload->>'id',
    p_payload->>'title',
    coalesce(p_payload->>'description', ''),
    coalesce(p_payload->>'category', ''),
    p_payload->>'defaultLocationId',
    p_payload->>'defaultStartTime',
    p_payload->>'defaultEndTime',
    coalesce((p_payload->>'isArchived')::boolean, false),
    coalesce(p_payload->>'createdAt', fn_get_kst_now_string()),
    coalesce(p_payload->>'targetAudienceType', 'ALL'),
    v_target_parts,
    v_target_member_ids,
    v_perf_id
  )
  on conflict (id) do update set
    title = excluded.title,
    description = excluded.description,
    category = excluded.category,
    default_location_id = excluded.default_location_id,
    default_start_time = excluded.default_start_time,
    default_end_time = excluded.default_end_time,
    is_archived = excluded.is_archived,
    target_audience_type = excluded.target_audience_type,
    target_parts = excluded.target_parts,
    target_member_ids = excluded.target_member_ids,
    performance_id = case when v_has_perf_key then excluded.performance_id else program_cards.performance_id end;

  return jsonb_build_object('success', true, 'message', '일정 카드가 저장되었습니다.');
end;
$$;

revoke all on function fn_save_program_card__impl(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. fn_get_initial_snapshot()
-- 복사 원본: supabase/migrations/20261215000000_members_phone_lockdown.sql:27-237
-- 변경: :177 끝에 쉼표 추가 후 다음 줄에 'performanceId', c.performance_id 1줄 추가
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
      'targetMemberIds', coalesce(to_jsonb(c.target_member_ids), '[]'::jsonb),
      'performanceId', c.performance_id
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
