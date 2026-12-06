-- Assessment Engine schema. Run AFTER supabase/schema.sql, in the Supabase SQL editor.
-- Idempotent: safe to re-run. Owner: Assessment Engine team (see docs/ASSESSMENT_ENGINE.md).
-- Question/answer-key writes are intentionally NOT allowed from the client:
-- seed questions with the service role (scripts/ or SQL editor), never from the browser.

create table if not exists public.assessment_questions (
  id text primary key,                         -- stable slug, e.g. 'dsp-l06-001'
  subject text not null check (subject in ('DSP', 'Signals')),
  lecture_id text not null,                    -- matches examBankData lecture ids: 'l1'..'l8'
  type text not null check (type in ('mcq', 'true_false', 'numeric')),
  difficulty smallint not null default 2 check (difficulty between 1 and 3),
  tags text[] not null default '{}',
  source_file_id text,                         -- examBankData file id the question came from
  body jsonb not null,                         -- full Question JSON (see docs/ASSESSMENT_ENGINE.md)
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists assessment_questions_lookup
  on public.assessment_questions (subject, lecture_id) where is_published;

create table if not exists public.assessment_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject text not null check (subject in ('DSP', 'Signals')),
  quiz_id text not null,                       -- e.g. 'lecture-6-practice', 'midterm-2024'
  question_ids text[] not null,                -- ordered snapshot of what was served
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted')),
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  duration_seconds integer,
  score_percent numeric(5,2),
  correct_count integer,
  total_count integer
);
create index if not exists assessment_attempts_user
  on public.assessment_attempts (user_id, subject, quiz_id, started_at desc);

create table if not exists public.assessment_answers (
  attempt_id uuid not null references public.assessment_attempts (id) on delete cascade,
  question_id text not null references public.assessment_questions (id),
  response jsonb,                              -- {"choice": 2} | {"value": 0.5} | {"value": true}
  is_correct boolean,
  flagged boolean not null default false,
  primary key (attempt_id, question_id)
);

alter table public.assessment_questions enable row level security;
alter table public.assessment_attempts enable row level security;
alter table public.assessment_answers enable row level security;

drop policy if exists "Read published questions" on public.assessment_questions;
create policy "Read published questions"
  on public.assessment_questions for select to authenticated
  using (is_published);

drop policy if exists "Users read own attempts" on public.assessment_attempts;
create policy "Users read own attempts"
  on public.assessment_attempts for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users create own attempts" on public.assessment_attempts;
create policy "Users create own attempts"
  on public.assessment_attempts for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users update own attempts" on public.assessment_attempts;
create policy "Users update own attempts"
  on public.assessment_attempts for update to authenticated
  using (auth.uid() = user_id and status = 'in_progress')
  with check (auth.uid() = user_id);

drop policy if exists "Users read own answers" on public.assessment_answers;
create policy "Users read own answers"
  on public.assessment_answers for select to authenticated
  using (exists (select 1 from public.assessment_attempts a
                 where a.id = attempt_id and a.user_id = auth.uid()));

drop policy if exists "Users write own answers" on public.assessment_answers;
create policy "Users write own answers"
  on public.assessment_answers for all to authenticated
  using (exists (select 1 from public.assessment_attempts a
                 where a.id = attempt_id and a.user_id = auth.uid() and a.status = 'in_progress'))
  with check (exists (select 1 from public.assessment_attempts a
                 where a.id = attempt_id and a.user_id = auth.uid() and a.status = 'in_progress'));
