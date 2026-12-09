// Reports a submitted attempt to the Progress page.
// Called from the PAGE layer right after assessmentService.submitAttempt (never from inside the service).
// progressService.js is owned by the Progress team and is NOT modified here.
// @ts-expect-error progressService.js is a JS module without declaration file
import { submitQuizRetake } from '../progress/services/progressService';
import type { AttemptResult, Subject } from './types';
import { assessmentService } from './assessmentService';

type ProgressCourseId = 'dsp' | 'signals';

/**
 * quizId (ours) -> exam id in the Progress data (q1, q2, q3, m1).
 * PROPOSED mapping, to be confirmed with the Progress owner. Lecture practice quiz ids look like
 * 'dsp-lecture-6-practice' (same format in the local and the Supabase service).
 * Lectures 7-8 (DFT/FFT) have no quiz of their own in Progress, so they feed the Midterm Practice Assessment.
 */
export const QUIZ_TO_PROGRESS_EXAM: Record<string, string> = {
  // DSP: Quiz 1 Discrete Signals, Quiz 2 LTI Systems & Difference Equations, Quiz 3 Z-Transform & ROC
  'dsp-lecture-1-practice': 'q1',
  'dsp-lecture-2-practice': 'q1',
  'dsp-lecture-3-practice': 'q2',
  'dsp-lecture-4-practice': 'q2',
  'dsp-lecture-5-practice': 'q3',
  'dsp-lecture-6-practice': 'q3',
  'dsp-lecture-7-practice': 'm1',
  'dsp-lecture-8-practice': 'm1',
  // Signals: Quiz 1 Continuous Signals, Quiz 2 LTI & Convolution, Quiz 3 Fourier & Laplace
  'signals-lecture-1-practice': 'q1',
  'signals-lecture-2-practice': 'q1',
  'signals-lecture-3-practice': 'q2',
  'signals-lecture-4-practice': 'q2',
  'signals-lecture-5-practice': 'q3',
  'signals-lecture-6-practice': 'q3',
  'signals-lecture-7-practice': 'm1',
  'signals-lecture-8-practice': 'm1',
};

export const subjectToCourseId = (subject: Subject): ProgressCourseId =>
  subject === 'Signals' ? 'signals' : 'dsp';

export const getProgressExamId = (quizId: string): string | null =>
  QUIZ_TO_PROGRESS_EXAM[quizId] ?? null;

/** All lecture quizzes that feed the same Progress exam (same subject). */
export const getQuizzesForExam = (examId: string, subject: Subject): string[] => {
  const prefix = subject.toLowerCase() + '-';
  return Object.entries(QUIZ_TO_PROGRESS_EXAM)
    .filter(([quizId, id]) => id === examId && quizId.startsWith(prefix))
    .map(([quizId]) => quizId);
};

/**
 * Send a submitted attempt to Progress.
 *
 * A Progress exam covers several lecture quizzes, so we only report once EVERY quiz of that exam has been
 * attempted at least once, and the score sent is the average of the best score of each of those quizzes.
 * (Best scores only go up, so this matches how Progress keeps the highest score.)
 *
 * @param result        what submitAttempt returned
 * @param activeSubject the subject currently selected in SubjectContext (useSubject().activeSubject)
 * @returns true if Progress was updated, false if skipped (no mapping, subject mismatch, or other lectures not attempted yet)
 */
export async function reportResultToProgress(result: AttemptResult, activeSubject: Subject): Promise<boolean> {
  // Never mix subjects: the attempt must belong to the subject that is selected right now.
  if (result.subject !== activeSubject) return false;
  const examId = getProgressExamId(result.quizId);
  if (!examId) return false;
  try {
    const bests: number[] = [];
    for (const quizId of getQuizzesForExam(examId, activeSubject)) {
      const attempts: AttemptResult[] =
        quizId === result.quizId
          ? [...(await assessmentService.listAttempts(quizId)), result]
          : await assessmentService.listAttempts(quizId);
      if (attempts.length === 0) return false; // another lecture of this exam has not been attempted yet
      bests.push(Math.max(...attempts.map((a) => a.scorePercent)));
    }
    const score = Math.round(bests.reduce((sum, v) => sum + v, 0) / bests.length);
    submitQuizRetake(examId, score, subjectToCourseId(activeSubject));
    return true;
  } catch (err) {
    // Progress must never break the quiz flow.
    console.warn('Could not report the result to Progress:', err);
    return false;
  }
}
