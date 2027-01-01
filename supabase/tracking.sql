-- 오답추적(fix.kangmath.com/tracking) 표 셋: 학생 / 학년 / 기록
-- 실행: 선생님이 Supabase 대시보드 > SQL Editor 에서 이 파일 전체를 한 번 실행한다. 여러 번 실행해도 안전하다
--       (있는 표와 기록은 그대로 두고, 함수만 다시 만든다). 중간에 잘못되면 처음부터 없던 일이 된다(begin ~ commit).
-- 접근: RLS 를 켜고 정책을 두지 않는다(wrong_answer_records 와 같은 방식) → 서버 비밀 키(service_role)로만 읽고 쓴다.
--       브라우저 공개 키로는 표·함수 모두 접근할 수 없다. 화면은 로그인을 확인하는 /api/tracking/* 만 거친다.
-- 다른 표(wrong_answer_records, solution_links, test_sheets ...)는 건드리지 않는다.

begin;

create table if not exists public.tracking_students (
  id         uuid primary key,
  name       text not null check (name <> ''),     -- 이름만
  tag        text not null default '',             -- 같은 이름이 있을 때만 적는 구분할 말(예: 도농)
  name_key   text not null check (name_key <> ''), -- wrong_answer_records.student_key 와 같은 규칙(구분할 말은 안 들어감)
  tag_key    text not null default '',
  rev        integer not null default 1,           -- 고칠 때마다 +1 (두 창에서 동시에 고치는 것 막기)
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
-- 같은 이름에 같은 구분할 말은 한 명만
create unique index if not exists tracking_students_name_idx on public.tracking_students (name_key, tag_key);

create table if not exists public.tracking_grades (
  student_id  uuid not null references public.tracking_students (id) on delete cascade,
  school_year integer not null check (school_year between 2026 and 2099),
  grade       text not null check (grade in ('고1', '고2', '고3')),
  primary key (student_id, school_year)
);

-- 한 줄 = 한 번 저장한 것. 맞음은 저장하지 않고 '푼 범위 - 틀림 - 안 푼 것'으로 계산한다.
create table if not exists public.tracking_records (
  id           uuid primary key,                   -- 화면이 만든 값: 같은 저장이 두 번 와도 한 줄
  student_id   uuid not null references public.tracking_students (id) on delete restrict, -- 기록이 있는 학생은 지워지지 않음
  solved_on    date not null,                      -- 푼 날짜
  school_year  integer not null check (school_year between 2026 and 2099), -- 그때의 학년도·학년(올라가도 그대로 남음)
  grade        text not null check (grade in ('고1', '고2', '고3')),
  textbook     text not null,                      -- 'synergy-algebra' 등(wrong_answer_records.textbook 과 같음)
  solved       integer[] not null,                 -- 푼 범위(안 푼 것 빼기 전)
  wrong        integer[] not null default '{}',
  retry        integer[] not null default '{}',    -- 옛 세모. 2027-01-01 부터 늘 빈 목록(모두 wrong 에 넣음)이고, 옛 줄은 읽을 때 wrong 에 합친다
  skipped      integer[] not null default '{}',
  ticked       integer[],                          -- wrong 가운데 ✓ 로 채점한 것(채점 PDF 에서 읽을 때만. 옛 줄은 retry 가운데)
  method       text not null check (method in ('typed', 'pdf')),
  content_hash text not null,                      -- 날짜·교재·번호로 만든 값
  rev          integer not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz
);
-- 같은 학생에게 같은 날 똑같은 기록은 한 번만. 학생별로 읽을 때도 이 색인을 쓴다.
create unique index if not exists tracking_records_same_idx on public.tracking_records (student_id, content_hash);

alter table public.tracking_students enable row level security;
alter table public.tracking_grades enable row level security;
alter table public.tracking_records enable row level security;
revoke all on public.tracking_students, public.tracking_grades, public.tracking_records from anon, authenticated;
grant select, insert, update, delete on public.tracking_students, public.tracking_grades, public.tracking_records to service_role;

-- 학생과 첫 학년을 함께 넣기(한쪽만 들어가는 일 없게)
create or replace function public.tracking_add_student(
  p_id uuid, p_name text, p_tag text, p_name_key text, p_tag_key text, p_school_year integer, p_grade text
) returns void
language sql
set search_path = public
as $$
  insert into tracking_students (id, name, tag, name_key, tag_key) values (p_id, p_name, p_tag, p_name_key, p_tag_key);
  insert into tracking_grades (student_id, school_year, grade) values (p_id, p_school_year, p_grade);
$$;

-- 학년 고치기: 그 학년도 기록의 학년도 함께
create or replace function public.tracking_set_grade(p_student_id uuid, p_school_year integer, p_grade text)
returns void
language sql
set search_path = public
as $$
  insert into tracking_grades (student_id, school_year, grade) values (p_student_id, p_school_year, p_grade)
    on conflict (student_id, school_year) do update set grade = excluded.grade;
  update tracking_records set grade = p_grade, rev = rev + 1, updated_at = now()
    where student_id = p_student_id and school_year = p_school_year and grade <> p_grade;
$$;

-- 학생마다 학년도·학년별 기록 수
create or replace function public.tracking_record_counts()
returns table (student_id uuid, school_year integer, grade text, records bigint)
language sql
stable
set search_path = public
as $$
  select r.student_id, r.school_year, r.grade, count(*)
  from tracking_records r
  group by r.student_id, r.school_year, r.grade;
$$;

revoke all on function public.tracking_add_student(uuid, text, text, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.tracking_set_grade(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.tracking_record_counts() from public, anon, authenticated;
grant execute on function public.tracking_add_student(uuid, text, text, text, text, integer, text) to service_role;
grant execute on function public.tracking_set_grade(uuid, integer, text) to service_role;
grant execute on function public.tracking_record_counts() to service_role;

commit;

-- PostgREST 가 새 표를 바로 알도록 스키마 캐시 새로 읽기
notify pgrst, 'reload schema';
