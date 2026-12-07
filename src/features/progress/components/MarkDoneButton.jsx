import React from 'react';
import { Check } from 'lucide-react';
import { useCourse } from '../../courses/context/CourseContext';
import { useProgress, isSectionDone } from '../services/progressService';

/**
 * Whether a lecture/section is done for the signed-in user in the active course.
 */
export const useIsDone = (kind, id) => {
  const { courseId } = useCourse();
  const { progressData } = useProgress(null, courseId);
  const idStr = String(id);
  if (kind === 'lecture') {
    const lec = progressData.lectures?.find((l) => l.id === idStr);
    return lec?.status === 'watched';
  }
  return isSectionDone(progressData.sections?.find((s) => s.id === idStr));
};

/**
 * "Mark as done" toggle for a lecture or section. Click again to undo.
 * @param {'lecture' | 'section'} kind
 */
export const MarkDoneButton = ({ kind, id, className = '' }) => {
  const { courseId } = useCourse();
  const { setLectureDone, setSectionDone } = useProgress(null, courseId);
  const done = useIsDone(kind, id);

  const toggle = () =>
    kind === 'lecture' ? setLectureDone(id, !done) : setSectionDone(id, !done);

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={done}
      title={done ? 'Click to undo' : `Mark this ${kind} as done`}
      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs ${
        done
          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
          : 'bg-[#EFF7CD] text-[#15313C] border border-[#dceca2] hover:bg-[#e6f3b7]'
      } ${className}`}
    >
      {done ? (
        <>
          <Check className="w-3.5 h-3.5 stroke-[2.75] text-[#15803d]" />
          <span className="font-bold text-[#15803d]">Done</span>
        </>
      ) : (
        <span>Mark as done</span>
      )}
    </button>
  );
};

/** Small "Done" pill for list cards. Renders nothing when not done. */
export const DoneBadge = ({ kind, id }) => {
  const done = useIsDone(kind, id);
  if (!done) return null;
  return (
    <span className="px-3 py-0.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 bg-emerald-50 border border-emerald-200 text-emerald-700">
      <Check className="w-3 h-3 stroke-[2.75]" />
      Done
    </span>
  );
};

export default MarkDoneButton;
