-- Student management schema. Runs as the project owner (dashboard SQL editor or `npm run setup`).
-- Access rules live here, in Postgres. The web app only ever holds a public anon-role key.

-- ─── Tables ─────────────────────────────────────────────────────────────────
create table classes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

create table students (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique,                          -- Lightbase auth user, null until they have a login
  full_name text not null check (length(trim(full_name)) between 1 and 120),
  email text not null unique,
  roll_no text unique,                          -- assigned by a teacher on approval
  class_id uuid references classes(id) on delete set null,
  phone text,
  avatar_path text,                             -- object path in the public "avatars" bucket
  status text not null default 'pending' check (status in ('pending', 'active', 'inactive')),
  created_at timestamptz not null default now()
);

create table attendance (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references students(id) on delete cascade,
  -- Text, because Lightbase returns "date" columns as UTC timestamps, which can land on the wrong day
  date text not null default to_char(current_date, 'YYYY-MM-DD') check (date ~ '^\d{4}-\d{2}-\d{2}$'),
  status text not null check (status in ('present', 'absent', 'late')),
  created_at timestamptz not null default now(),
  unique (student_id, date)
);

create table marks (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references students(id) on delete cascade,
  subject text not null,
  exam text not null,
  -- Not "numeric": Lightbase returns that type as a string
  score double precision not null check (score >= 0),
  max_score double precision not null default 100 check (max_score > 0),
  created_at timestamptz not null default now(),
  check (score <= max_score),
  unique (student_id, subject, exam)
);

create table announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  author text not null default auth.email(),
  created_at timestamptz not null default now()
);

create table materials (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  path text not null unique,                    -- object path in the private "materials" bucket
  file_name text not null,
  size bigint not null default 0,
  created_at timestamptz not null default now()
);

-- ─── Helpers used by the policies ───────────────────────────────────────────
-- app_metadata can only be set with the service key, so users cannot promote themselves.
create function is_teacher() returns boolean language sql stable as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'teacher'
$$;

-- Id of the signed-in student, only once a teacher has approved them.
create function my_student_id() returns uuid language sql stable security definer
set search_path from current as $$
  select id from students where user_id = auth.uid() and status = 'active'
$$;

-- Students may change their own phone and photo, and nothing else (not class, roll no or status).
create function update_my_profile(new_phone text, new_avatar_path text) returns void
language sql security definer set search_path from current as $$
  update students set phone = new_phone, avatar_path = new_avatar_path where user_id = auth.uid()
$$;

-- ─── Row level security ─────────────────────────────────────────────────────
alter table classes       enable row level security;
alter table students      enable row level security;
alter table attendance    enable row level security;
alter table marks         enable row level security;
alter table announcements enable row level security;
alter table materials     enable row level security;

create policy "teachers manage classes"       on classes       for all using (is_teacher()) with check (is_teacher());
create policy "teachers manage students"      on students      for all using (is_teacher()) with check (is_teacher());
create policy "teachers manage attendance"    on attendance    for all using (is_teacher()) with check (is_teacher());
create policy "teachers manage marks"         on marks         for all using (is_teacher()) with check (is_teacher());
create policy "teachers manage announcements" on announcements for all using (is_teacher()) with check (is_teacher());
create policy "teachers manage materials"     on materials     for all using (is_teacher()) with check (is_teacher());

create policy "signed-in users read classes" on classes for select using (auth.uid() is not null);

create policy "students read themselves" on students for select using (user_id = auth.uid());
create policy "students apply for themselves" on students for insert with check (
  user_id = auth.uid() and email = auth.email() and status = 'pending' and roll_no is null
);

create policy "students read own attendance"   on attendance    for select using (student_id = my_student_id());
create policy "students read own marks"        on marks         for select using (student_id = my_student_id());
create policy "active students read news"      on announcements for select using (my_student_id() is not null);
create policy "active students read materials" on materials     for select using (my_student_id() is not null);
