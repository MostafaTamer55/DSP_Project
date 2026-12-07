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
  getResult(attemptId: string): Promise<AttemptResult | null>;
  listAttempts(quizId: string): Promise<AttemptResult[]>;
}

const isSupabaseConfigured = Boolean(
  import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY,
);

// 'stub' = in-memory sample data. Anything else = Supabase.
const useStub =
  import.meta.env.VITE_ASSESSMENT_BACKEND === 'stub' || !isSupabaseConfigured;

export const assessmentService: AssessmentService = useStub
  ? stubAssessmentService
  : supabaseAssessmentService;