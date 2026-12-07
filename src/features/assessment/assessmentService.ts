import type { Attempt, AttemptResult, Question, Quiz, Response, Subject } from './types';
import { gradeQuestion } from './grading';
import { sampleQuestions } from './data/sampleQuestions';

/**
 * The ONLY interface the rest of the app may use. Stub implementation: in-memory + sample data.
 * TODO (engine team): back with Supabase (supabase/assessment.sql) and keep these signatures.
 */
export interface AssessmentService {
  listQuizzes(subject: Subject): Promise<Quiz[]>;
  getQuestions(ids: string[]): Promise<Question[]>;
  startAttempt(quizId: string, subject: Subject): Promise<Attempt>;
  saveResponse(attemptId: string, questionId: string, response: Response, flagged?: boolean): Promise<void>;
  submitAttempt(attemptId: string): Promise<AttemptResult>;
  getAttempt(attemptId: string): Promise<Attempt | null>;
  findQuiz(quizId: string): Promise<Quiz | null>;
  getResult(attemptId: string): Promise<AttemptResult | null>;
  listAttempts(quizId: string): Promise<AttemptResult[]>;
}

// Question bank: every JSON file under data/bank/<subject>/ is bundled at build time.
// When a subject has no bank file yet, we fall back to the sample questions.
const bankModules = import.meta.glob('./data/bank/**/*.json', { eager: true, import: 'default' }) as Record<string, Question[]>;
const bankQuestions: Question[] = Object.values(bankModules).flat();
const allQuestions: Question[] = bankQuestions.length > 0 ? bankQuestions : sampleQuestions;

const SUBJECTS: Subject[] = ['DSP', 'Signals'];

/** Fisher-Yates shuffle (returns a new array). */
function shuffled<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildQuizzes(subject: Subject): Quiz[] {
  const byLecture = new Map<string, Question[]>();
  for (const q of allQuestions) {
    if (q.subject !== subject) continue;
    byLecture.set(q.lectureId, [...(byLecture.get(q.lectureId) ?? []), q]);
  }
  return [...byLecture.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([lectureId, qs]) => {
      const n = lectureId.replace(/^l/, '');
      return {
        id: `${subject.toLowerCase()}-lecture-${n}-practice`,
        subject,
        title: `Lecture ${n} practice quiz`,
        lectureId,
        questionIds: qs.map((q) => q.id),
      };
    });
}

// Attempts and results survive a page refresh (localStorage), until the Supabase version replaces this stub.
const STORAGE_KEY = 'assessment-stub-v1';
function loadStore(): { attempts: [string, Attempt][]; results: [string, AttemptResult][] } {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (raw) return JSON.parse(raw);
  } catch { /* ignore corrupted storage */ }
  return { attempts: [], results: [] };
}
const stored = loadStore();
const attempts = new Map<string, Attempt>(stored.attempts);
const results = new Map<string, AttemptResult>(stored.results);
function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ attempts: [...attempts], results: [...results] }));
  } catch { /* storage full or unavailable */ }
}

export const assessmentService: AssessmentService = {
  async listQuizzes(subject) {
    return buildQuizzes(subject);
  },
  async getQuestions(ids) {
    return ids.map((id) => allQuestions.find((q) => q.id === id)).filter((q): q is Question => !!q);
  },
  async startAttempt(quizId, subject) {
    const quiz = (await this.listQuizzes(subject)).find((q) => q.id === quizId);
    if (!quiz) throw new Error(`Unknown quiz: ${quizId}`);
    const attempt: Attempt = {
      id: crypto.randomUUID(), quizId, subject,
      // New random order per attempt; it is stored in the attempt, so a refresh keeps the same order.
      questionIds: shuffled(quiz.questionIds),
      responses: {}, flagged: [], startedAt: new Date().toISOString(), status: 'in_progress',
    };
    attempts.set(attempt.id, attempt);
    persist();
    return attempt;
  },
  async saveResponse(attemptId, questionId, response, flagged) {
    const a = attempts.get(attemptId);
    if (!a) throw new Error('Unknown attempt');
    a.responses[questionId] = response;
    if (flagged !== undefined) a.flagged = flagged ? [...new Set([...a.flagged, questionId])] : a.flagged.filter((id) => id !== questionId);
    persist();
  },
  async submitAttempt(attemptId) {
    const a = attempts.get(attemptId);
    if (!a) throw new Error('Unknown attempt');
    const done = results.get(attemptId);
    if (done) return done;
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
    persist();
    // TODO: report to progress: submitQuizRetake(result.quizId, Math.round(result.scorePercent), courseId)
    //       (src/features/progress/services/progressService.js). Call it from the page layer, see docs.
    return result;
  },
  async getAttempt(attemptId) { return attempts.get(attemptId) ?? null; },
  async findQuiz(quizId) {
    for (const subject of SUBJECTS) {
      const quiz = buildQuizzes(subject).find((q) => q.id === quizId);
      if (quiz) return quiz;
    }
    return null;
  },
  async getResult(attemptId) { return results.get(attemptId) ?? null; },
  async listAttempts(quizId) { return [...results.values()].filter((r) => r.quizId === quizId); },
};
