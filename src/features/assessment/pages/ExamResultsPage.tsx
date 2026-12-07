import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
// @ts-expect-error Card.jsx is a JS module without declaration file
import Card, { CardBody } from '../../../components/common/Card';
// @ts-expect-error Button.jsx is a JS module without declaration file
import Button from '../../../components/common/Button';
import { CheckCircle2, XCircle, ArrowLeft, RotateCcw } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { assessmentService } from '../assessmentService';
// @ts-expect-error examBankData.js is a JS module without declaration file
import { lecturesByCourse } from '../../exams/pages/examBankData';

// Route: /exams/:examId/results?attempt=<attemptId>
// :examId is the quiz id. Without ?attempt we fall back to the latest attempt of that quiz.

interface LectureEntry {
  id: string;
  title?: string;
  topic?: string | null;
}

interface LectureStats {
  correct: number;
  total: number;
}

interface QuestionResponse {
  choice?: number;
  value?: number | boolean;
}

interface QuestionItem {
  id: string;
  type: 'mcq' | 'true_false' | 'numeric' | string;
  prompt: string;
  options?: string[];
  correctIndex?: number;
  correct?: boolean;
  correctValue?: number;
  tolerance?: number;
  unit?: string;
  explanation?: string;
}

interface QuestionResultRow {
  questionId: string;
  correct: boolean;
  response?: QuestionResponse | null;
}

interface ExamResult {
  quizId: string;
  subject: string;
  scorePercent: number;
  correctCount: number;
  totalCount: number;
  durationSeconds?: number;
  byLecture: Record<string, LectureStats>;
  byQuestion: QuestionResultRow[];
}

type PageState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error' }
  | { status: 'ready'; result: ExamResult; questionsById: Record<string, QuestionItem> };

// Prompts, options and explanations are Markdown + KaTeX ($...$).
const MarkdownMath = ({
  children,
  inline = false,
}: {
  children: string;
  inline?: boolean;
}) => (
  <ReactMarkdown
    remarkPlugins={[remarkGfm, remarkMath]}
    rehypePlugins={[rehypeKatex]}
    components={inline ? { p: ({ children: c }) => <span>{c}</span> } : undefined}
  >
    {children}
  </ReactMarkdown>
);

const formatDuration = (totalSeconds?: number) => {
  const s = Math.max(0, Math.round(totalSeconds ?? 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}h ${m}m ${sec}s` : `${m}m ${sec}s`;
};

const pct = (correct: number, total: number) =>
  total > 0 ? Math.round((correct / total) * 100) : 0;

const lectureInfo = (subject: string, lectureId: string) => {
  const courseLectures = (lecturesByCourse as Record<string, LectureEntry[]>)[
    String(subject).toLowerCase()
  ];
  const lecture = courseLectures?.find((l) => l.id === lectureId);
  return {
    title: lecture?.title ?? `Lecture ${String(lectureId).replace(/^l/i, '')}`,
    topic: lecture?.topic ?? null,
  };
};

const lectureOrder = (id: string) => Number(String(id).replace(/\D/g, '')) || 0;

const formatResponse = (question: QuestionItem, response?: QuestionResponse | null): string | null => {
  if (!response) return null;
  switch (question.type) {
    case 'mcq':
      return typeof response.choice === 'number' ? question.options?.[response.choice] ?? null : null;
    case 'true_false':
      return response.value ? 'True' : 'False';
    case 'numeric':
      return `${response.value ?? ''}${question.unit ? ` ${question.unit}` : ''}`;
    default:
      return null;
  }
};

const formatCorrect = (question: QuestionItem): string => {
  switch (question.type) {
    case 'mcq':
      return typeof question.correctIndex === 'number'
        ? question.options?.[question.correctIndex] ?? ''
        : '';
    case 'true_false':
      return question.correct ? 'True' : 'False';
    case 'numeric':
      return `${question.correctValue ?? ''}${question.unit ? ` ${question.unit}` : ''} (±${question.tolerance ?? 0})`;
    default:
      return '';
  }
};

export const ExamResultsPage = () => {
  const { examId } = useParams();
  const [searchParams] = useSearchParams();
  const attemptId = searchParams.get('attempt');
  const navigate = useNavigate();
  const [state, setState] = useState<PageState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    (async () => {
      try {
        let result: ExamResult | null = null;
        if (attemptId) {
          result = await assessmentService.getResult(attemptId);
        } else if (examId) {
          const attempts: ExamResult[] = await assessmentService.listAttempts(examId);
          result = attempts[attempts.length - 1] ?? null;
        }
        if (cancelled) return;
        if (!result) {
          setState({ status: 'missing' });
          return;
        }
        const questions: QuestionItem[] = await assessmentService.getQuestions(
          result.byQuestion.map((r) => r.questionId)
        );
        if (cancelled) return;
        const questionsById = Object.fromEntries(questions.map((q) => [q.id, q]));
        setState({ status: 'ready', result, questionsById });
      } catch {
        if (!cancelled) setState({ status: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId, attemptId]);

  // The runner at /exams/:examId (examId = quiz id) starts the new attempt itself.
  const handleRetake = () => {
    if (state.status === 'ready') navigate(`/exams/${state.result.quizId}`);
  };

  const backLink = (
    <Link
      to="/exam-bank"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
    >
      <ArrowLeft className="w-4 h-4" /> Back to Exam Bank
    </Link>
  );

  if (state.status === 'loading') {
    return (
      <div className="space-y-6">
        {backLink}
        <p className="text-sm text-slate-500" role="status">
          Loading your results…
        </p>
      </div>
    );
  }

  if (state.status !== 'ready') {
    return (
      <div className="space-y-6">
        {backLink}
        <Card>
          <CardBody className="p-6 text-sm text-slate-600">
            {state.status === 'missing'
              ? 'We couldn’t find results for this attempt. Start a new attempt from the Exam Bank.'
              : 'Something went wrong while loading the results. Go back and try again.'}
          </CardBody>
        </Card>
      </div>
    );
  }

  const { result, questionsById } = state;
  const lectures = Object.entries(result.byLecture).sort(
    ([a], [b]) => lectureOrder(a) - lectureOrder(b)
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        {backLink}
        <Button variant="outline" size="sm" icon={RotateCcw} onClick={handleRetake}>
          Retake Exam
        </Button>
      </div>

      {/* Score summary */}
      <Card className="text-center p-6 sm:p-8 bg-gradient-to-b from-white to-slate-50">
        <h2 className="text-4xl font-extrabold text-slate-900">{result.scorePercent}%</h2>
        <p className="text-xs text-slate-500 mt-1">
          {result.correctCount} out of {result.totalCount} questions correct • Time spent:{' '}
          {formatDuration(result.durationSeconds)}
        </p>

        {lectures.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 max-w-xl mx-auto mt-6 pt-6 border-t border-slate-100 text-left">
            {lectures.map(([lectureId, l]) => {
              const info = lectureInfo(result.subject, lectureId);
              return (
                <div key={lectureId} className="p-3 bg-white rounded-xl border border-slate-100">
                  <span className="text-[11px] text-slate-500 block font-semibold">{info.title}</span>
                  {info.topic && (
                    <span className="text-[11px] text-slate-400 block leading-snug mb-1">
                      {info.topic}
                    </span>
                  )}
                  <span className="text-sm font-bold text-slate-800">
                    {pct(l.correct, l.total)}% ({l.correct}/{l.total})
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Question review */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-slate-900 tracking-tight">
          Question Review & Explanations
        </h3>
        <Card>
          <CardBody className="p-4 space-y-3">
            {result.byQuestion.map((r, i) => {
              const q = questionsById[r.questionId];
              if (!q) return null;
              const ok = r.correct;
              const answerText = formatResponse(q, r.response);
              const correctText = formatCorrect(q);
              return (
                <div
                  key={r.questionId}
                  className={`flex items-start gap-3 p-3 rounded-xl border text-xs ${
                    ok
                      ? 'bg-emerald-50/60 border-emerald-200/60'
                      : 'bg-rose-50/60 border-rose-200/60'
                  }`}
                >
                  {ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="flex gap-1.5 font-bold text-slate-900">
                      <span className="shrink-0">Q{i + 1}:</span>
                      <div className="min-w-0">
                        <MarkdownMath>{q.prompt}</MarkdownMath>
                      </div>
                    </div>
                    <p className="text-slate-600 mt-0.5">
                      Your answer:{' '}
                      <span className={`font-semibold ${ok ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {answerText ? <MarkdownMath inline>{answerText}</MarkdownMath> : 'Not answered'}
                      </span>
                    </p>
                    {!ok && (
                      <p className="text-slate-600 mt-0.5">
                        Correct answer:{' '}
                        <span className="font-semibold text-emerald-700">
                          <MarkdownMath inline>{correctText}</MarkdownMath>
                        </span>
                      </p>
                    )}
                    {q.explanation && (
                      <div className="text-slate-500 mt-1 text-[11px] bg-white/70 p-2 rounded">
                        <span className="font-semibold">Explanation</span>
                        <MarkdownMath>{q.explanation}</MarkdownMath>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </CardBody>
        </Card>
      </div>

      <div className="flex justify-center">
        <Button variant="primary" icon={RotateCcw} onClick={handleRetake}>
          Retake Exam
        </Button>
      </div>
    </div>
  );
};

export default ExamResultsPage;