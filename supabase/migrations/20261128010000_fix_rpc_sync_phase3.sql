-- ==============================================================================
-- Moonchoir Rollbook — Phase 3 RPC Sync & Integrity Fixes (Plan 23)
-- 1. P3-1: fn_bind_existing_member (unset phone_last4, phone backfill, boundDeviceId return)
-- 2. P3-2: fn_add_comment / fn_edit_comment / fn_delete_comment (ON CONFLICT idempotency + search_path)
-- 3. P3-3: fn_register_member__impl (duplicate pre-check, id idempotency, status support)
-- 4. P3-4: fn_update_member__body (historyItems array support for auto-return + legacy historyItem)
-- 5. P3-5: fn_merge_members__impl (carry over phone/phone_last4/bound_device_id+at safely)
-- 6. P3-6: fn_save_location__impl / fn_delete_location__impl (single default, promotion, schedule sync)
-- 7. P3-7: fn_get_initial_snapshot (members.createdAt '+09:00' offset fix)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- P3-1. fn_bind_existing_member
-- 복사 원본: supabase/migrations/20261119000001_rpc_functions.sql:516-553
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

-- ------------------------------------------------------------------------------
-- P3-2. fn_add_comment / fn_edit_comment / fn_delete_comment
-- 복사 원본:
--   fn_add_comment: supabase/migrations/20261127000000_v3_reactions_seen.sql:319-342
--   fn_edit_comment: supabase/migrations/20261127000000_v3_reactions_seen.sql:345-385
--   fn_delete_comment: supabase/migrations/20261119000001_rpc_functions.sql:372-394
-- ------------------------------------------------------------------------------
create or replace function fn_add_comment(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
begin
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
begin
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
begin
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
-- P3-3. fn_register_member__impl
-- 복사 원본: supabase/migrations/20261119000001_rpc_functions.sql:555-581
-- ------------------------------------------------------------------------------
create or replace function fn_register_member__impl(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_name text := trim(coalesce(p_payload->>'name', ''));
  v_phone text := regexp_replace(coalesce(p_payload->>'phone', ''), '[^0-9]', '', 'g');
  v_new_id text := coalesce(nullif(trim(p_payload->>'id'), ''), 'mem_new_' || extract(epoch from now())::bigint);
  v_existing_id text;
begin
  if v_name = '' then
    return jsonb_build_object('success', false, 'message', '이름을 입력해 주세요.');
  end if;

  if exists (select 1 from members where id = v_new_id) then
    return jsonb_build_object('success', true, 'message', '단원이 등록되었습니다.', 'existingMemberId', v_new_id);
  end if;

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

  insert into members (
    id, name, part, phone_last4, phone, role, status, joined_at, member_status, note
  ) values (
    v_new_id,
    v_name,
    coalesce(nullif(trim(p_payload->>'part'), ''), '소프라노'),
    coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), right(v_phone, 4)),
    coalesce(p_payload->>'phone', ''),
    coalesce(nullif(trim(p_payload->>'role'), ''), 'MEMBER'),
    coalesce(nullif(trim(p_payload->>'status'), ''), 'ACTIVE'),
    coalesce(nullif(trim(p_payload->>'joinedAt'), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD')),
    coalesce(nullif(trim(p_payload->>'memberStatus'), ''), '정단원'),
    coalesce(p_payload->>'note', '')
  );

  return jsonb_build_object('success', true, 'message', '단원이 등록되었습니다.', 'existingMemberId', v_new_id);
end;
$$;

revoke all on function fn_register_member__impl(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- P3-4. fn_update_member__body
-- 복사 원본: supabase/migrations/20261124040000_fix_update_member_history.sql:30-131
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
         phone_last4 = coalesce(p_payload->>'phoneLast4', phone_last4),
         phone = coalesce(p_payload->>'phone', phone),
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

-- ------------------------------------------------------------------------------
-- P3-5. fn_merge_members__impl
-- 복사 원본: supabase/migrations/20261124010000_v3_record_guards.sql:18-177
-- ------------------------------------------------------------------------------
create or replace function fn_merge_members__impl(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_rep_id text := coalesce(
    nullif(btrim(p_payload->>'canonicalId'), ''),
    nullif(btrim(p_payload->>'representativeId'), '')
  );
  v_dup_ids text[];
  v_rep members%rowtype;
  v_missing_target_id text;
  v_would_cycle boolean;
  v_inherit_phone text;
  v_inherit_last4 text;
  v_inherit_device_id text;
  v_inherit_device_at text;
  v_next_phone text;
  v_next_last4 text;
  v_next_device_id text;
  v_next_device_at text;
begin
  perform pg_advisory_xact_lock(hashtext('moonchoir.fn_merge_members'));

  if v_rep_id is null then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', '대표 단원 ID가 필요합니다.'
    );
  end if;

  if p_payload ? 'secondaryId' then
    if jsonb_typeof(p_payload->'secondaryId') is distinct from 'string' then
      return jsonb_build_object(
        'success', false,
        'code', 'INVALID_MERGE',
        'message', '병합 대상 단원 ID가 올바르지 않습니다.'
      );
    end if;
    v_dup_ids := array[nullif(btrim(p_payload->>'secondaryId'), '')];
  elsif p_payload ? 'mergedMemberIds' then
    if jsonb_typeof(p_payload->'mergedMemberIds') is distinct from 'array' then
      return jsonb_build_object(
        'success', false,
        'code', 'INVALID_MERGE',
        'message', '병합 대상 단원 목록이 올바르지 않습니다.'
      );
    end if;
    if exists (
      select 1
        from jsonb_array_elements(p_payload->'mergedMemberIds') target(value)
       where jsonb_typeof(target.value) is distinct from 'string'
    ) then
      return jsonb_build_object(
        'success', false,
        'code', 'INVALID_MERGE',
        'message', '병합 대상 단원 목록이 올바르지 않습니다.'
      );
    end if;
    select array_agg(distinct nullif(btrim(target_id.id), '') order by nullif(btrim(target_id.id), ''))
      into v_dup_ids
      from jsonb_array_elements_text(p_payload->'mergedMemberIds') as target_id(id);
  else
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', '병합 대상 단원 ID가 필요합니다.'
    );
  end if;

  if coalesce(cardinality(v_dup_ids), 0) = 0
     or exists (select 1 from unnest(v_dup_ids) target_id(id) where target_id.id is null) then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', '병합 대상 단원 ID가 필요합니다.'
    );
  end if;

  select * into v_rep from members where id = v_rep_id;
  if not found then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', '대표 단원을 찾을 수 없습니다.'
    );
  end if;
  if v_rep.status = 'MERGED' then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', '이미 병합된 단원은 대표로 선택할 수 없습니다.'
    );
  end if;
  if v_rep.status is distinct from 'ACTIVE' then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', '대표 단원은 ACTIVE 상태여야 합니다.'
    );
  end if;
  if v_rep_id = any(v_dup_ids) then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', '대표 단원은 병합 대상에 포함할 수 없습니다.'
    );
  end if;

  select requested.id
    into v_missing_target_id
    from unnest(v_dup_ids) requested(id)
    left join members m on m.id = requested.id
   where m.id is null
   order by requested.id
   limit 1;
  if v_missing_target_id is not null then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', format('병합 대상 단원을 찾을 수 없습니다: %s', v_missing_target_id)
    );
  end if;

  with recursive canonical_path(id, merged_into_id) as (
    select m.id, m.merged_into_id
      from members m
     where m.id = v_rep_id
    union
    select m.id, m.merged_into_id
      from members m
      join canonical_path path on m.id = path.merged_into_id
  )
  select exists (
    select 1 from canonical_path where id = any(v_dup_ids)
  )
    into v_would_cycle;
  if v_would_cycle then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', '병합하면 회원 연결에 순환이 생깁니다.'
    );
  end if;
  if v_rep.merged_into_id is not null then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_MERGE',
      'message', '이미 병합된 단원은 대표로 선택할 수 없습니다.'
    );
  end if;

  -- Mark secondary accounts as MERGED first so they leave idx_members_active_name_phone
  update members
     set status = 'MERGED',
         merged_into_id = v_rep_id,
         updated_at = now()
   where id = any(v_dup_ids)
     and id != v_rep_id;

  -- Carry over missing phone/phone_last4/bound_device_id(+bound_device_at together) onto canonical
  select m.phone
    into v_inherit_phone
    from members m
   where m.id = any(v_dup_ids)
     and coalesce(trim(m.phone), '') <> ''
   order by array_position(v_dup_ids, m.id)
   limit 1;

  select m.phone_last4
    into v_inherit_last4
    from members m
   where m.id = any(v_dup_ids)
     and coalesce(trim(m.phone_last4), '') not in ('', '0000', '----')
   order by array_position(v_dup_ids, m.id)
   limit 1;

  select m.bound_device_id, m.bound_device_at
    into v_inherit_device_id, v_inherit_device_at
    from members m
   where m.id = any(v_dup_ids)
     and coalesce(trim(m.bound_device_id), '') <> ''
   order by array_position(v_dup_ids, m.id)
   limit 1;

  v_next_phone := v_rep.phone;
  if coalesce(trim(v_rep.phone), '') = '' and coalesce(trim(v_inherit_phone), '') <> '' then
    if not exists (
      select 1
        from members other
       where other.id <> v_rep_id
         and trim(other.name) = trim(v_rep.name)
         and regexp_replace(coalesce(other.phone, ''), '[^0-9]', '', 'g')
           = regexp_replace(v_inherit_phone, '[^0-9]', '', 'g')
         and other.status in ('ACTIVE', 'INACTIVE')
    ) then
      v_next_phone := v_inherit_phone;
    end if;
  end if;

  v_next_last4 := v_rep.phone_last4;
  if coalesce(trim(v_rep.phone_last4), '') in ('', '0000', '----') then
    if coalesce(trim(v_inherit_last4), '') <> '' then
      v_next_last4 := v_inherit_last4;
    elsif coalesce(trim(v_next_phone), '') <> '' then
      v_next_last4 := right(regexp_replace(v_next_phone, '[^0-9]', '', 'g'), 4);
    end if;
  end if;

  v_next_device_id := v_rep.bound_device_id;
  v_next_device_at := v_rep.bound_device_at;
  if coalesce(trim(v_rep.bound_device_id), '') = '' and coalesce(trim(v_inherit_device_id), '') <> '' then
    v_next_device_id := v_inherit_device_id;
    v_next_device_at := coalesce(nullif(trim(v_inherit_device_at), ''), fn_get_kst_now_string());
  end if;

  if v_next_phone is distinct from v_rep.phone
     or v_next_last4 is distinct from v_rep.phone_last4
     or v_next_device_id is distinct from v_rep.bound_device_id
     or v_next_device_at is distinct from v_rep.bound_device_at then
    update members
       set phone = v_next_phone,
           phone_last4 = v_next_last4,
           bound_device_id = v_next_device_id,
           bound_device_at = v_next_device_at,
           updated_at = now()
     where id = v_rep_id;
  end if;

  return jsonb_build_object('success', true, 'message', '단원이 성공적으로 병합되었습니다.');
end;
$$;

revoke all on function fn_merge_members__impl(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- P3-6. fn_save_location__impl / fn_delete_location__impl
-- 복사 원본:
--   fn_save_location: supabase/migrations/20261119000001_rpc_functions.sql:795-826
--   fn_delete_location: supabase/migrations/20261119000001_rpc_functions.sql:828-836
-- ------------------------------------------------------------------------------
create or replace function fn_save_location__impl(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_id text := p_payload->>'id';
  v_name text := coalesce(p_payload->>'name', '');
  v_lat double precision := coalesce(nullif(p_payload->>'latitude', '')::double precision, 0.0);
  v_lon double precision := coalesce(nullif(p_payload->>'longitude', '')::double precision, 0.0);
  v_radius integer := coalesce(nullif(p_payload->>'radiusMeters', '')::integer, 100);
  v_is_default boolean := coalesce(nullif(p_payload->>'isDefault', '')::boolean, false);
begin
  if v_is_default then
    update locations set is_default = false where id <> v_id and is_default = true;
  end if;

  insert into locations (
    id, name, address, detail_address, entrance_note,
    latitude, longitude, radius_meters, is_default
  ) values (
    v_id,
    v_name,
    coalesce(p_payload->>'address', ''),
    coalesce(p_payload->>'detailAddress', ''),
    coalesce(p_payload->>'entranceNote', ''),
    v_lat,
    v_lon,
    v_radius,
    v_is_default
  )
  on conflict (id) do update set
    name = excluded.name,
    address = excluded.address,
    detail_address = excluded.detail_address,
    entrance_note = excluded.entrance_note,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    radius_meters = excluded.radius_meters,
    is_default = excluded.is_default;

  -- Cascade location updates to linked schedules (columns existing on schedules)
  update schedules
     set location_name = v_name,
         latitude = v_lat,
         longitude = v_lon,
         radius_meters = v_radius,
         updated_at = now()
   where location_id = v_id;

  return jsonb_build_object('success', true, 'message', '장소가 저장되었습니다.');
end;
$$;

revoke all on function fn_save_location__impl(jsonb) from public, anon, authenticated;

create or replace function fn_delete_location__impl(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_id text := p_payload->>'id';
  v_was_default boolean := false;
  v_next_default_id text;
begin
  select is_default into v_was_default from locations where id = v_id;
  delete from locations where id = v_id;

  if coalesce(v_was_default, false) and not exists (select 1 from locations where is_default = true) then
    select id into v_next_default_id
      from locations
     order by name asc, id asc
     limit 1;
    if v_next_default_id is not null then
      update locations set is_default = true where id = v_next_default_id;
    end if;
  end if;

  return jsonb_build_object('success', true, 'message', '장소가 삭제되었습니다.');
end;
$$;

revoke all on function fn_delete_location__impl(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- P3-7. fn_get_initial_snapshot (members.createdAt '+09:00' offset fix)
-- 복사 원본: supabase/migrations/20261128000000_fix_rpc_contracts_phase1.sql:265-467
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
  -- 1. Members (explicit '+09:00' offset for KST wall-clock timestamp)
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
      'createdAt', to_char(m.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
    ) order by m.name
  ), '[]'::jsonb) into v_members from members m;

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
