-- ==============================================================================
-- Plan 26 Phase 3 (T6): 단원 쓰기 RPC 토큰 검사 + 전화번호·기기ID 최소 공개 (스위치 제어)
--
-- 스위치: app_config.memberAuthEnforced (기본 'false').
--   false : 기존 동작 그대로(토큰 없는 투표·댓글·출석 허용). 무중단 전환.
--   true  : 단원 쓰기 RPC는 유효한 memberToken(본인/병합 별칭) 또는 adminToken 필요.
--
-- 복사 원본(가장 최신 정의):
--   fn_submit_rsvp         20261128000000_fix_rpc_contracts_phase1.sql:187-242
--   fn_cancel_rsvp         20261119000001_rpc_functions.sql:447-458
--   fn_add_comment         20261128010000_fix_rpc_sync_phase3.sql:116-142
--   fn_edit_comment        20261128010000_fix_rpc_sync_phase3.sql:147-190
--   fn_delete_comment      20261128010000_fix_rpc_sync_phase3.sql:195-220
--   fn_add_reaction        20261127000000_v3_reactions_seen.sql:74-165
--   fn_mark_seen           20261127000000_v3_reactions_seen.sql:183-235
--   fn_get_seen_state      20261127000000_v3_reactions_seen.sql:239-275
--   fn_record_attendance   20261121010000_fix_onsite_pin_payload_key.sql:14-72
--   fn_bind_existing_member            20261128010000_fix_rpc_sync_phase3.sql:16-104
--   fn_register_and_bind_member (wrapper) 20261128000000_fix_rpc_contracts_phase1.sql:107-144
--   fn_save_config__impl   20261122020000_fix_save_config_secret_routing.sql:22-46
--   fn_get_initial_snapshot 20261213000000_member_auth_p1.sql:1317-1523
-- 운영 DB 적용은 리뷰어가 한다. 이 파일은 멱등이다.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 스위치와 공용 헬퍼
-- ------------------------------------------------------------------------------
insert into app_config (key, value, description)
values ('memberAuthEnforced', 'false', 'Plan 26: true면 단원 쓰기 RPC가 memberToken을 요구하고 전화번호·기기ID를 숨긴다')
on conflict (key) do nothing;

create or replace function fn_member_auth_enforced()
returns boolean
language sql stable
set search_path = public as $$
  select coalesce(
    (select lower(trim(value)) = 'true' from app_config where key = 'memberAuthEnforced'),
    false
  );
$$;

-- 스위치 off면 null(통과). on이면 운영진 토큰 또는 본인(병합 별칭 포함) 단원 토큰이어야 null.
-- 그 외에는 거절 jsonb를 돌려준다. 호출한 RPC는 null이 아니면 그대로 반환한다.
create or replace function fn_assert_member_actor(p_payload jsonb, p_member_id text)
returns jsonb
language plpgsql
set search_path = public, extensions as $$
declare
  v_token_member text;
begin
  if not fn_member_auth_enforced() then
    return null;
  end if;

  if fn_check_admin_token(p_payload->>'adminToken', 'admin') then
    return null;
  end if;

  v_token_member := fn_check_member_token(p_payload->>'memberToken');
  if v_token_member is not null
     and p_member_id is not null
     and (v_token_member = p_member_id
          or p_member_id = any(fn_resolve_member_alias_ids(v_token_member))) then
    return null;
  end if;

  return jsonb_build_object(
    'success', false,
    'code', 'MEMBER_AUTH_REQUIRED',
    'message', '다시 로그인해 주세요.'
  );
end;
$$;

revoke all on function fn_member_auth_enforced() from public, anon, authenticated;
revoke all on function fn_assert_member_actor(jsonb, text) from public, anon, authenticated;

-- 스위치는 운영진 설정 저장(SAVE_CONFIG)으로 바꿀 수 없다. 리뷰어가 SQL로만 전환한다.
create or replace function fn_save_config__impl(p_payload jsonb)
returns jsonb
security definer
set search_path = public
language plpgsql as $$
declare
  v_key text;
  v_val text;
begin
  for v_key, v_val in select * from jsonb_each_text(p_payload) loop
    if v_key in ('adminPin', 'activeOnSitePin', 'masterQrToken', 'superAdminPin') then
      insert into app_secrets (key, value, updated_at)
      values (v_key, v_val, now())
      on conflict (key) do update set value = excluded.value, updated_at = now();
    elsif v_key in ('adminToken', 'memberAuthEnforced') then
      continue;
    else
      insert into app_config (key, value, updated_at)
      values (v_key, v_val, now())
      on conflict (key) do update set value = excluded.value, updated_at = now();
    end if;
  end loop;
  return jsonb_build_object('success', true, 'message', '설정이 저장되었습니다.');
end;
$$;
revoke all on function fn_save_config__impl(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 2. 투표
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
  v_deny jsonb;
begin
  -- The cutoff exemption applies only to explicit, verified operator requests.
  if v_wants_admin then
    if not fn_check_admin_token(p_payload->>'adminToken', 'admin') then
      return fn_admin_auth_required();
    end if;
    v_is_admin := true;
  end if;

  if not v_is_admin then
    v_deny := fn_assert_member_actor(p_payload, v_member_id);
    if v_deny is not null then
      return v_deny;
    end if;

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

create or replace function fn_cancel_rsvp(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_deny jsonb;
begin
  v_deny := fn_assert_member_actor(p_payload, p_payload->>'memberId');
  if v_deny is not null then
    return v_deny;
  end if;

  delete from rsvp_votes
   where schedule_id = p_payload->>'scheduleId'
     and member_id = p_payload->>'memberId';

  return jsonb_build_object('success', true, 'message', '투표가 취소되었습니다.');
end;
$$;

revoke all on function fn_cancel_rsvp(jsonb) from public;
grant execute on function fn_cancel_rsvp(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. 댓글
-- ------------------------------------------------------------------------------
create or replace function fn_add_comment(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_deny jsonb;
begin
  v_deny := fn_assert_member_actor(p_payload, p_payload->>'memberId');
  if v_deny is not null then
    return v_deny;
  end if;

  insert into schedule_comment_events (
    id, schedule_id, member_id, member_name, part,
    action, target_id, text, timestamp, device_id, mention_member_ids
  ) values (
    p_payload->>'id',
    p_payload->>'scheduleId',
    p_payload->>'memberId',
    p_payload->>'memberName',
    p_payload->>'part',
    'CREATE',
    coalesce(p_payload->>'targetId', ''),
    p_payload->>'text',
    coalesce(p_payload->>'timestamp', fn_get_kst_now_string()),
    coalesce(p_payload->>'deviceId', ''),
    fn_clean_mention_ids(p_payload->'mentionMemberIds')
  )
  on conflict (id) do nothing;

  return jsonb_build_object('success', true, 'message', '댓글이 등록되었습니다.');
end;
$$;

revoke all on function fn_add_comment(jsonb) from public;
grant execute on function fn_add_comment(jsonb) to anon, authenticated;

create or replace function fn_edit_comment(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_mentions text[];
  v_author_canon text;
  v_target_author_id text;
  v_deny jsonb;
begin
  v_deny := fn_assert_member_actor(p_payload, p_payload->>'memberId');
  if v_deny is not null then
    return v_deny;
  end if;

  if fn_member_auth_enforced() then
    select e.member_id
      into v_target_author_id
      from schedule_comment_events e
     where e.id = p_payload->>'targetId'
       and e.action = 'CREATE'
     limit 1;
    if v_target_author_id is null then
      return jsonb_build_object('success', false, 'code', 'COMMENT_NOT_FOUND', 'message', '대상 댓글을 찾을 수 없습니다.');
    end if;
    v_deny := fn_assert_member_actor(p_payload, v_target_author_id);
    if v_deny is not null then
      return v_deny;
    end if;
  end if;

  if p_payload ? 'mentionMemberIds' then
    v_mentions := fn_clean_mention_ids(p_payload->'mentionMemberIds');
  else
    v_author_canon := fn_canonical_member_id(p_payload->>'memberId');
    select coalesce(e.mention_member_ids, '{}'::text[])
      into v_mentions
      from schedule_comment_events e
     where (e.id = p_payload->>'targetId' and e.action = 'CREATE' and fn_canonical_member_id(e.member_id) = v_author_canon)
        or (e.target_id = p_payload->>'targetId' and e.action = 'EDIT' and fn_canonical_member_id(e.member_id) = v_author_canon)
     order by e.seq desc
     limit 1;
    v_mentions := coalesce(v_mentions, '{}'::text[]);
  end if;

  insert into schedule_comment_events (
    id, schedule_id, member_id, member_name, part,
    action, target_id, text, timestamp, device_id, mention_member_ids
  ) values (
    p_payload->>'id',
    p_payload->>'scheduleId',
    p_payload->>'memberId',
    p_payload->>'memberName',
    p_payload->>'part',
    'EDIT',
    p_payload->>'targetId',
    p_payload->>'text',
    coalesce(p_payload->>'timestamp', fn_get_kst_now_string()),
    coalesce(p_payload->>'deviceId', ''),
    v_mentions
  )
  on conflict (id) do nothing;

  return jsonb_build_object('success', true, 'message', '댓글이 수정되었습니다.');
end;
$$;

revoke all on function fn_edit_comment(jsonb) from public;
grant execute on function fn_edit_comment(jsonb) to anon, authenticated;

create or replace function fn_delete_comment(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_target_author_id text;
  v_deny jsonb;
begin
  v_deny := fn_assert_member_actor(p_payload, p_payload->>'memberId');
  if v_deny is not null then
    return v_deny;
  end if;

  if fn_member_auth_enforced() then
    select e.member_id
      into v_target_author_id
      from schedule_comment_events e
     where e.id = p_payload->>'targetId'
       and e.action = 'CREATE'
     limit 1;
    if v_target_author_id is null then
      return jsonb_build_object('success', false, 'code', 'COMMENT_NOT_FOUND', 'message', '대상 댓글을 찾을 수 없습니다.');
    end if;
    v_deny := fn_assert_member_actor(p_payload, v_target_author_id);
    if v_deny is not null then
      return v_deny;
    end if;
  end if;

  insert into schedule_comment_events (
    id, schedule_id, member_id, member_name, part,
    action, target_id, text, timestamp, device_id
  ) values (
    p_payload->>'id',
    p_payload->>'scheduleId',
    p_payload->>'memberId',
    p_payload->>'memberName',
    p_payload->>'part',
    'DELETE',
    p_payload->>'targetId',
    '',
    coalesce(p_payload->>'timestamp', fn_get_kst_now_string()),
    coalesce(p_payload->>'deviceId', '')
  )
  on conflict (id) do nothing;

  return jsonb_build_object('success', true, 'message', '댓글이 삭제되었습니다.');
end;
$$;

revoke all on function fn_delete_comment(jsonb) from public;
grant execute on function fn_delete_comment(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 4. 반응 / 읽음 상태
-- ------------------------------------------------------------------------------
create or replace function fn_add_reaction(p_payload jsonb)
returns jsonb
security definer
set search_path = public
language plpgsql as $$
declare
  v_id text := p_payload->>'id';
  v_comment_id text := p_payload->>'commentId';
  v_member_id text := p_payload->>'memberId';
  v_emoji text := p_payload->>'emoji';
  v_action text := p_payload->>'action';
  v_device_id text := coalesce(p_payload->>'deviceId', '');
  v_schedule_id text;
  v_author_id text;
  v_author_canon text;
  v_canonical_id text;
  v_ids text[];
  v_recent_count integer;
  v_deny jsonb;
begin
  -- 0. Caller identity (no-op while memberAuthEnforced is off)
  v_deny := fn_assert_member_actor(p_payload, v_member_id);
  if v_deny is not null then
    return v_deny;
  end if;

  -- 1. Idempotency check first (even if comment was deleted later)
  if v_id is not null and exists (select 1 from comment_reaction_events where id = v_id) then
    return jsonb_build_object('success', true);
  end if;

  -- 2. Length & required field checks
  if v_id is null or char_length(v_id) < 1 or char_length(v_id) > 64 or char_length(v_device_id) > 128 then
    return jsonb_build_object('success', false, 'code', 'INVALID_REACTION', 'message', '잘못된 반응 요청입니다.');
  end if;

  if v_emoji is null or v_action is null then
    return jsonb_build_object('success', false, 'code', 'INVALID_REACTION', 'message', '잘못된 반응 요청입니다.');
  end if;

  -- 3. Member check
  if v_member_id is null or not exists (
    select 1 from members where id = v_member_id and status <> 'DELETED'
  ) then
    return jsonb_build_object('success', false, 'code', 'MEMBER_NOT_FOUND', 'message', '단원을 찾을 수 없습니다.');
  end if;

  -- 4. Comment existence & not deleted by author (canonical comparison)
  select c.schedule_id, c.member_id
    into v_schedule_id, v_author_id
    from schedule_comment_events c
   where c.id = v_comment_id
     and c.action = 'CREATE'
   limit 1;

  if v_schedule_id is null then
    return jsonb_build_object('success', false, 'code', 'COMMENT_NOT_FOUND', 'message', '댓글을 찾을 수 없습니다.');
  end if;

  v_author_canon := fn_canonical_member_id(v_author_id);
  if exists (
    select 1 from schedule_comment_events d
     where d.action = 'DELETE'
       and d.target_id = v_comment_id
       and fn_canonical_member_id(d.member_id) = v_author_canon
  ) then
    return jsonb_build_object('success', false, 'code', 'COMMENT_NOT_FOUND', 'message', '댓글을 찾을 수 없습니다.');
  end if;

  -- 5. Rate limit: max 30 reactions in 1 minute per canonical member
  v_canonical_id := fn_canonical_member_id(v_member_id);
  with recursive tree as (
    select v_canonical_id as id
    union
    select m.id from members m join tree t on m.merged_into_id = t.id
  )
  select coalesce(array_agg(id), array[v_member_id]) into v_ids from tree;

  select count(*)
    into v_recent_count
    from comment_reaction_events
   where member_id = any(v_ids)
     and received_at > now() - interval '1 minute';

  if v_recent_count >= 30 then
    return jsonb_build_object('success', false, 'code', 'RATE_LIMITED', 'message', '잠시 후 다시 시도해 주세요.');
  end if;

  insert into comment_reaction_events (
    id, comment_id, schedule_id, member_id, emoji, action, device_id
  ) values (
    v_id, v_comment_id, v_schedule_id, v_member_id, v_emoji, v_action, v_device_id
  ) on conflict (id) do nothing;

  return jsonb_build_object('success', true);
exception when check_violation then
  return jsonb_build_object('success', false, 'code', 'INVALID_REACTION', 'message', '잘못된 반응 요청입니다.');
end;
$$;

revoke all on function fn_add_reaction(jsonb) from public;
grant execute on function fn_add_reaction(jsonb) to anon, authenticated;

create or replace function fn_mark_seen(p_payload jsonb)
returns jsonb
security definer
set search_path = public
language plpgsql as $$
declare
  v_member_id text := p_payload->>'memberId';
  v_items jsonb := p_payload->'items';
  v_item jsonb;
  v_kind text;
  v_scope text;
  v_up_to text;
  v_at timestamptz;
  v_now timestamptz := now();
  v_deny jsonb;
begin
  v_deny := fn_assert_member_actor(p_payload, v_member_id);
  if v_deny is not null then
    return v_deny;
  end if;

  if v_member_id is null or not exists (
    select 1 from members where id = v_member_id and status <> 'DELETED'
  ) then
    return jsonb_build_object('success', false, 'code', 'MEMBER_NOT_FOUND', 'message', '단원을 찾을 수 없습니다.');
  end if;

  if v_items is null or jsonb_typeof(v_items) <> 'array' then
    return jsonb_build_object('success', false, 'code', 'INVALID_SEEN_STATE', 'message', '잘못된 읽음 기록 요청입니다.');
  end if;

  if jsonb_array_length(v_items) > 50 then
    return jsonb_build_object('success', false, 'code', 'TOO_MANY_ITEMS', 'message', '한 번에 저장할 수 있는 항목이 너무 많습니다.');
  end if;

  for v_item in select value from jsonb_array_elements(v_items) loop
    v_kind := v_item->>'kind';
    v_scope := coalesce(v_item->>'scope', '');
    v_up_to := v_item->>'upTo';
    v_at := least(fn_safe_timestamptz(v_up_to, v_now), v_now);

    if v_kind = 'baseline' then
      insert into member_seen_state (member_id, kind, scope, seen_at)
      values (v_member_id, 'baseline', v_scope, v_now)
      on conflict (member_id, kind, scope) do nothing;
    else
      insert into member_seen_state (member_id, kind, scope, seen_at)
      values (v_member_id, v_kind, v_scope, v_at)
      on conflict (member_id, kind, scope) do update
        set seen_at = greatest(member_seen_state.seen_at, excluded.seen_at),
            updated_at = now();
    end if;
  end loop;

  return jsonb_build_object('success', true);
exception when check_violation then
  return jsonb_build_object('success', false, 'code', 'INVALID_SEEN_STATE', 'message', '잘못된 읽음 기록 항목입니다.');
end;
$$;

revoke all on function fn_mark_seen(jsonb) from public;
grant execute on function fn_mark_seen(jsonb) to anon, authenticated;

-- 이 RPC는 memberId 하나가 아니라 memberIds 배열을 받는다(대표 + 병합 별칭, 최대 20).
-- 배열의 모든 id가 토큰 단원 본인(또는 별칭)이어야 통과한다.
create or replace function fn_get_seen_state(p_payload jsonb)
returns jsonb
security definer
set search_path = public
language plpgsql as $$
declare
  v_raw_ids jsonb := p_payload->'memberIds';
  v_member_ids text[];
  v_rows jsonb;
  v_id text;
  v_deny jsonb;
begin
  if v_raw_ids is null or jsonb_typeof(v_raw_ids) <> 'array' then
    return jsonb_build_object('success', true, 'rows', '[]'::jsonb);
  end if;

  if jsonb_array_length(v_raw_ids) > 20 then
    return jsonb_build_object('success', false, 'code', 'TOO_MANY_ITEMS', 'message', '조회할 단원 ID가 너무 많습니다.');
  end if;

  select coalesce(array_agg(val), '{}'::text[])
    into v_member_ids
    from jsonb_array_elements_text(v_raw_ids) as val;

  foreach v_id in array v_member_ids loop
    v_deny := fn_assert_member_actor(p_payload, v_id);
    if v_deny is not null then
      return v_deny;
    end if;
  end loop;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'memberId', s.member_id,
      'kind', s.kind,
      'scope', s.scope,
      'seenAt', to_char(s.seen_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
  ), '[]'::jsonb)
    into v_rows
    from member_seen_state s
   where s.member_id = any(v_member_ids);

  return jsonb_build_object('success', true, 'rows', v_rows);
end;
$$;

revoke all on function fn_get_seen_state(jsonb) from public;
grant execute on function fn_get_seen_state(jsonb) to anon, authenticated;

-- 복사 원본: supabase/migrations/20261124000000_v3_activity.sql:178-250
create or replace function fn_log_listen_session(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_chunk_id text := p_payload->>'chunkId';
  v_member_id text := p_payload->>'memberId';
  v_piece_id text := p_payload->>'pieceId';
  v_track_id text := p_payload->>'trackId';
  v_started_at timestamptz;
  v_listened_seconds integer;
  v_clamped_seconds integer;
  v_current_daily_sum integer;
  v_allowed_seconds integer;
  v_deny jsonb;
begin
  v_deny := fn_assert_member_actor(p_payload, v_member_id);
  if v_deny is not null then
    return v_deny;
  end if;

  if v_chunk_id is null or trim(v_chunk_id) = '' then
    return jsonb_build_object('ok', false, 'message', 'chunkId가 필요합니다.');
  end if;

  if v_member_id is null or not exists (select 1 from members where id = v_member_id) then
    return jsonb_build_object('ok', false, 'message', '존재하지 않는 회원입니다.');
  end if;

  if v_piece_id is null or not exists (select 1 from practice_pieces where id = v_piece_id) then
    return jsonb_build_object('ok', false, 'message', '존재하지 않는 곡입니다.');
  end if;

  if v_track_id is null or not exists (select 1 from practice_tracks where id = v_track_id and piece_id = v_piece_id) then
    return jsonb_build_object('ok', false, 'message', '곡에 속하지 않는 트랙입니다.');
  end if;

  -- Idempotency: if chunk_id already exists, return ok: true without modifying
  if exists (select 1 from practice_listen_sessions where chunk_id = v_chunk_id) then
    return jsonb_build_object('ok', true);
  end if;

  v_listened_seconds := coalesce((p_payload->>'listenedSeconds')::integer, 0);
  v_clamped_seconds := greatest(1, least(120, v_listened_seconds));
  v_started_at := fn_safe_timestamptz(p_payload->>'startedAt', now());

  -- Check daily listening limit in Asia/Seoul (21,600 seconds = 6 hours max per day)
  select coalesce(sum(listened_seconds), 0) into v_current_daily_sum
  from practice_listen_sessions
  where member_id = v_member_id
    and (received_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date;

  if v_current_daily_sum >= 21600 then
    -- Daily ceiling reached; ignore session silently and report success
    return jsonb_build_object('ok', true);
  end if;

  v_allowed_seconds := 21600 - v_current_daily_sum;
  v_clamped_seconds := least(v_clamped_seconds, v_allowed_seconds);

  if v_clamped_seconds < 1 then
    return jsonb_build_object('ok', true);
  end if;

  insert into practice_listen_sessions (
    chunk_id, member_id, piece_id, track_id, started_at, listened_seconds, received_at
  ) values (
    v_chunk_id, v_member_id, v_piece_id, v_track_id, v_started_at, v_clamped_seconds, now()
  )
  on conflict (chunk_id) do nothing;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function fn_log_listen_session(jsonb) from public;
grant execute on function fn_log_listen_session(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 5. 출석 기록 (운영진 수동 출석 MANUAL_BY_ADMIN은 기존 관리자 토큰 검사 그대로)
-- ------------------------------------------------------------------------------
create or replace function fn_record_attendance(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_log_id text := p_payload->>'id';
  v_auth_method text := p_payload->>'authMethod';
  -- The client sends the on-site PIN as `checkInPin`; accept `inputPin` too for compatibility.
  v_input_pin text := coalesce(nullif(p_payload->>'checkInPin', ''), p_payload->>'inputPin');
  v_active_pin text;
  v_deny jsonb;
begin
  if v_log_id is null or v_log_id = '' then
    return jsonb_build_object('success', false, 'message', '출석 로그 ID가 누락되었습니다.');
  end if;

  -- Admin-entered attendance requires an admin session.
  if v_auth_method = 'MANUAL_BY_ADMIN'
     and not fn_check_admin_token(p_payload->>'adminToken', 'admin') then
    return fn_admin_auth_required();
  end if;

  -- Member-entered attendance (QR / on-site PIN) must come from that member once enforced.
  if v_auth_method is distinct from 'MANUAL_BY_ADMIN' then
    v_deny := fn_assert_member_actor(p_payload, p_payload->>'memberId');
    if v_deny is not null then
      return v_deny;
    end if;
  end if;

  -- Idempotency: same ID already stored -> success without a duplicate append.
  if exists (select 1 from attendance_logs where id = v_log_id) then
    return jsonb_build_object('success', true, 'message', '이미 출석이 기록되었습니다.');
  end if;

  if v_auth_method = 'MANUAL_PIN' then
    if fn_auth_is_locked('activeOnSitePin', 60) then
      return jsonb_build_object('success', false, 'message', '시도 횟수가 너무 많습니다. QR로 출석하거나 15분 후 다시 시도해 주세요.');
    end if;
    select value into v_active_pin from app_secrets where key = 'activeOnSitePin';
    if v_active_pin is null or trim(coalesce(v_input_pin, '')) = ''
       or trim(v_input_pin) <> trim(v_active_pin) then
      perform fn_auth_record_failure('activeOnSitePin');
      return jsonb_build_object('success', false, 'message', '현장 출석 PIN 번호가 일치하지 않습니다.');
    end if;
  end if;

  insert into attendance_logs (
    id, timestamp, schedule_id, member_id, member_name, part,
    auth_method, is_verified_location, admin_note, distance_meters, device_id
  ) values (
    v_log_id,
    coalesce(p_payload->>'timestamp', fn_get_kst_now_string()),
    p_payload->>'scheduleId',
    p_payload->>'memberId',
    p_payload->>'memberName',
    p_payload->>'part',
    v_auth_method,
    coalesce((p_payload->>'isVerifiedLocation')::boolean, false),
    coalesce(p_payload->>'adminNote', ''),
    (p_payload->>'distanceMeters')::numeric,
    coalesce(p_payload->>'deviceId', '')
  );

  return jsonb_build_object('success', true, 'message', '출석이 성공적으로 저장되었습니다.');
end;
$$;

revoke all on function fn_record_attendance(jsonb) from public;
grant execute on function fn_record_attendance(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 6. 기기 연동 / 자가 가입: 스위치 on이면 거절 (PIN 로그인·초대 코드 가입 사용)
-- ------------------------------------------------------------------------------
create or replace function fn_bind_existing_member(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_member_id text := p_payload->>'memberId';
  v_input_phone_raw text := trim(coalesce(p_payload->>'phone', ''));
  v_input_phone text := regexp_replace(v_input_phone_raw, '[^0-9]', '', 'g');
  v_input_last4 text := coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), right(v_input_phone, 4));
  v_row members%rowtype;
  v_stored_phone text;
  v_stored_last4 text;
  v_conflict_id text;
  v_effective_device_id text;
  v_effective_bound_at text;
  v_next_phone text;
  v_next_last4 text;
begin
  if fn_member_auth_enforced() then
    return jsonb_build_object(
      'success', false,
      'code', 'MEMBER_AUTH_ENFORCED',
      'message', 'PIN 로그인 또는 초대 코드 가입을 이용해 주세요.'
    );
  end if;

  select * into v_row from members where id = v_member_id;
  if not found then
    return jsonb_build_object('success', false, 'message', '단원 정보를 찾을 수 없습니다.');
  end if;

  v_stored_phone := regexp_replace(coalesce(v_row.phone, ''), '[^0-9]', '', 'g');
  v_stored_last4 := coalesce(trim(v_row.phone_last4), '');

  -- Verify full phone or fallback to last 4 digits (treat '', '0000', '----' as unset)
  if v_stored_phone <> '' then
    if v_stored_phone <> v_input_phone then
      return jsonb_build_object('success', false, 'message', '전화번호가 등록된 정보와 일치하지 않습니다.');
    end if;
  else
    if v_stored_last4 not in ('', '0000', '----')
       and v_stored_last4 <> right(v_input_phone, 4) then
      return jsonb_build_object('success', false, 'message', '전화번호 뒷자리가 일치하지 않습니다.');
    end if;
  end if;

  v_next_phone := v_row.phone;
  if v_stored_phone = '' and v_input_phone_raw <> '' then
    select id into v_conflict_id
      from members
     where id <> v_member_id
       and trim(name) = trim(v_row.name)
       and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_input_phone
       and status in ('ACTIVE', 'INACTIVE')
     limit 1;

    if v_conflict_id is not null then
      return jsonb_build_object(
        'success', false,
        'existingMemberId', v_conflict_id,
        'message', '동일한 이름과 연락처로 등록된 다른 단원이 있습니다.'
      );
    end if;
    v_next_phone := v_input_phone_raw;
  end if;

  v_next_last4 := v_row.phone_last4;
  if v_stored_last4 in ('', '0000', '----') and v_input_last4 <> '' then
    v_next_last4 := v_input_last4;
  end if;

  -- Preserve first bound device if already set
  v_effective_device_id := case
    when coalesce(trim(v_row.bound_device_id), '') = '' then coalesce(p_payload->>'deviceId', '')
    else v_row.bound_device_id
  end;
  v_effective_bound_at := case
    when coalesce(trim(v_row.bound_device_at), '') = '' then fn_get_kst_now_string()
    else v_row.bound_device_at
  end;

  update members
     set phone = v_next_phone,
         phone_last4 = v_next_last4,
         bound_device_id = v_effective_device_id,
         bound_device_at = v_effective_bound_at,
         updated_at = now()
   where id = v_member_id;

  return jsonb_build_object(
    'success', true,
    'message', '기기 연동이 확인되었습니다.',
    'boundDeviceId', v_effective_device_id
  );
end;
$$;

revoke all on function fn_bind_existing_member(jsonb) from public;
grant execute on function fn_bind_existing_member(jsonb) to anon, authenticated;

create or replace function fn_register_and_bind_member(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_flat jsonb;
  v_device_id text;
begin
  if fn_member_auth_enforced() then
    return jsonb_build_object(
      'success', false,
      'code', 'MEMBER_AUTH_ENFORCED',
      'message', 'PIN 로그인 또는 초대 코드 가입을 이용해 주세요.'
    );
  end if;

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
-- 7. 운영진 전용 단원 목록 (phone, boundDeviceId 포함. pin_hash는 절대 없음)
-- ------------------------------------------------------------------------------
create or replace function fn_admin_get_members_private(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_members jsonb;
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'admin') then
    return fn_admin_auth_required();
  end if;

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
      'gender', m.gender,
      'hasPin', (coalesce(mc.pin_hash, '') <> ''),
      'pinMustReset', coalesce(mc.pin_must_reset, false),
      'privacyAgreedAt', m.privacy_agreed_at,
      'createdAt', to_char(m.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
    ) order by m.name
  ), '[]'::jsonb) into v_members
    from members m
    left join member_credentials mc on mc.member_id = m.id;

  return jsonb_build_object('success', true, 'data', v_members);
end;
$$;

revoke all on function fn_admin_get_members_private(jsonb) from public;
grant execute on function fn_admin_get_members_private(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 8. fn_get_initial_snapshot: 스위치 on이면 members의 phone, boundDeviceId를 빈 문자열로 가림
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
      'phone', case when v_masked then '' else m.phone end,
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

notify pgrst, 'reload schema';
