import { useState, useEffect, useCallback } from 'react';
import { getLecturesByCourse } from '../../lectures/data/mockLectures';
import { getSectionsByCourse } from '../../sections/data/mockSections';
import { loadUserData, saveUserData } from '../../../lib/userData';
import { isSupabaseConfigured } from '../../../lib/supabase';

// v3: progress is stored per signed-in user (key includes the user id) and a
// brand-new user starts at 0%. Older v2 keys held shared demo data and are ignored.
const STORAGE_PREFIX = 'dsp_progress_data_v3_';
const EVENT_NAME = 'dsp_progress_updated';
const remoteKey = (courseId) => `progress_${courseId}`;

let currentUserId = null;

const storageKeyFor = (courseId) => `${STORAGE_PREFIX}${currentUserId}_${courseId}`;

/**
 * Tell the progress service which user is signed in. Called by AuthProvider.
 * Progress is only persisted while a user is set.
 */
export const setProgressUserId = (userId) => {
  currentUserId = userId || null;
};

/**
 * Pull the signed-in user's saved progress from Supabase into the local cache
 * and notify listeners. No-op when Supabase is not configured or on failure.
 */
export const syncProgressFromRemote = async () => {
  if (!currentUserId || !isSupabaseConfigured || typeof window === 'undefined') return;
  const userId = currentUserId;
  for (const courseId of ['dsp', 'signals']) {
    try {
      const remote = await loadUserData(remoteKey(courseId));
      if (userId !== currentUserId) return; // user changed meanwhile
      if (remote) {
        localStorage.setItem(`${STORAGE_PREFIX}${userId}_${courseId}`, JSON.stringify(remote));
      }
    } catch (err) {
      console.warn('Could not load progress from Supabase:', err);
    }
  }
  window.dispatchEvent(new CustomEvent(EVENT_NAME));
};

/**
 * Helper to get currently active course id
 */
export const getActiveCourseId = () => {
  if (typeof window === 'undefined') return 'dsp';
  try {
    const saved = localStorage.getItem('dsp_selected_course');
    return saved === 'signals' ? 'signals' : 'dsp';
  } catch {
    return 'dsp';
  }
};

const emptyExam = (id, name, category) => ({
  id,
  name,
  title: name,
  category,
  highestScore: '—',
  scoreVal: 0,
  attempts: 0,
  attemptsText: 'No attempts',
  status: 'not_started',
  statusText: 'Not Started',
  actionText: 'Start',
});

const defaultExams = (isDsp) => [
  emptyExam('q1', isDsp ? 'Quiz 1: Discrete Signals & Classification' : 'Quiz 1: Continuous Signals & Classification', 'Quiz'),
  emptyExam('q2', isDsp ? 'Quiz 2: LTI Systems & Difference Equations' : 'Quiz 2: LTI Systems & Convolution', 'Quiz'),
  emptyExam('m1', 'Midterm Practice Assessment', 'Major Exam'),
  emptyExam('q3', isDsp ? 'Quiz 3: Z-Transform & ROC' : 'Quiz 3: Fourier & Laplace Transforms', 'Quiz'),
];

/**
 * Generate complete progress structure for all 8 lectures and 8 sections of a course
 */
export const generateCourseProgressData = (courseId = 'dsp', existingData = null) => {
  const activeCourse = courseId === 'signals' ? 'signals' : 'dsp';
  const lectures = getLecturesByCourse(activeCourse);
  const sections = getSectionsByCourse(activeCourse);

  const isDsp = activeCourse === 'dsp';
  const courseTitle = isDsp
    ? 'Digital Signal Processing - Progress Summary'
    : 'Signals and Systems - Progress Summary';

  // 1. Build all 8 lectures
  const fullLectures = lectures.map((lec) => {
    const existing = existingData?.lectures?.find(
      (l) => l.id === String(lec.id) || l.number?.endsWith(String(lec.id))
    );

    // A new user has not started any lecture.
    const status = existing ? existing.status : 'not_started';

    const isWatched = status === 'watched';
    const isInProgress = status === 'in_progress';

    return {
      id: String(lec.id),
      number: lec.number,
      numberStr: String(lec.id).padStart(2, '0'),
      title: `${lec.number}: ${lec.title}`,
      rawTitle: lec.title,
      meta: `Duration: ${lec.videoDuration || '45m'} • ${
        isWatched ? 'Completed' : isInProgress ? 'In Progress' : 'Not Started'
      }`,
      status,
      progressPercent: isWatched ? 100 : isInProgress ? 50 : 0,
      badgeText: isWatched ? '100% Watched' : isInProgress ? '50% In Progress' : 'Not Started',
      badgeVariant: status,
      numberVariant: isWatched ? 'dark' : isInProgress ? 'lime' : 'gray',
    };
  });

  // 2. Build all 8 sections
  const fullSections = sections.map((sec) => {
    const existing = existingData?.sections?.find(
      (s) => s.id === String(sec.id) || s.number === sec.number
    );

    const defaultTopics = [
      {
        id: `t${sec.id}_1`,
        title: `Topic ${sec.num || sec.id}.1: Handout & Theoretical Problems`,
        status: 'pending',
      },
      {
        id: `t${sec.id}_2`,
        title: `Topic ${sec.num || sec.id}.2: Practical Video Demonstration`,
        status: 'pending',
      },
    ];

    const topics = existing?.topics || defaultTopics;
    const completedCount = topics.filter((t) => t.status === 'completed').length;
    const pendingCount = topics.length - completedCount;

    let statusText = 'Completed';
    if (pendingCount > 0) {
      statusText = `${pendingCount} Topic${pendingCount > 1 ? 's' : ''} Left`;
    }

    return {
      id: String(sec.id),
      number: sec.number,
      numberStr: `SECTION ${sec.num || String(sec.id).padStart(2, '0')}`,
      title: `${sec.number}: ${sec.title}`,
      rawTitle: sec.title,
      statusText,
      topics,
    };
  });

  // 3. Exams & Quizzes
  const existingExams = existingData?.exams;
  const exams = existingExams && existingExams.length > 0 ? existingExams : defaultExams(isDsp);

  // 4. Calculate accurate completion percentages across ALL 8 lectures and 8 sections
  const totalLecturesCount = fullLectures.length; // exactly 8
  const watchedLecturesCount = fullLectures.filter((l) => l.status === 'watched').length;
  const inProgressLecturesCount = fullLectures.filter((l) => l.status === 'in_progress').length;

  // Percentage calculated from ALL lectures in curriculum:
  const lecturesPercent = totalLecturesCount > 0
    ? Math.round(((watchedLecturesCount + (inProgressLecturesCount * 0.5)) / totalLecturesCount) * 100)
    : 0;

  const totalTopicsCount = fullSections.reduce((acc, s) => acc + (s.topics?.length || 0), 0);
  const completedTopicsCount = fullSections.reduce(
    (acc, s) => acc + (s.topics?.filter((t) => t.status === 'completed').length || 0),
    0
  );
  const sectionsPercent = totalTopicsCount > 0
    ? Math.round((completedTopicsCount / totalTopicsCount) * 100)
    : 0;

  // Unattempted assessments count as 0 toward the overall weighting; the
  // displayed average only covers assessments the user actually attempted.
  const attemptedExams = exams.filter((ex) => (ex.attempts || 0) > 0);
  const examsAvg = attemptedExams.length > 0
    ? Math.round(attemptedExams.reduce((acc, ex) => acc + (ex.scoreVal || 0), 0) / attemptedExams.length)
    : 0;
  const examsWeighted = exams.length > 0
    ? exams.reduce((acc, ex) => acc + ((ex.attempts || 0) > 0 ? ex.scoreVal || 0 : 0), 0) / exams.length
    : 0;

  // Weighted overall: 45% Lectures + 45% Sections + 10% Exams
  const overallCompletion = Math.round(
    (lecturesPercent * 0.45) + (sectionsPercent * 0.45) + (examsWeighted * 0.10)
  );

  return {
    courseId: activeCourse,
    courseTitle,
    overallCompletion,
    totalLecturesCount,
    watchedLecturesCount,
    inProgressLecturesCount,
    lectures: fullLectures,
    sections: fullSections,
    exams,
    stats: {
      lecturesCompletionBadge: `${lecturesPercent}% Completed`,
      sectionsCompletionBadge: `${sectionsPercent}% Completed`,
      examsAvgBadge: attemptedExams.length > 0 ? `Avg: ${examsAvg}%` : 'No attempts yet',
      overallScore: attemptedExams.length > 0 ? `${examsAvg}%` : '—',
    },
  };
};

export const INITIAL_PROGRESS_DATA = generateCourseProgressData('dsp');

/**
 * Retrieve saved progress or fallback to generated course data
 */
export const getProgressData = (courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();

  if (typeof window === 'undefined' || !currentUserId) {
    return generateCourseProgressData(activeCourse);
  }

  try {
    const raw = localStorage.getItem(storageKeyFor(activeCourse));
    if (!raw) return generateCourseProgressData(activeCourse);
    // Merge with curriculum to ensure all 8 lectures and 8 sections are always tracked
    return generateCourseProgressData(activeCourse, JSON.parse(raw));
  } catch {
    return generateCourseProgressData(activeCourse);
  }
};

/**
 * Save progress for the signed-in user (local cache + Supabase) and emit event
 */
export const saveProgressData = (newData, courseId = null) => {
  if (typeof window === 'undefined') return;
  const activeCourse = courseId || newData?.courseId || getActiveCourseId();
  if (currentUserId) {
    try {
      localStorage.setItem(storageKeyFor(activeCourse), JSON.stringify(newData));
    } catch (err) {
      console.error('Error saving progress data:', err);
    }
    if (isSupabaseConfigured) {
      saveUserData(remoteKey(activeCourse), newData).catch((err) =>
        console.warn('Could not save progress to Supabase:', err)
      );
    }
  }
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: newData }));
};

/**
 * Mark a lecture as watched/completed across the full 8-lecture curriculum
 */
export const markLectureWatched = (lectureId, courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();
  const current = getProgressData(activeCourse);
  const idStr = String(lectureId);

  const updatedLectures = current.lectures.map((lec) => {
    if (lec.id === idStr || lec.number?.endsWith(idStr)) {
      return {
        ...lec,
        status: 'watched',
        progressPercent: 100,
        badgeText: '100% Watched',
        badgeVariant: 'watched',
        numberVariant: 'dark',
      };
    }
    return lec;
  });

  const updated = generateCourseProgressData(activeCourse, {
    ...current,
    lectures: updatedLectures,
  });

  saveProgressData(updated, activeCourse);
  return updated;
};

/**
 * Toggle watched status for testing / UI interaction
 */
export const toggleLectureWatched = (lectureId, courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();
  const current = getProgressData(activeCourse);
  const idStr = String(lectureId);

  const updatedLectures = current.lectures.map((lec) => {
    if (lec.id === idStr || lec.number?.endsWith(idStr)) {
      const nextStatus =
        lec.status === 'watched'
          ? 'in_progress'
          : lec.status === 'in_progress'
          ? 'not_started'
          : 'watched';

      return {
        ...lec,
        status: nextStatus,
        progressPercent: nextStatus === 'watched' ? 100 : nextStatus === 'in_progress' ? 50 : 0,
        badgeText: nextStatus === 'watched' ? '100% Watched' : nextStatus === 'in_progress' ? '50% In Progress' : 'Not Started',
        badgeVariant: nextStatus,
        numberVariant: nextStatus === 'watched' ? 'dark' : nextStatus === 'in_progress' ? 'lime' : 'gray',
      };
    }
    return lec;
  });

  const updated = generateCourseProgressData(activeCourse, {
    ...current,
    lectures: updatedLectures,
  });

  saveProgressData(updated, activeCourse);
  return updated;
};

const lectureFields = (status) => ({
  status,
  progressPercent: status === 'watched' ? 100 : status === 'in_progress' ? 50 : 0,
  badgeText: status === 'watched' ? '100% Watched' : status === 'in_progress' ? '50% In Progress' : 'Not Started',
  badgeVariant: status,
  numberVariant: status === 'watched' ? 'dark' : status === 'in_progress' ? 'lime' : 'gray',
});

/**
 * Explicitly set a lecture done (watched) or not done, so "Mark as done" can be undone.
 */
export const setLectureDone = (lectureId, done, courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();
  const current = getProgressData(activeCourse);
  const idStr = String(lectureId);

  const updatedLectures = current.lectures.map((lec) =>
    lec.id === idStr || lec.number?.endsWith(idStr)
      ? { ...lec, ...lectureFields(done ? 'watched' : 'not_started') }
      : lec
  );

  const updated = generateCourseProgressData(activeCourse, { ...current, lectures: updatedLectures });
  saveProgressData(updated, activeCourse);
  return updated;
};

/**
 * Mark a lecture as started (in progress) without overriding a finished lecture.
 */
export const markLectureStarted = (lectureId, courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();
  const current = getProgressData(activeCourse);
  const idStr = String(lectureId);
  const lec = current.lectures.find((l) => l.id === idStr || l.number?.endsWith(idStr));
  if (!lec || lec.status !== 'not_started') return current;

  const updatedLectures = current.lectures.map((l) =>
    l === lec ? { ...l, ...lectureFields('in_progress') } : l
  );
  const updated = generateCourseProgressData(activeCourse, { ...current, lectures: updatedLectures });
  saveProgressData(updated, activeCourse);
  return updated;
};

/**
 * Mark a whole section done (all topics completed) or not done (all pending).
 */
export const setSectionDone = (sectionId, done, courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();
  const current = getProgressData(activeCourse);

  const updatedSections = current.sections.map((sec) => {
    if (sec.id !== String(sectionId) && sec.number !== sectionId) return sec;
    const topics = (sec.topics || []).map((t) => ({ ...t, status: done ? 'completed' : 'pending' }));
    return { ...sec, topics, statusText: done ? 'Completed' : `${topics.length} Topic${topics.length > 1 ? 's' : ''} Left` };
  });

  const updated = generateCourseProgressData(activeCourse, { ...current, sections: updatedSections });
  saveProgressData(updated, activeCourse);
  return updated;
};

/** True when every topic of the section is completed. */
export const isSectionDone = (section) =>
  !!section && (section.topics || []).length > 0 && section.topics.every((t) => t.status === 'completed');

/**
 * Toggle a practical section topic status (completed <-> pending)
 */
export const toggleTopicStatus = (sectionId, topicId, courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();
  const current = getProgressData(activeCourse);

  const updatedSections = current.sections.map((sec) => {
    if (sec.id === String(sectionId) || sec.number === sectionId) {
      const updatedTopics = (sec.topics || []).map((t) => {
        if (t.id === topicId || t.title.includes(topicId)) {
          const nextStatus = t.status === 'completed' ? 'pending' : 'completed';
          return { ...t, status: nextStatus };
        }
        return t;
      });

      const completedCount = updatedTopics.filter((t) => t.status === 'completed').length;
      const totalCount = updatedTopics.length;
      const pendingCount = totalCount - completedCount;

      let statusText = 'Completed';
      if (pendingCount > 0) {
        statusText = `${pendingCount} Topic${pendingCount > 1 ? 's' : ''} Left`;
      }

      return {
        ...sec,
        topics: updatedTopics,
        statusText,
      };
    }
    return sec;
  });

  const updated = generateCourseProgressData(activeCourse, {
    ...current,
    sections: updatedSections,
  });

  saveProgressData(updated, activeCourse);
  return updated;
};

/**
 * Mark a specific section topic as completed
 */
export const markTopicCompleted = (sectionId, topicId, courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();
  const current = getProgressData(activeCourse);

  const updatedSections = current.sections.map((sec) => {
    if (sec.id === String(sectionId) || sec.number === sectionId) {
      const updatedTopics = (sec.topics || []).map((t) => {
        if (t.id === topicId || t.title.includes(topicId)) {
          return { ...t, status: 'completed' };
        }
        return t;
      });

      const completedCount = updatedTopics.filter((t) => t.status === 'completed').length;
      const totalCount = updatedTopics.length;
      const pendingCount = totalCount - completedCount;

      let statusText = 'Completed';
      if (pendingCount > 0) {
        statusText = `${pendingCount} Topic${pendingCount > 1 ? 's' : ''} Left`;
      }

      return {
        ...sec,
        topics: updatedTopics,
        statusText,
      };
    }
    return sec;
  });

  const updated = generateCourseProgressData(activeCourse, {
    ...current,
    sections: updatedSections,
  });

  saveProgressData(updated, activeCourse);
  return updated;
};

/**
 * Submit or simulate a quiz retake (e.g. for Quiz 3)
 */
export const submitQuizRetake = (quizId = 'q3', score = 94, courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();
  const current = getProgressData(activeCourse);
  const idStr = String(quizId);

  const updatedExams = (current.exams || []).map((exam) => {
    if (exam.id === idStr || exam.name?.includes(idStr)) {
      const nextAttempts = (exam.attempts || 0) + 1;
      const best = Math.max(score, exam.scoreVal || 0);
      const isPassed = best >= 70;
      return {
        ...exam,
        highestScore: `${best}%`,
        scoreVal: best,
        attempts: nextAttempts,
        attemptsText: `${nextAttempts} Attempts`,
        status: isPassed ? 'passed' : 'needs_retake',
        statusText: isPassed ? 'Passed' : 'Needs Retake',
        actionText: isPassed ? 'View Answers' : 'Retake Quiz',
      };
    }
    return exam;
  });

  const updated = generateCourseProgressData(activeCourse, {
    ...current,
    exams: updatedExams,
  });

  saveProgressData(updated, activeCourse);
  return updated;
};

/**
 * Reset a quiz back to unattempted
 */
export const resetQuizRetake = (quizId = 'q3', courseId = null) => {
  const activeCourse = courseId || getActiveCourseId();
  const current = getProgressData(activeCourse);
  const idStr = String(quizId);

  const updatedExams = (current.exams || []).map((exam) => {
    if (exam.id === idStr || exam.name?.includes(idStr)) {
      return emptyExam(exam.id, exam.name || exam.title, exam.category);
    }
    return exam;
  });

  const updated = generateCourseProgressData(activeCourse, {
    ...current,
    exams: updatedExams,
  });

  saveProgressData(updated, activeCourse);
  return updated;
};

/**
 * React hook to reactively subscribe to progress data updates
 */
export const useProgress = (initialOverride = null, courseIdOverride = null) => {
  const activeCourse = courseIdOverride || getActiveCourseId();
  const [data, setData] = useState(() => initialOverride || getProgressData(activeCourse));

  useEffect(() => {
    if (initialOverride) {
      setData(initialOverride);
      return;
    }

    const handleUpdate = () => {
      const currentCourse = courseIdOverride || getActiveCourseId();
      setData(getProgressData(currentCourse));
    };

    window.addEventListener(EVENT_NAME, handleUpdate);
    window.addEventListener('storage', handleUpdate);

    // Initial sync
    handleUpdate();

    return () => {
      window.removeEventListener(EVENT_NAME, handleUpdate);
      window.removeEventListener('storage', handleUpdate);
    };
  }, [initialOverride, courseIdOverride]);

  const setWatched = useCallback(
    (id) => {
      const currentCourse = courseIdOverride || getActiveCourseId();
      return markLectureWatched(id, currentCourse);
    },
    [courseIdOverride]
  );

  const toggleWatched = useCallback(
    (id) => {
      const currentCourse = courseIdOverride || getActiveCourseId();
      return toggleLectureWatched(id, currentCourse);
    },
    [courseIdOverride]
  );

  const toggleTopic = useCallback(
    (sectionId, topicId) => {
      const currentCourse = courseIdOverride || getActiveCourseId();
      return toggleTopicStatus(sectionId, topicId, currentCourse);
    },
    [courseIdOverride]
  );

  const setTopicCompleted = useCallback(
    (sectionId, topicId) => {
      const currentCourse = courseIdOverride || getActiveCourseId();
      return markTopicCompleted(sectionId, topicId, currentCourse);
    },
    [courseIdOverride]
  );

  const setLectureDoneCb = useCallback(
    (id, done) => setLectureDone(id, done, courseIdOverride || getActiveCourseId()),
    [courseIdOverride]
  );

  const startLecture = useCallback(
    (id) => markLectureStarted(id, courseIdOverride || getActiveCourseId()),
    [courseIdOverride]
  );

  const setSectionDoneCb = useCallback(
    (id, done) => setSectionDone(id, done, courseIdOverride || getActiveCourseId()),
    [courseIdOverride]
  );

  const retakeQuiz = useCallback(
    (quizId, score) => {
      const currentCourse = courseIdOverride || getActiveCourseId();
      return submitQuizRetake(quizId, score, currentCourse);
    },
    [courseIdOverride]
  );

  const resetQuiz = useCallback(
    (quizId) => {
      const currentCourse = courseIdOverride || getActiveCourseId();
      return resetQuizRetake(quizId, currentCourse);
    },
    [courseIdOverride]
  );

  return {
    progressData: data,
    markLectureWatched: setWatched,
    toggleLectureWatched: toggleWatched,
    setLectureDone: setLectureDoneCb,
    markLectureStarted: startLecture,
    setSectionDone: setSectionDoneCb,
    toggleTopicStatus: toggleTopic,
    markTopicCompleted: setTopicCompleted,
    submitQuizRetake: retakeQuiz,
    resetQuizRetake: resetQuiz,
  };
};
