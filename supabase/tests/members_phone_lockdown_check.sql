-- ==============================================================================
-- Moonchoir Rollbook — Plan 26b T1 Verification
-- (supabase/tests/members_phone_lockdown_check.sql)
--
-- 롤백 트랜잭션으로 실행. 운영 상태(anon/authenticated 테이블·뷰 SELECT 권한 +
-- "Allow read members" 정책)를 직접 재현한 뒤 마이그레이션을 \ir로 적용해
-- R1-1, R1-2, R1-4 및 운영진 비공개 목록(fn_admin_get_members_private)을 검증한다.
-- ==============================================================================
begin;

-- 1. 운영 상태 재현 (CI 빈 PostgreSQL에는 테이블·뷰 기본 권한이 없으므로 명시 부여)
grant select on table members, members_public to anon, authenticated;
drop policy if exists "Allow read members" on members;
create policy "Allow read members" on members for select using (true);

do $$
begin
  if not (
    has_table_privilege('anon', 'members', 'select')
    and has_table_privilege('authenticated', 'members', 'select')
    and has_table_privilege('anon', 'members_public', 'select')
    and has_table_privilege('authenticated', 'members_public', 'select')
  ) then
    raise exception 'T1-PRE FAIL: expected 4 table/view SELECT privileges to be true before lockdown';
  end if;
end $$;

-- 2. 마이그레이션 적용
\ir ../migrations/20261215000000_members_phone_lockdown.sql

-- 3. R1-2: 4곳 권한 모두 false + 정책 삭제 + members_public 뷰는 삭제되지 않고 유지
do $$
begin
  if has_table_privilege('anon', 'members', 'select')
     or has_table_privilege('authenticated', 'members', 'select')
     or has_table_privilege('anon', 'members_public', 'select')
     or has_table_privilege('authenticated', 'members_public', 'select') then
    raise exception 'R1-2 FAIL: members or members_public SELECT privilege still remains';
  end if;

  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'members' and policyname = 'Allow read members'
  ) then
    raise exception 'R1-2 FAIL: Allow read members policy still exists';
  end if;

  if to_regclass('public.members_public') is null then
    raise exception 'R1-2 FAIL: members_public view must NOT be dropped';
  end if;
end $$;

-- 4. R1-1, R1-4, 운영진 비공개 목록 검증
do $$
declare
  v_admin_token text := 'p26b_t1_admin_token_32chars_minimum_ok';
  v_snap jsonb;
  v_m jsonb;
  v_res jsonb;
  v_phone text;
  v_last4 text;
begin
  insert into members (id, name, part, phone, phone_last4, status, bound_device_id)
  values ('p26b_m1', '전화잠금단원', '소프라노', '010-5555-1111', '1111', 'ACTIVE', 'dev-secret-1');

  insert into admin_sessions (token_hash, tier, expires_at)
  values (fn_admin_token_hash(v_admin_token), 'admin', now() + interval '1 hour');

  -- R1-1 (스위치 꺼짐): phone '', phoneLast4 '1111', boundDeviceId 'dev-secret-1' 유지
  insert into app_config (key, value) values ('memberAuthEnforced', 'false')
  on conflict (key) do update set value = excluded.value;

  v_snap := fn_get_initial_snapshot();
  select m into v_m from jsonb_array_elements(v_snap->'data'->'members') m where m->>'id' = 'p26b_m1';
  if v_m->>'phone' <> '' or v_m->>'phoneLast4' <> '1111' or v_m->>'boundDeviceId' <> 'dev-secret-1' then
    raise exception 'R1-1(off) FAIL: expected phone="", phoneLast4="1111", boundDeviceId="dev-secret-1", got: %', v_m;
  end if;

  -- R1-1 (스위치 켜짐): phone '', phoneLast4 '1111', boundDeviceId ''
  update app_config set value = 'true' where key = 'memberAuthEnforced';
  v_snap := fn_get_initial_snapshot();
  select m into v_m from jsonb_array_elements(v_snap->'data'->'members') m where m->>'id' = 'p26b_m1';
  if v_m->>'phone' <> '' or v_m->>'phoneLast4' <> '1111' or v_m->>'boundDeviceId' <> '' then
    raise exception 'R1-1(on) FAIL: expected phone="", phoneLast4="1111", boundDeviceId="", got: %', v_m;
  end if;

  -- R1-4 (1): 실제 번호로 수정 → 저장
  v_res := fn_update_member__body(jsonb_build_object(
    'id', 'p26b_m1', 'name', '전화잠금단원', 'phone', '010-9999-0000', 'phoneLast4', '0000'
  ));
  if (v_res->>'success')::boolean is not true then
    raise exception 'R1-4(update) FAIL: %', v_res;
  end if;
  select phone, phone_last4 into v_phone, v_last4 from members where id = 'p26b_m1';
  if v_phone <> '010-9999-0000' or v_last4 <> '0000' then
    raise exception 'R1-4(update) FAIL: expected 010-9999-0000/0000, got %/%', v_phone, v_last4;
  end if;

  -- R1-4 (2): 빈 문자열 phone/phoneLast4 → 기존 번호 유지
  perform fn_update_member__body(jsonb_build_object(
    'id', 'p26b_m1', 'name', '전화잠금단원', 'phone', '', 'phoneLast4', ''
  ));
  select phone, phone_last4 into v_phone, v_last4 from members where id = 'p26b_m1';
  if v_phone <> '010-9999-0000' or v_last4 <> '0000' then
    raise exception 'R1-4(empty) FAIL: empty string overwrote phone=%/%', v_phone, v_last4;
  end if;

  -- R1-4 (3): 공백 문자열 phone/phoneLast4 → 기존 번호 유지
  perform fn_update_member__body(jsonb_build_object(
    'id', 'p26b_m1', 'name', '전화잠금단원', 'phone', '   ', 'phoneLast4', '  '
  ));
  select phone, phone_last4 into v_phone, v_last4 from members where id = 'p26b_m1';
  if v_phone <> '010-9999-0000' or v_last4 <> '0000' then
    raise exception 'R1-4(whitespace) FAIL: whitespace overwrote phone=%/%', v_phone, v_last4;
  end if;

  -- 운영진 비공개 목록: 스위치 꺼짐/켜짐 모두 phone 반환
  update app_config set value = 'false' where key = 'memberAuthEnforced';
  v_res := fn_admin_get_members_private(jsonb_build_object('adminToken', v_admin_token));
  if (v_res->>'success')::boolean is not true then
    raise exception 'T1-PRIVATE FAIL: %', v_res;
  end if;
  select m into v_m from jsonb_array_elements(v_res->'data') m where m->>'id' = 'p26b_m1';
  if v_m->>'phone' <> '010-9999-0000' then
    raise exception 'T1-PRIVATE FAIL: expected admin private phone 010-9999-0000, got: %', v_m;
  end if;
end $$;

rollback;
