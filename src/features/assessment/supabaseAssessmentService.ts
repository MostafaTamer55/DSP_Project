import type { AssessmentService } from './assessmentService';
import type { Attempt, Question, Quiz, Response, Subject } from './types';
// @ts-expect-error supabase.js is plain JavaScript (no type declarations)
import { supabase } from '../../lib/supabase.js';

function db() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

const notYet = () => {
  throw new Error('Supabase service: not implemented yet');
};

async function listQuizzes(subject: Subject): Promise<Quiz[]> {
  const { data, error } = await db()
    .from('assessment_questions')
    .select('id, lecture_id')
    .eq('subject', subject)
    .eq('is_published', true)
    .order('id');
  if (error) throw new Error(error.message);

  // There is no quizzes table: one practice quiz per lecture, built from the questions.
  const byLecture = new Map<string, string[]>();
  for (const row of (data ?? []) as { id: string; lecture_id: string }[]) {
    const ids = byLecture.get(row.lecture_id) ?? [];
    ids.push(row.id);
    byLecture.set(row.lecture_id, ids);
  }

  return [...byLecture.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([lectureId, questionIds]) => ({
      // Same id/title format as the local service ('dsp-lecture-6-practice'), so Progress mapping matches.
      id: subject.toLowerCase() + '-lecture-' + lectureId.replace(/^l/, '') + '-practice',
      subject,
      title: 'Lecture ' + lectureId.replace(/^l/, '') + ' practice quiz',
      lectureId,
      questionIds,
    }));
}

async function getQuestions(ids: string[]): Promise<Question[]> {
  if (ids.length === 0) return [];
  const { data, error } = await db()
    .from('assessment_questions')
    .select('id, body')
    .in('id', ids)
    .eq('is_published', true);
  if (error) throw new Error(error.message);

  const byId = new Map<string, Question>();
  for (const row of (data ?? []) as { id: string; body: Question }[]) {
    byId.set(row.id, row.body);
  }
  // Keep the same order as the requested ids.
  return ids.map((id) => byId.get(id)).filter((q): q is Question => !!q);
}
async function startAttempt(quizId: string, subject: Subject): Promise<Attempt> {
  const quiz = (await listQuizzes(subject)).find((q) => q.id === quizId);
  if (!quiz) throw new Error('Unknown quiz: ' + quizId);

  // user_id is filled automatically by the database (auth.uid()).
  const { data, error } = await db()
    .from('assessment_attempts')
    .insert({ subject, quiz_id: quizId, question_ids: quiz.questionIds })
    .select('id, started_at')
    .single();
  if (error) throw new Error(error.message);

  return {
    id: data.id,
    quizId,
    subject,
    questionIds: quiz.questionIds,
    responses: {},
    flagged: [],
    startedAt: data.started_at,
    status: 'in_progress',
  };
}

async function saveResponse(
  attemptId: string,
  questionId: string,
  response: Response,
  flagged?: boolean,
): Promise<void> {
  // If the caller did not pass "flagged", keep the value already saved.
  let flaggedValue = flagged;
  if (flaggedValue === undefined) {
    const { data: existing, error: readError } = await db()
      .from('assessment_answers')
      .select('flagged')
      .eq('attempt_id', attemptId)
      .eq('question_id', questionId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    flaggedValue = existing?.flagged ?? false;
  }

  const { error } = await db()
    .from('assessment_answers')
    .upsert(
      { attempt_id: attemptId, question_id: questionId, response, flagged: flaggedValue },
      { onConflict: 'attempt_id,question_id' },
    );
  if (error) throw new Error(error.message);
}

async function findQuiz(quizId: string): Promise<Quiz | null> {
  for (const subject of ['DSP', 'Signals'] as Subject[]) {
    const quiz = (await listQuizzes(subject)).find((q) => q.id === quizId);
    if (quiz) return quiz;
  }
  return null;
}

export const supabaseAssessmentService: AssessmentService = {
  listQuizzes,
  getQuestions,
  startAttempt,
  saveResponse,
  submitAttempt: notYet,
  getAttempt: notYet,
  findQuiz,
  getResult: notYet,
  listAttempts: notYet,
};