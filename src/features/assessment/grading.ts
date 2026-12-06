import type { Question, Response, QuestionResult } from './types';

/** Pure grading: no I/O, easy to unit test. Unanswered => incorrect. */
export function gradeQuestion(q: Question, r?: Response): QuestionResult {
  let correct = false;
  if (r) {
    if (q.type === 'mcq' && 'choice' in r) correct = r.choice === q.correctIndex;
    else if (q.type === 'true_false' && 'value' in r && typeof r.value === 'boolean') correct = r.value === q.correct;
    else if (q.type === 'numeric' && 'value' in r && typeof r.value === 'number') {
      correct = Math.abs(r.value - q.correctValue) <= q.tolerance;
    }
  }
  return { questionId: q.id, correct, response: r };
}
