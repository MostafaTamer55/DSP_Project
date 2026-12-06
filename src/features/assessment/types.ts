// Public contract of the Assessment Engine. Keep in sync with docs/ASSESSMENT_ENGINE.md.
// Changing this file affects other teams: open a PR and tag the owners.

export type Subject = 'DSP' | 'Signals';
export type QuestionType = 'mcq' | 'true_false' | 'numeric';

interface QuestionBase {
  id: string;                 // stable slug, e.g. 'dsp-l06-001'
  subject: Subject;
  lectureId: string;          // 'l1'..'l8', same ids as examBankData.js
  difficulty: 1 | 2 | 3;
  tags: string[];             // e.g. ['z-transform', 'roc']
  prompt: string;             // Markdown + KaTeX ($...$)
  explanation: string;        // shown in results/review
  sourceFileId?: string;      // examBankData file id (traceability to the PDF)
}

export interface McqQuestion extends QuestionBase {
  type: 'mcq';
  options: string[];
  correctIndex: number;
}
export interface TrueFalseQuestion extends QuestionBase {
  type: 'true_false';
  correct: boolean;
}
export interface NumericQuestion extends QuestionBase {
  type: 'numeric';
  correctValue: number;
  tolerance: number;          // absolute tolerance
  unit?: string;
}
export type Question = McqQuestion | TrueFalseQuestion | NumericQuestion;

export type Response =
  | { choice: number }        // mcq
  | { value: boolean }        // true_false
  | { value: number };        // numeric

export interface Quiz {
  id: string;                 // e.g. 'dsp-lecture-6-practice'
  subject: Subject;
  title: string;
  lectureId?: string;
  questionIds: string[];
  timeLimitSeconds?: number;
}

export interface Attempt {
  id: string;
  quizId: string;
  subject: Subject;
  questionIds: string[];
  responses: Record<string, Response | undefined>;
  flagged: string[];
  startedAt: string;          // ISO
  status: 'in_progress' | 'submitted';
}

export interface QuestionResult {
  questionId: string;
  correct: boolean;
  response?: Response;
}

export interface AttemptResult {
  attemptId: string;
  quizId: string;
  subject: Subject;
  scorePercent: number;       // 0-100, rounded to 1 decimal
  correctCount: number;
  totalCount: number;
  durationSeconds: number;
  byQuestion: QuestionResult[];
  byLecture: Record<string, { correct: number; total: number }>;
}
