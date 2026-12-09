import type { Attempt, AttemptResult, Question, Quiz, Response, Subject } from './types';
import { stubAssessmentService } from './stubAssessmentService';
import { supabaseAssessmentService } from './supabaseAssessmentService';

/** The ONLY interface the rest of the app may use. */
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

const isSupabaseConfigured = Boolean(
  import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY,
);

// The Supabase service does not implement submit/results yet, so it is opt-in:
// set VITE_ASSESSMENT_BACKEND=supabase (and the Supabase keys) to use it.
// Default: the local service (real question bank + localStorage).
const useSupabase =
  import.meta.env.VITE_ASSESSMENT_BACKEND === 'supabase' && isSupabaseConfigured;

export const assessmentService: AssessmentService = useSupabase
  ? supabaseAssessmentService
  : stubAssessmentService;
