import type { Attempt, AttemptResult, Question } from './types';
import type { AssessmentService } from './assessmentService';
import { gradeQuestion } from './grading';
import { sampleQuestions } from './data/sampleQuestions';

/** Stub implementation: in-memory + sample data. Kept for experiments and tests. */
const attempts = new Map<string, Attempt>();
const results = new Map<string, AttemptResult>();

export const stubAssessmentService: AssessmentService = {
  async listQuizzes(subject) {
    const qs = sampleQuestions.filter((q) => q.subject === subject);
    return [{ id: `${subject.toLowerCase()}-sample`, subject, title: 'Sample quiz', questionIds: qs.map((q) => q.id) }];
  },
  async getQuestions(ids) {
    return ids.map((id) => sampleQuestions.find((q) => q.id === id)).filter((q): q is Question => !!q);
  },
  async startAttempt(quizId, subject) {
    const quiz = (await this.listQuizzes(subject)).find((q) => q.id === quizId);
    if (!quiz) throw new Error(`Unknown quiz: ${quizId}`);
    const attempt: Attempt = {
      id: crypto.randomUUID(), quizId, subject, questionIds: quiz.questionIds,
      responses: {}, flagged: [], startedAt: new Date().toISOString(), status: 'in_progress',
    };
    attempts.set(attempt.id, attempt);
    return attempt;
  },
  async saveResponse(attemptId, questionId, response, flagged) {
    const a = attempts.get(attemptId);
    if (!a) throw new Error('Unknown attempt');
    a.responses[questionId] = response;
    if (flagged !== undefined) a.flagged = flagged ? [...new Set([...a.flagged, questionId])] : a.flagged.filter((id) => id !== questionId);
  },
  async submitAttempt(attemptId) {
    const a = attempts.get(attemptId);
    if (!a) throw new Error('Unknown attempt');
    const questions = await this.getQuestions(a.questionIds);
    const byQuestion = questions.map((q) => gradeQuestion(q, a.responses[q.id]));
    const correctCount = byQuestion.filter((r) => r.correct).length;
    const byLecture: AttemptResult['byLecture'] = {};
    questions.forEach((q, i) => {
      const l = (byLecture[q.lectureId] ??= { correct: 0, total: 0 });
      l.total += 1;
      if (byQuestion[i].correct) l.correct += 1;
    });
    a.status = 'submitted';
    const result: AttemptResult = {
      attemptId, quizId: a.quizId, subject: a.subject,
      scorePercent: Math.round((correctCount / Math.max(questions.length, 1)) * 1000) / 10,
      correctCount, totalCount: questions.length,
      durationSeconds: Math.round((Date.now() - Date.parse(a.startedAt)) / 1000),
      byQuestion, byLecture,
    };
    results.set(attemptId, result);
    return result;
  },
  async getResult(attemptId) { return results.get(attemptId) ?? null; },
  async listAttempts(quizId) { return [...results.values()].filter((r) => r.quizId === quizId); },
};