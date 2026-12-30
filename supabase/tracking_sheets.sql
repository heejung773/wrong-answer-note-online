-- 초안(2026-12-31, 아직 실행하지 않음): 오답추적 유사문제 문제지. supabase/tracking.sql 을 먼저 실행한 곳에서 한 번만.
-- 쓰기는 오답추적(fix) 서버만, 트윈 서버는 id 로 읽기만 한다. 브라우저는 직접 닿지 못한다.
-- 채점 기록은 새 칸 없이 tracking_records 에 textbook = 'sheet/<id>', 번호 = 문제지 번호로 들어간다.
begin;

create table if not exists public.tracking_sheets (
  id          text primary key check (id ~ '^[a-z0-9]{12}$'),            -- 추측하기 어려운 짧은 이름. 주소에 이것만 넣는다
  student_id  uuid not null references public.tracking_students (id) on delete restrict,
  school_year integer not null check (school_year between 2026 and 2099),
  grade       text not null check (grade in ('고1', '고2', '고3')),      -- 만들 때의 학년
  subject     text not null,                                             -- '대수'
  title       text not null,                                             -- '대수 유사문제 1회'(학생 이름은 넣지 않음)
  made_on     date not null,
  items       jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 50),
                                                                          -- [{no, twin, parent, subject, key, type, level, label}]
  created_at  timestamptz not null default now()
);
create index if not exists tracking_sheets_student_idx on public.tracking_sheets (student_id, created_at);

alter table public.tracking_sheets enable row level security;
revoke all on public.tracking_sheets from anon, authenticated;
grant select, insert, delete on public.tracking_sheets to service_role;

commit;
notify pgrst, 'reload schema';
