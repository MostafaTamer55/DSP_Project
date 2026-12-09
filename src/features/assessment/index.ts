// Public surface of the assessment feature. Other features import ONLY from here.
export * from './types';
export { assessmentService } from './assessmentService';
export type { AssessmentService } from './assessmentService';
export { gradeQuestion } from './grading';
export { default as AssessmentPlaceholderPage } from './pages/AssessmentPlaceholderPage';
export { default as AssessmentRunnerPage } from './pages/AssessmentRunnerPage';
export { default as AssessmentPage } from './pages/AssessmentPage';
export const ASSESSMENT_ENGINE_ENABLED = import.meta.env.VITE_ENABLE_ASSESSMENT_ENGINE === 'true';
export { default as ExamResultsPage } from './pages/ExamResultsPage';
export { reportResultToProgress, getProgressExamId, getQuizzesForExam, QUIZ_TO_PROGRESS_EXAM } from './progressAdapter';
