// Reports a submitted attempt to the Progress page.
// Called from the PAGE layer right after assessmentService.submitAttempt (never from inside the service).
// progressService.js is owned by the Progress team and is NOT modified here.
// @ts-expect-error progressService.js is a JS module without declaration file
import { submitQuizRetake } from '../progress/services/progressService';
import type { AttemptResult, Subject } from './types';

type ProgressCourseId = 'dsp' | 'signals';

/**
 * quizId (ours) -> exam id in the Progress data (q1, q2, q3, m1).
 * PROPOSED mapping, to be confirmed with the Progress owner. A quiz that is not
 * listed here is simply not reported (Progress has no matching exam for it).
 * Lecture practice quiz ids look like 'dsp-lecture-6-practice' (see stubAssessmentService).
 */
export const QUIZ_TO_PROGRESS_EXAM: Record<string, string> = {
  // DSP: Quiz 1 Discrete Signals, Quiz 2 LTI Systems, Quiz 3 Z-Transform & ROC
  'dsp-lecture-1-practice': 'q1',
  'dsp-lecture-2-practice': 'q1',
  'dsp-lecture-3-practice': 'q2',
  'dsp-lecture-4-practice': 'q2',
  'dsp-lecture-5-practice': 'q3',
  'dsp-lecture-6-practice': 'q3',
  // Signals: Quiz 1 Continuous Signals, Quiz 2 LTI & Convolution, Quiz 3 Fourier & Laplace
  'signals-lecture-1-practice': 'q1',
  'signals-lecture-2-practice': 'q1',
  'signals-lecture-3-practice': 'q2',
  'signals-lecture-4-practice': 'q2',
  'signals-lecture-5-practice': 'q3',
  'signals-lecture-6-practice': 'q3',
};

export const subjectToCourseId = (subject: Subject): ProgressCourseId =>
  subject === 'Signals' ? 'signals' : 'dsp';

export const getProgressExamId = (quizId: string): string | null =>
  QUIZ_TO_PROGRESS_EXAM[quizId] ?? null;

/**
 * Send the score of a submitted attempt to Progress.
 * @param result        what submitAttempt returned
 * @param activeSubject the subject currently selected in SubjectContext (useSubject().activeSubject)
 * @returns true if Progress was updated, false if skipped (no mapping, or subject mismatch)
 */
export function reportResultToProgress(result: AttemptResult, activeSubject: Subject): boolean {
  // Never mix subjects: the attempt must belong to the subject that is selected right now.
  if (result.subject !== activeSubject) return false;
  const examId = getProgressExamId(result.quizId);
  if (!examId) return false;
  try {
    submitQuizRetake(examId, Math.round(result.scorePercent), subjectToCourseId(activeSubject));
    return true;
  } catch (err) {
    // Progress must never break the quiz flow.
    console.warn('Could not report the result to Progress:', err);
    return false;
  }
}
