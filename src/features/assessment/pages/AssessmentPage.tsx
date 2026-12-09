import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ClipboardCheck, RotateCcw, TrendingUp } from 'lucide-react';
import { assessmentService } from '../assessmentService';
import { getProgressExamId } from '../progressAdapter';
// @ts-expect-error SubjectContext.jsx is a JS module without declaration file
import { useSubject } from '../../../context/SubjectContext';
// @ts-expect-error progressService.js is a JS module without declaration file
import { useProgress } from '../../progress/services/progressService';
import type { Quiz, Subject } from '../types';

/**
 * Assessment landing page (route: /assessment).
 * Practice quizzes are grouped by the Progress exam they feed (Quiz 1, Quiz 2, Quiz 3, Midterm), and each group
 * shows the live Progress status (highest score, attempts, passed / needs retake).
 * /assessment?exam=<progressExamId> highlights one group (used by "Start Retake" in Progress).
 */

interface ProgressExam {
  id: string;
  name?: string;
  category?: string;
  highestScore?: string;
  scoreVal?: number;
  attempts?: number;
  status?: 'passed' | 'needs_retake' | 'not_started' | string;
}

interface QuizStats {
  best: number;
  attempts: number;
}

const statusPill = (status?: string) => {
  if (status === 'passed') return { text: 'Passed', cls: 'bg-[#EAF5F0] text-[#15803D]' };
  if (status === 'needs_retake') return { text: 'Needs Retake', cls: 'bg-[#FEF6EB] text-[#B45309]' };
  return { text: 'Not Started', cls: 'bg-[#EEF3F5] text-[#6B8089]' };
};

const PASS_PERCENT = 60;

export default function AssessmentPage() {
  const { activeSubject } = useSubject() as { activeSubject: Subject };
  const courseId = activeSubject === 'Signals' ? 'signals' : 'dsp';
  const { progressData } = useProgress(null, courseId) as { progressData: { exams?: ProgressExam[]; stats?: { overallScore?: string } } };
  const [searchParams] = useSearchParams();
  const highlight = searchParams.get('exam');

  const [quizzes, setQuizzes] = useState<Quiz[] | null>(null);
  const [stats, setStats] = useState<Record<string, QuizStats>>({});
  const highlightRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setQuizzes(null);
    setStats({});
    (async () => {
      const list = await assessmentService.listQuizzes(activeSubject);
      if (cancelled) return;
      setQuizzes(list);
      const entries = await Promise.all(
        list.map(async (quiz) => {
          try {
            const results = await assessmentService.listAttempts(quiz.id);
            if (results.length === 0) return null;
            return [quiz.id, { best: Math.max(...results.map((r) => r.scorePercent)), attempts: results.length }] as const;
          } catch {
            return null; // backend without result history
          }
        }),
      );
      if (!cancelled) setStats(Object.fromEntries(entries.filter((e): e is NonNullable<typeof e> => e !== null)));
    })().catch(() => {
      if (!cancelled) setQuizzes([]);
    });
    return () => {
      cancelled = true;
    };
  }, [activeSubject]);

  const exams: ProgressExam[] = progressData?.exams ?? [];

  // Group the quizzes by the Progress exam they feed. Quizzes without a mapping go to "Other practice".
  const groups = useMemo(() => {
    const byExam = new Map<string, Quiz[]>();
    for (const quiz of quizzes ?? []) {
      const examId = getProgressExamId(quiz.id) ?? 'other';
      byExam.set(examId, [...(byExam.get(examId) ?? []), quiz]);
    }
    const ordered = exams
      .filter((exam) => byExam.has(exam.id))
      .map((exam) => ({ key: exam.id, exam, quizzes: byExam.get(exam.id) ?? [] }));
    if (byExam.has('other')) ordered.push({ key: 'other', exam: undefined as unknown as ProgressExam, quizzes: byExam.get('other') ?? [] });
    return ordered;
  }, [quizzes, exams]);

  useEffect(() => {
    if (highlight && highlightRef.current) highlightRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [highlight, groups.length]);

  // Counters are per lecture quiz (8 for DSP), not per Progress exam (4).
  const totalQuizzes = quizzes?.length ?? 0;
  const attemptedQuizzes = (quizzes ?? []).filter((q) => stats[q.id]).length;
  const passedQuizzes = (quizzes ?? []).filter((q) => (stats[q.id]?.best ?? 0) >= PASS_PERCENT).length;
  const overall = progressData?.stats?.overallScore ?? '—';

  return (
    <div className="space-y-6 sm:space-y-7 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pt-1">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#15313C] tracking-tight">Assessment</h1>
          <p className="text-xs sm:text-[13px] text-[#6B8089] mt-1.5 leading-relaxed">
            Practice quizzes for every lecture. Your results update your Progress page.
          </p>
        </div>
        <Link
          to="/progress?view=exams"
          className="inline-flex items-center gap-2 self-start rounded-full border border-[#D7E0E3] bg-white px-4 py-2 text-xs font-bold text-[#15313C] shadow-xs no-underline hover:bg-[#F5F8F9]"
        >
          <TrendingUp className="h-4 w-4" /> View in Progress
        </Link>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          { label: `Quizzes passed (${PASS_PERCENT}%+)`, value: `${passedQuizzes}/${totalQuizzes || '—'}` },
          { label: 'Started', value: `${attemptedQuizzes}/${totalQuizzes || '—'}` },
          { label: 'Average score', value: overall },
        ].map((item) => (
          <div key={item.label} className="rounded-[24px] border border-[#EAF0F2] bg-white p-5 shadow-[0_10px_30px_rgba(21,49,60,0.035)]">
            <p className="text-xs font-semibold text-[#6B8089]">{item.label}</p>
            <p className="mt-1 text-3xl font-bold tracking-tight text-[#15313C]">{item.value}</p>
          </div>
        ))}
      </div>

      {quizzes === null ? (
        <p className="text-sm text-[#6B8089]">Loading quizzes...</p>
      ) : groups.length === 0 ? (
        <div className="rounded-[24px] border border-dashed border-[#D7E0E3] bg-white p-10 text-center text-sm text-[#6B8089]">
          No practice quizzes for {activeSubject} yet.
        </div>
      ) : (
        groups.map(({ key, exam, quizzes: groupQuizzes }) => {
          const pill = statusPill(exam?.status);
          const attemptedLectures = groupQuizzes.filter((q) => stats[q.id]).length;
          const isHighlighted = highlight === key;
          return (
            <section
              key={key}
              ref={(el) => {
                if (isHighlighted) highlightRef.current = el;
              }}
              className={`space-y-3 rounded-[28px] p-1 ${isHighlighted ? 'ring-2 ring-[#CCEB74] bg-[#F8FAF5]' : ''}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                <div>
                  <h2 className="text-lg font-bold text-[#15313C] tracking-tight">{exam?.name ?? 'Other practice'}</h2>
                  {exam && (
                    <p className="text-xs text-[#6B8089]">
                      {exam.category ?? 'Quiz'} · {attemptedLectures}/{groupQuizzes.length} lectures attempted
                      {attemptedLectures < groupQuizzes.length ? ' (finish all to update Progress)' : ''}
                    </p>
                  )}
                </div>
                {exam && (
                  <div className="flex items-center gap-3 text-xs">
                    <span className="font-semibold text-[#6B8089]">
                      Highest: <span className="font-bold text-[#15313C]">{exam.highestScore ?? '—'}</span>
                    </span>
                    <span className="font-semibold text-[#6B8089]">
                      Attempts: <span className="font-bold text-[#15313C]">{exam.attempts ?? 0}</span>
                    </span>
                    <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${pill.cls}`}>{pill.text}</span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {groupQuizzes.map((quiz) => {
                  const s = stats[quiz.id];
                  return (
                    <Link
                      key={quiz.id}
                      to={`/exams/${quiz.id}`}
                      className="group flex min-h-[175px] flex-col justify-between rounded-[24px] border border-[#EAF0F2] bg-white p-6 text-left no-underline shadow-[0_10px_30px_rgba(21,49,60,0.035)] transition-all hover:shadow-[0_16px_40px_rgba(21,49,60,0.065)]"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F1FBD2] text-[#3D6317]">
                          <ClipboardCheck className="h-5 w-5 stroke-[1.75]" />
                        </div>
                        {s ? (
                          <span
                            className={`rounded-full px-3 py-1 text-xs font-bold ${
                              s.best >= 70 ? 'bg-[#EAF5F0] text-[#15803D]' : 'bg-[#FEF6EB] text-[#B45309]'
                            }`}
                          >
                            Best {Math.round(s.best)}%
                          </span>
                        ) : (
                          <span className="rounded-full bg-[#EEF3F5] px-3 py-1 text-xs font-semibold text-[#6B8089]">Not started</span>
                        )}
                      </div>
                      <div className="mb-3 mt-3">
                        <p className="mb-1 text-xs font-semibold tracking-wide text-[#6B8089]">
                          {quiz.questionIds.length} questions{s ? ` · ${s.attempts} attempt${s.attempts === 1 ? '' : 's'}` : ''}
                        </p>
                        <h3 className="text-xl font-bold tracking-tight text-[#15313C]">{quiz.title}</h3>
                      </div>
                      <span className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#15313C] px-5 py-2.5 text-sm font-bold text-[#CCEB74] transition-transform group-hover:scale-[1.01]">
                        {s ? <RotateCcw className="h-4 w-4" /> : <ArrowRight className="h-4 w-4" />}
                        {s ? 'Retake quiz' : 'Start quiz'}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
