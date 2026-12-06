# Assessment Engine: Team Handoff

Goal: turn the exam bank (question PDFs per lecture, DSP and Signals) into interactive quizzes and exams with scoring, explanations, and progress tracking.

## 1. Current state

| Area | State |
|---|---|
| `src/features/exams/pages/examBankData.js` | Real. Lists lectures (`l1`..`l8`) per course with Google Drive PDF ids, plus past exams. |
| `QuestionsByLecturePage`, `QuestionPdfPage`, `PastExams*`, `PdfViewerPage` | Real. PDF viewing only, nothing interactive. |
| `ExamRunnerPage.jsx` | **Placeholder, and not routed.** Hardcoded 2 questions, a fake 15-button palette, no scoring. |
| `ExamResultsPage.jsx` | **Placeholder.** Routed at `/exams/:examId/results`, all numbers hardcoded (94%, "Top 3%"). |
| `progressService.js` `submitQuizRetake(quizId, score, courseId)` | Real but local (localStorage). Marks the exam passed at score >= 70 and increments attempts. This is how a result reaches the Progress page. |
| `SubjectContext` | Real. `activeSubject` is `'DSP'` or `'Signals'`. Always filter by it. |
| Supabase | Only `user_data` and `login_attempts` today (`supabase/schema.sql`). Assessment tables are proposed in `supabase/assessment.sql` (not applied anywhere yet). |

The questions exist only as PDFs. **Authoring structured questions from them is the biggest task** (see section 7).

## 2. Scope

In scope: question model and bank, quiz/exam runner (palette, flag, timer, navigation), grading, results and review with explanations, attempt history, reporting to Progress, Subject-aware (DSP and Signals).

Out of scope for v1: instructor authoring UI, proctoring, adaptive difficulty, AI-generated questions, leaderboards ("Top 3%" must be removed or hidden until real data exists).

## 3. What is in this branch (scaffolding)

```
src/features/assessment/
  types.ts                 # contract: Question, Quiz, Attempt, AttemptResult
  grading.ts               # pure gradeQuestion() (mcq / true_false / numeric)
  assessmentService.ts     # AssessmentService interface + in-memory stub
  data/sampleQuestions.ts  # 4 sample questions (replace with the real bank)
  pages/AssessmentPlaceholderPage.tsx
  index.ts                 # public surface; other code imports ONLY from here
supabase/assessment.sql    # proposed tables + RLS
```

Wiring: `AppRoutes.jsx` mounts `/exams/:examId` to a placeholder **only when `VITE_ENABLE_ASSESSMENT_ENGINE=true`** (add it to `.env.local`). With the flag off (default) the app behaves exactly as before. The team replaces the placeholder with the real runner and results pages.

## 4. Question JSON schema

```json
{
  "id": "dsp-l06-001",
  "subject": "DSP",
  "lectureId": "l6",
  "type": "mcq",
  "difficulty": 1,
  "tags": ["z-transform", "stability"],
  "prompt": "A causal LTI system is BIBO stable iff ... $H(z)$ ...",
  "options": ["...", "...", "...", "..."],
  "correctIndex": 1,
  "explanation": "Causal => ROC |z| > max|p_i| ...",
  "sourceFileId": "q-dsp-6a"
}
```

- `type: "true_false"` uses `"correct": true|false` instead of options.
- `type: "numeric"` uses `"correctValue"`, `"tolerance"` (absolute) and optional `"unit"`.
- `prompt` and `explanation` are Markdown with KaTeX (`katex` and `react-markdown` are already dependencies). Escape backslashes in JSON.
- `id` is `<subject>-<lecture>-<nnn>`, never reused or renumbered. `sourceFileId` points to the PDF in `examBankData.js`.
- Store the bank as JSON files under `src/features/assessment/data/bank/<subject>/<lecture>.json` for v1 (reviewable in PRs), then seed Supabase from them.

## 5. Data model (Supabase, see `supabase/assessment.sql`)

- `assessment_questions`: id, subject, lecture_id, type, difficulty, tags, source_file_id, `body jsonb` (the Question JSON), is_published. Readable by authenticated users when published. **No client write policy**: seed with the service role.
- `assessment_attempts`: user_id (default `auth.uid()`), quiz_id, `question_ids[]` (snapshot), status, timestamps, score, counts. RLS: own rows only; only `in_progress` rows are updatable.
- `assessment_answers`: (attempt_id, question_id) with `response jsonb`, `is_correct`, `flagged`. RLS via the owning attempt.

Known v1 trade-off: the answer key is inside `body`, so a determined student can read it from the network tab. Acceptable for practice quizzes. For graded exams, move the key to a separate non-readable table and grade in a Postgres RPC (`submit_attempt`). Leave this for v2 but do not design against it.

Until the tables are applied, the service can persist attempts the same way the app does today (`user_data` key/value via `src/lib/userData.js`), behind the same interface.

## 6. Interface the engine exposes

Defined in `src/features/assessment/assessmentService.ts`; other features must use only `import {...} from '../assessment'`.

```ts
listQuizzes(subject)                      // quizzes for a subject (by lecture, past exams)
getQuestions(ids)
startAttempt(quizId, subject) -> Attempt
saveResponse(attemptId, questionId, response, flagged?)
submitAttempt(attemptId) -> AttemptResult // grades with gradeQuestion()
getResult(attemptId), listAttempts(quizId)
```

Routes (final names are the team's call, but keep these existing ones working):
- `/exam-bank` stays the entry. Add an "Practice quiz" action next to each lecture's PDF.
- `/exams/:examId` runner, `/exams/:examId/results` results (use `?attempt=<id>`).

**Reporting to Progress:** after `submitAttempt`, the *page layer* calls `useProgress().submitQuizRetake(quizId, Math.round(result.scorePercent))` from `progressService.js`. The engine does not import progress internals. Constraint to resolve with the Progress owner: `submitQuizRetake` matches `exam.id === quizId` or `exam.name.includes(quizId)`, so quiz ids must match ids in the progress data (today `q1..q3`-style). Agree on a mapping early (a small `quizId -> progressExamId` table in the assessment feature).

Always pass/filter by `useSubject().activeSubject` so DSP and Signals data never mix.

## 7. Task breakdown

| # | Task | Depends on | Owner area |
|---|---|---|---|
| 1 | Author question bank from PDFs (start with 10-15 per lecture, lectures 1-8, both subjects). Can be parallelised by lecture. | schema in section 4 | `data/bank/**` |
| 2 | JSON validator script (`scripts/validate_question_bank.mjs`) run in CI | 1 | `scripts/` |
| 3 | Apply `assessment.sql`, seed script (service role) | 1 | `supabase/`, `scripts/` |
| 4 | Service: Supabase implementation of `AssessmentService` (keep the stub for tests/offline) | 3 | `assessmentService*.ts` |
| 5 | Runner UI: question card, palette from real state, flag, timer, autosave, submit confirm | stub is enough | `components/`, `pages/` |
| 6 | Results and review UI: real score, per-lecture breakdown, explanations, retake | 5 | `pages/` |
| 7 | Progress integration + quizId mapping | 6, Progress owner | adapter file |
| 8 | Entry points from Exam Bank / lecture pages (small edits in `exams/` and `lectures/`, coordinate) | 5 | cross-team |
| 9 | Unit tests for grading, scoring, attempt lifecycle (add vitest) | any | `*.test.ts` |
| 10 | v2: server-side grading RPC, exam mode, timer enforcement | all | |

Tasks 1-3 and 5-6 can start on day one without blocking on each other because of the stubbed service and the fixed types.

## 8. File ownership (avoid conflicts)

- The assessment team owns everything in `src/features/assessment/`, `supabase/assessment.sql`, `docs/ASSESSMENT_ENGINE.md`, and the bank JSON.
- `src/features/exams/pages/ExamRunnerPage.jsx` and `ExamResultsPage.jsx` are placeholders owned by the assessment team; replace them (or delete them once routes point to the new pages).
- Do **not** edit: `progressService.js`, `SubjectContext.jsx`, `AppLayout`, shared `components/common` (ask the owner or open a small separate PR).
- Shared files with tiny expected edits: `src/routes/AppRoutes.jsx` (routes only, one line per route, keep them grouped under the "Assessment Engine" comment), `package.json` (new deps, in their own PR).
- Within the assessment folder, split by sub-folder per person: `data/bank/<subject>/` (authors), `components/` + `pages/` (UI), `assessmentService*.ts` + `supabase/` (backend). `types.ts` changes need review from everyone.

## 9. Branch and PR workflow

- `main` is protected: require a PR and one review; require the `npm run build` check to pass.
- Branch names: `assessment/<area>-<short-desc>`, e.g. `assessment/bank-dsp-l06`, `assessment/runner-ui`. Small PRs (under ~400 lines), one concern each; rebase on `main` before opening.
- Question-bank PRs: one lecture per PR so reviewers can check against the PDF.
- Keep the feature flag off in `main` until the runner works end to end, then flip the default in one PR.
- Never commit `.env*`, Supabase service-role keys, or anything secret. The seed script reads the key from the environment.

## 10. Giving the team access

Repo owner (`MostafaTamer55`) does this on GitHub:
1. Repo, **Settings > Collaborators and teams > Add people**, enter each GitHub username, role **Write** (not Admin). For a private or larger setup, create a GitHub org Team instead.
2. **Settings > Branches > Add rule** for `main`: require a pull request with 1 approval, require status checks, block force pushes.
3. Supabase: invite them under **Project settings > Team** only if they need the dashboard (the DB work in tasks 3-4). Otherwise give one person that access and have them apply `assessment.sql`. Never share the service-role key in chat or commits.
4. Point them to: `README.md`, `TEAM_GUIDE.md`, this file. Local setup: `npm install`, `npm run dev`, create `.env.local` with the Supabase values from `SUPABASE_SETUP.md` and `VITE_ENABLE_ASSESSMENT_ENGINE=true`.
