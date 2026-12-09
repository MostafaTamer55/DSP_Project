import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { Flag, ChevronLeft, ChevronRight, Clock, Loader2, Send } from 'lucide-react';
import { assessmentService } from '../assessmentService';
// @ts-expect-error SubjectContext.jsx is a JS module without declaration file
import { useSubject } from '../../../context/SubjectContext';
import type { Attempt, Question, Quiz, Response, Subject } from '../types';

// Route: /exams/:examId?attempt=<attemptId>   (examId = quiz id)
// Without ?attempt a new attempt is started and the id is put in the URL, so a refresh resumes it.

type PageState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; quiz: Quiz; attempt: Attempt; questions: Question[] };

const md = (text: string) => (
  <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
    {text}
  </ReactMarkdown>
);

function formatTime(totalSeconds: number) {
  const s = Math.max(0, totalSeconds);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// Deterministic option shuffle per attempt + question (stable across refreshes, differs between attempts).
// Responses are always stored as the ORIGINAL option index, so grading and the results page are unaffected.
function hashSeed(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Options that refer to each other ("All of the above", "Both A and B", ...) must keep their order.
const ORDER_DEPENDENT = /\b(above|below|both|all of|none of|neither|a and b|b and c|a and c)\b|\b[a-d]\s*(,|and|&)\s*[a-d]\b/i;

/** Returns display position -> original option index. */
function optionOrder(q: Question, attemptId: string): number[] {
  if (q.type !== 'mcq') return [];
  const identity = q.options.map((_, i) => i);
  if (q.options.length < 3 || q.options.some((o) => ORDER_DEPENDENT.test(o))) return identity;
  let seed = hashSeed(`${attemptId}:${q.id}`);
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const order = [...identity];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function isAnswered(r?: Response) {
  if (!r) return false;
  if ('choice' in r) return true;
  return typeof r.value === 'boolean' || (typeof r.value === 'number' && Number.isFinite(r.value));
}

export default function AssessmentRunnerPage() {
  const { examId } = useParams();
  const [searchParams] = useSearchParams();
  const attemptParam = searchParams.get('attempt');
  const navigate = useNavigate();
  const { activeSubject } = useSubject() as { activeSubject: Subject };

  const [state, setState] = useState<PageState>({ status: 'loading' });
  const [index, setIndex] = useState(0);
  const [responses, setResponses] = useState<Record<string, Response | undefined>>({});
  const [flagged, setFlagged] = useState<string[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [numericText, setNumericText] = useState('');
  const startedFor = useRef<string | null>(null);
  const submittedRef = useRef(false);

  // Load the quiz and start or resume the attempt.
  useEffect(() => {
    if (!examId) return;
    const key = `${examId}|${attemptParam ?? ''}`;
    if (startedFor.current === key) return; // StrictMode double-run guard
    startedFor.current = key;
    let cancelled = false;
    (async () => {
      try {
        const quiz = await assessmentService.findQuiz(examId);
        if (!quiz) throw new Error(`Quiz "${examId}" was not found.`);
        let attempt: Attempt | null = attemptParam ? await assessmentService.getAttempt(attemptParam) : null;
        if (attempt && attempt.quizId !== quiz.id) attempt = null;
        if (attempt && attempt.status === 'submitted') {
          navigate(`/exams/${quiz.id}/results?attempt=${attempt.id}`, { replace: true });
          return;
        }
        if (!attempt) {
          attempt = await assessmentService.startAttempt(quiz.id, quiz.subject);
          navigate(`/exams/${quiz.id}?attempt=${attempt.id}`, { replace: true });
        }
        const questions = await assessmentService.getQuestions(attempt.questionIds);
        if (cancelled) return;
        setResponses(attempt.responses);
        setFlagged(attempt.flagged);
        setState({ status: 'ready', quiz, attempt, questions });
      } catch (e) {
        startedFor.current = null;
        if (!cancelled) setState({ status: 'error', message: e instanceof Error ? e.message : 'Could not load the quiz.' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId, attemptParam, navigate]);

  // Clock tick.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const ready = state.status === 'ready' ? state : null;
  const current = ready?.questions[index];

  // Keep the numeric input in sync when moving between questions.
  useEffect(() => {
    if (!current) return;
    const r = responses[current.id];
    setNumericText(r && 'value' in r && typeof r.value === 'number' ? String(r.value) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  const elapsed = ready ? Math.max(0, Math.round((now - Date.parse(ready.attempt.startedAt)) / 1000)) : 0;
  const limit = ready?.quiz.timeLimitSeconds;
  const remaining = limit ? limit - elapsed : null;

  const answer = useCallback(
    (q: Question, response: Response | undefined) => {
      if (!ready) return;
      setResponses((prev) => ({ ...prev, [q.id]: response }));
      if (response) void assessmentService.saveResponse(ready.attempt.id, q.id, response);
    },
    [ready],
  );

  const toggleFlag = (q: Question) => {
    if (!ready) return;
    const on = !flagged.includes(q.id);
    setFlagged((prev) => (on ? [...prev, q.id] : prev.filter((id) => id !== q.id)));
    void assessmentService.saveResponse(ready.attempt.id, q.id, responses[q.id] as Response, on);
  };

  const submit = useCallback(async () => {
    if (!ready || submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    try {
      const result = await assessmentService.submitAttempt(ready.attempt.id);
      // TODO(progress): report with useProgress().submitQuizRetake(quizId, Math.round(result.scorePercent)) once the quizId mapping is agreed.
      navigate(`/exams/${ready.quiz.id}/results?attempt=${result.attemptId}`, { replace: true });
    } catch (e) {
      submittedRef.current = false;
      setSubmitting(false);
      setState({ status: 'error', message: e instanceof Error ? e.message : 'Could not submit the quiz.' });
    }
  }, [ready, navigate]);

  // Auto-submit when the time limit runs out.
  useEffect(() => {
    if (remaining !== null && remaining <= 0) void submit();
  }, [remaining, submit]);

  const answeredCount = useMemo(
    () => (ready ? ready.questions.filter((q) => isAnswered(responses[q.id])).length : 0),
    [ready, responses],
  );

  if (state.status === 'loading') {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-slate-300">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading quiz...
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="mx-auto max-w-lg py-24 text-center">
        <p className="mb-4 text-slate-200">{state.message}</p>
        <Link to="/assessment" className="text-brand-400 underline">Back to quizzes</Link>
      </div>
    );
  }
  if (!ready || !current) {
    return (
      <div className="mx-auto max-w-lg py-24 text-center text-slate-300">
        This quiz has no questions yet. <Link to="/assessment" className="text-brand-400 underline">Back to quizzes</Link>
      </div>
    );
  }

  const total = ready.questions.length;
  const order = optionOrder(current, ready.attempt.id);
  const response = responses[current.id];
  const unanswered = total - answeredCount;
  const optionClass = (selected: boolean) =>
    `w-full text-left rounded-xl border px-4 py-3 text-sm transition-colors ${
      selected
        ? 'border-brand-400 bg-brand-500/20 text-white'
        : 'border-slate-700 bg-slate-800/60 text-slate-200 hover:border-slate-500'
    }`;

  return (
    <div className="mx-auto grid max-w-6xl gap-6 p-4 md:p-8 lg:grid-cols-[1fr_260px]">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-300">
          <span className="font-semibold text-white">{ready.quiz.title}</span>
          <span className="flex items-center gap-4">
            <span>{answeredCount}/{total} answered</span>
            <span className={`flex items-center gap-1 font-mono ${remaining !== null && remaining <= 60 ? 'text-red-400' : 'text-amber-300'}`}>
              <Clock className="h-4 w-4" />
              {remaining !== null ? formatTime(remaining) : formatTime(elapsed)}
            </span>
          </span>
        </div>

        <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
          <div className="h-full bg-brand-500 transition-all" style={{ width: `${(answeredCount / total) * 100}%` }} />
        </div>

        <div className="rounded-2xl border border-slate-700 bg-slate-800/40 p-5 md:p-6">
          <div className="mb-3 flex items-center justify-between text-xs text-slate-400">
            <span>Question {index + 1} of {total}</span>
            <button
              type="button"
              onClick={() => toggleFlag(current)}
              className={`flex items-center gap-1 rounded-lg px-2 py-1 ${flagged.includes(current.id) ? 'bg-amber-500/20 text-amber-300' : 'hover:bg-slate-700'}`}
            >
              <Flag className="h-4 w-4" /> {flagged.includes(current.id) ? 'Flagged' : 'Flag for review'}
            </button>
          </div>

          <div className="prose prose-invert mb-5 max-w-none text-base text-slate-100">{md(current.prompt)}</div>

          {current.type === 'mcq' && (
            <div className="space-y-2">
              {order.map((original, position) => (
                <button
                  key={original}
                  type="button"
                  className={optionClass(!!response && 'choice' in response && response.choice === original)}
                  onClick={() => answer(current, { choice: original })}
                >
                  <span className="mr-2 font-mono text-slate-400">{String.fromCharCode(65 + position)}.</span>
                  <span className="inline-block align-top">{md(current.options[original])}</span>
                </button>
              ))}
            </div>
          )}

          {current.type === 'true_false' && (
            <div className="grid grid-cols-2 gap-2">
              {[true, false].map((v) => (
                <button
                  key={String(v)}
                  type="button"
                  className={optionClass(!!response && 'value' in response && response.value === v)}
                  onClick={() => answer(current, { value: v })}
                >
                  {v ? 'True' : 'False'}
                </button>
              ))}
            </div>
          )}

          {current.type === 'numeric' && (
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input
                type="number"
                step="any"
                value={numericText}
                onChange={(e) => {
                  setNumericText(e.target.value);
                  const n = Number(e.target.value);
                  if (e.target.value.trim() !== '' && Number.isFinite(n)) answer(current, { value: n });
                }}
                className="w-48 rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white"
                placeholder="Your answer"
              />
              {current.unit && <span>{current.unit}</span>}
            </label>
          )}
        </div>

        <div className="flex items-center justify-between">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
            className="flex items-center gap-1 rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-200 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" /> Previous
          </button>
          {index < total - 1 ? (
            <button
              type="button"
              onClick={() => setIndex((i) => Math.min(total - 1, i + 1))}
              className="flex items-center gap-1 rounded-lg bg-brand-600 px-4 py-2 text-sm text-white hover:bg-brand-700"
            >
              Next <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="flex items-center gap-1 rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white hover:bg-emerald-700"
            >
              <Send className="h-4 w-4" /> Submit
            </button>
          )}
        </div>
      </div>

      <aside className="h-fit space-y-4 rounded-2xl border border-slate-700 bg-slate-800/40 p-4">
        <p className="text-sm font-semibold text-white">Questions</p>
        <div className="grid grid-cols-6 gap-1.5 lg:grid-cols-5">
          {ready.questions.map((q, i) => {
            const answered = isAnswered(responses[q.id]);
            const isFlagged = flagged.includes(q.id);
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Go to question ${i + 1}`}
                className={`relative h-9 rounded-lg text-xs font-medium ${
                  i === index
                    ? 'bg-brand-500 text-white'
                    : answered
                      ? 'bg-emerald-600/30 text-emerald-200'
                      : 'bg-slate-700 text-slate-300'
                }`}
              >
                {i + 1}
                {isFlagged && <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-amber-400" />}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="flex w-full items-center justify-center gap-1 rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white hover:bg-emerald-700"
        >
          <Send className="h-4 w-4" /> Submit quiz
        </button>
        <p className="text-xs text-slate-400">Subject: {activeSubject}. Answers are saved automatically.</p>
      </aside>

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-6">
            <h2 className="mb-2 text-lg font-semibold text-white">Submit quiz?</h2>
            <p className="mb-5 text-sm text-slate-300">
              {unanswered > 0
                ? `You have ${unanswered} unanswered question${unanswered === 1 ? '' : 's'}. They will count as incorrect.`
                : 'You answered every question.'}
              {flagged.length > 0 && ` ${flagged.length} flagged for review.`}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-200">
                Keep working
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submit()}
                className="flex items-center gap-1 rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />} Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
