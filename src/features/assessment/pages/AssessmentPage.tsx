import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { assessmentService } from '../assessmentService';
// @ts-expect-error SubjectContext.jsx is a JS module without declaration file
import { useSubject } from '../../../context/SubjectContext';
import type { Quiz, Subject } from '../types';

/** Assessment Engine landing page (route: /assessment): lists the practice quizzes of the active subject. */
export default function AssessmentPage() {
  const { activeSubject } = useSubject() as { activeSubject: Subject };
  const [quizzes, setQuizzes] = useState<Quiz[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setQuizzes(null);
    assessmentService.listQuizzes(activeSubject).then((list) => {
      if (!cancelled) setQuizzes(list);
    });
    return () => {
      cancelled = true;
    };
  }, [activeSubject]);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-900">Assessment</h1>
      {quizzes === null ? (
        <p className="text-sm text-slate-500">Loading...</p>
      ) : quizzes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          No practice quizzes for {activeSubject} yet.
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {quizzes.map((quiz) => (
            <li key={quiz.id} className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="font-semibold text-slate-900">{quiz.title}</p>
              <p className="mb-3 text-sm text-slate-500">{quiz.questionIds.length} questions</p>
              <Link to={`/exams/${quiz.id}`} className="inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm text-white hover:bg-brand-700">
                Start quiz
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
