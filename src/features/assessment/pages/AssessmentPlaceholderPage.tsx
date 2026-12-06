import { useParams } from 'react-router-dom';

/** Placeholder mounted at /exams/:examId only when VITE_ENABLE_ASSESSMENT_ENGINE=true. Replace with the real runner. */
export default function AssessmentPlaceholderPage() {
  const { examId } = useParams();
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
      Assessment Engine placeholder for <code>{examId}</code>. See <code>docs/ASSESSMENT_ENGINE.md</code>.
    </div>
  );
}
