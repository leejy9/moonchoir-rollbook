-- ==============================================================================
-- Verification Script: v3_program_card_performance_check.sql
-- Description: Verification for 20261218010000_program_card_performance_link.sql
-- Run in transaction with ROLLBACK at the end so it leaves no test artifacts.
-- Any check failure raises an exception.
-- ==============================================================================
begin;

-- 1. Schema & privilege verification
do $$
begin
  if not exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'program_cards'
       and column_name = 'performance_id'
  ) then
    raise exception 'FAIL: program_cards.performance_id column is missing';
  end if;

  if not exists (
    select 1
      from pg_indexes
     where schemaname = 'public'
       and tablename = 'program_cards'
       and indexname = 'idx_program_cards_performance_id'
  ) then
    raise exception 'FAIL: idx_program_cards_performance_id index is missing';
  end if;

  if has_function_privilege('anon', 'public.fn_save_program_card__impl(jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.fn_save_program_card__impl(jsonb)', 'EXECUTE') then
    raise exception 'FAIL: fn_save_program_card__impl(jsonb) must not be executable by anon or authenticated';
  end if;
end
$$;

-- 2. Functional & boundary verification
do $$
declare
  v_token text := 'test_admin_token_program_card_perf_link_32chars';
  v_perf_active text := 'test_pc_perf_active';
  v_perf_archived text := 'test_pc_perf_archived';
  v_card_id text := 'test_pc_card_001';
  v_res jsonb;
  v_perf_id text;
  v_parts text[];
  v_members text[];
  v_snapshot jsonb;
  v_snap_perf_id text;
begin
  -- Unauthenticated call must still be rejected by outer wrapper
  v_res := fn_save_program_card(jsonb_build_object('id', v_card_id, 'title', '무권한'));
  if (v_res->>'success')::boolean is not false or v_res->>'code' is distinct from 'ADMIN_AUTH_REQUIRED' then
    raise exception 'FAIL: fn_save_program_card wrapper must reject unauthenticated call, got %', v_res;
  end if;

  -- Setup admin session & test performances
  insert into admin_sessions (token_hash, tier, expires_at)
  values (fn_admin_token_hash(v_token), 'admin', now() + interval '1 hour');

  insert into performances (id, title, performance_date, venue, archived_at)
  values
    (v_perf_active, '활성 테스트 공연', '2026-12-25', '아트홀', null),
    (v_perf_archived, '보관 테스트 공연', '2026-01-10', '구 공연장', now());

  -- Boundary 1: Insert omitting performanceId -> NULL
  v_res := fn_save_program_card(jsonb_build_object(
    'adminToken', v_token,
    'id', v_card_id,
    'title', '연결 없는 카드',
    'category', '정기연습'
  ));
  if (v_res->>'success')::boolean is not true then
    raise exception 'FAIL [1]: insert without performanceId failed: %', v_res;
  end if;

  select performance_id into v_perf_id from program_cards where id = v_card_id;
  if v_perf_id is not null then
    raise exception 'FAIL [1]: expected NULL performance_id, got %', v_perf_id;
  end if;

  -- Boundary 2: Update with valid active performanceId -> saved & returned by snapshot
  v_res := fn_save_program_card(jsonb_build_object(
    'adminToken', v_token,
    'id', v_card_id,
    'title', '공연 연결 카드',
    'category', '연주',
    'performanceId', v_perf_active
  ));
  if (v_res->>'success')::boolean is not true then
    raise exception 'FAIL [2]: save with valid performanceId failed: %', v_res;
  end if;

  select performance_id into v_perf_id from program_cards where id = v_card_id;
  if v_perf_id is distinct from v_perf_active then
    raise exception 'FAIL [2]: expected %, got %', v_perf_active, v_perf_id;
  end if;

  v_snapshot := fn_get_initial_snapshot();
  select elem->>'performanceId'
    into v_snap_perf_id
    from jsonb_array_elements(v_snapshot->'data'->'programCards') elem
   where elem->>'id' = v_card_id;
  if v_snap_perf_id is distinct from v_perf_active then
    raise exception 'FAIL [2]: fn_get_initial_snapshot expected performanceId %, got %', v_perf_active, v_snap_perf_id;
  end if;

  -- Boundary 3: Update omitting performanceId key -> preserves existing performance_id
  -- Also test targetParts=null & targetMemberIds comma string safety
  v_res := fn_save_program_card(jsonb_build_object(
    'adminToken', v_token,
    'id', v_card_id,
    'title', '구버전 호출 수정',
    'category', '연주',
    'targetParts', null,
    'targetMemberIds', 'm1,m2'
  ));
  if (v_res->>'success')::boolean is not true then
    raise exception 'FAIL [3]: legacy update without performanceId key failed: %', v_res;
  end if;

  select performance_id, target_parts, target_member_ids
    into v_perf_id, v_parts, v_members
    from program_cards
   where id = v_card_id;
  if v_perf_id is distinct from v_perf_active then
    raise exception 'FAIL [3]: omitting performanceId must preserve %, got %', v_perf_active, v_perf_id;
  end if;
  if v_parts is distinct from '{}'::text[] or v_members is distinct from array['m1', 'm2'] then
    raise exception 'FAIL [3]: targetParts/targetMemberIds handling mismatch: %, %', v_parts, v_members;
  end if;

  -- Boundary 4: Update with performanceId: '' -> clears to NULL
  v_res := fn_save_program_card(jsonb_build_object(
    'adminToken', v_token,
    'id', v_card_id,
    'title', '연결 해제 카드',
    'category', '정기연습',
    'performanceId', ''
  ));
  if (v_res->>'success')::boolean is not true then
    raise exception 'FAIL [4]: clearing performanceId with empty string failed: %', v_res;
  end if;

  select performance_id into v_perf_id from program_cards where id = v_card_id;
  if v_perf_id is not null then
    raise exception 'FAIL [4]: empty string performanceId must store NULL, got %', v_perf_id;
  end if;

  -- Boundary 5: Non-existent performanceId -> rejected with Korean error message
  v_res := fn_save_program_card(jsonb_build_object(
    'adminToken', v_token,
    'id', v_card_id,
    'title', '없는 공연 연결',
    'category', '연주',
    'performanceId', 'perf_missing'
  ));
  if (v_res->>'success')::boolean is not false
     or v_res->>'message' is distinct from '연결할 공연을 찾을 수 없습니다.' then
    raise exception 'FAIL [5]: missing performanceId must be rejected, got %', v_res;
  end if;

  -- Boundary 6: Archived performanceId -> allowed
  v_res := fn_save_program_card(jsonb_build_object(
    'adminToken', v_token,
    'id', v_card_id,
    'title', '보관 공연 연결 카드',
    'category', '연주',
    'performanceId', v_perf_archived
  ));
  if (v_res->>'success')::boolean is not true then
    raise exception 'FAIL [6]: archived performanceId must be allowed, got %', v_res;
  end if;

  select performance_id into v_perf_id from program_cards where id = v_card_id;
  if v_perf_id is distinct from v_perf_archived then
    raise exception 'FAIL [6]: expected %, got %', v_perf_archived, v_perf_id;
  end if;

  -- Boundary 7: fn_delete_performance triggers ON DELETE SET NULL on program_cards
  v_res := fn_save_program_card(jsonb_build_object(
    'adminToken', v_token,
    'id', v_card_id,
    'title', '삭제 대상 공연 연결 카드',
    'category', '연주',
    'performanceId', v_perf_active
  ));
  if (v_res->>'success')::boolean is not true then
    raise exception 'FAIL [7a]: re-linking active performance failed: %', v_res;
  end if;

  v_res := fn_delete_performance(jsonb_build_object(
    'adminToken', v_token,
    'performanceId', v_perf_active
  ));
  if (v_res->>'success')::boolean is not true then
    raise exception 'FAIL [7b]: fn_delete_performance failed: %', v_res;
  end if;

  select performance_id into v_perf_id from program_cards where id = v_card_id;
  if v_perf_id is not null then
    raise exception 'FAIL [7c]: ON DELETE SET NULL expected NULL performance_id, got %', v_perf_id;
  end if;
end
$$;

rollback;
