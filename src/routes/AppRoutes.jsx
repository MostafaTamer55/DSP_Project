import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';

// Route Guards
import ProtectedRoute from './ProtectedRoute';

// Layouts
import AppLayout from '../layouts/AppLayout';
import AuthLayout from '../layouts/AuthLayout';
import ExamLayout from '../layouts/ExamLayout';

// Auth Pages (Figma 04)
import LoginPage from '../features/auth/pages/LoginPage';
import SignupPage from '../features/auth/pages/SignupPage';
import ForgotPasswordPage from '../features/auth/pages/ForgotPasswordPage';
import ResetPasswordPage from '../features/auth/pages/ResetPasswordPage';

// Dashboard (Figma 05)
import DashboardPage from '../features/dashboard/pages/DashboardPage';

// Lectures (Figma 06)
import LecturesListPage from '../features/lectures/pages/LecturesListPage';
import LecturePlayerPage from '../features/lectures/pages/LecturePlayerPage';
import LectureVideoPage from '../features/lectures/pages/LectureVideoPage';
import LecturePdfPage from '../features/lectures/pages/LecturePdfPage';

// Sections (Figma 07)
import SectionsListPage from '../features/sections/pages/SectionsListPage';
import SectionDetailPage from '../features/sections/pages/SectionDetailPage';
import SectionPdfPage from '../features/sections/pages/SectionPdfPage';
import SectionVideoPage from '../features/sections/pages/SectionVideoPage';

// Exam Bank (Figma 08)
import ExamBankPage from '../features/exams/pages/ExamBankPage';
import QuestionsByLecturePage from '../features/exams/pages/QuestionsByLecturePage';
import QuestionPdfPage from '../features/exams/pages/QuestionPdfPage';
import PastExamsPage from '../features/exams/pages/PastExamsPage';
import PastExamPdfPage from '../features/exams/pages/PastExamPdfPage';
import PdfViewerPage from '../features/exams/pages/PdfViewerPage';
import ExamRunnerPage from '../features/exams/pages/ExamRunnerPage';
import ExamResultsPage from '../features/exams/pages/ExamResultsPage';
import { ASSESSMENT_ENGINE_ENABLED, AssessmentPlaceholderPage, AssessmentPage } from '../features/assessment';

// Progress (Figma 09)
import ProgressPage from '../features/progress/pages/ProgressPage';

// Profile & Settings (Figma 10)
import ProfilePage from '../features/settings/pages/ProfilePage';
import SettingsPage from '../features/settings/pages/SettingsPage';

// 404
import NotFoundPage from '../pages/NotFoundPage';

export const AppRoutes = () => {
  return (
    <Routes>
      {/* Root redirect to Login */}
      <Route path="/" element={<Navigate to="/login" replace />} />

      {/* 1. Public Authentication Routes (Figma Page 04) */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/verify-otp" element={<Navigate to="/forgot-password" replace />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
      </Route>

      {/* 2. Protected Application Routes (Restricted to Authenticated Users) */}
      <Route element={<ProtectedRoute />}>
        {/* Main Application Layout (Figma Pages 05–10) */}
        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<DashboardPage />} />

          {/* Lectures */}
          <Route path="/lectures" element={<LecturesListPage />} />
          <Route path="/lectures/:lectureId" element={<LecturePlayerPage />} />
          <Route path="/lectures/:lectureId/video" element={<LectureVideoPage />} />
          <Route path="/lectures/:lectureId/pdf" element={<LecturePdfPage />} />

          {/* Practical Sections */}
          <Route path="/sections" element={<SectionsListPage />} />
          <Route path="/sections/:sectionId" element={<SectionDetailPage />} />
          <Route path="/sections/:sectionId/pdf" element={<SectionPdfPage />} />
          <Route path="/sections/:sectionId/video" element={<SectionVideoPage />} />

          {/* Exam Bank & Review */}
          <Route path="/exam-bank" element={<ExamBankPage />} />
          <Route path="/exam-bank/questions/by-lecture" element={<QuestionsByLecturePage />} />
          <Route path="/exam-bank/past-exams/:state" element={<PastExamsPage />} />
          <Route path="/exam-bank/pdf-viewer/:variant/:fileId" element={<PdfViewerPage />} />
          <Route path="/exams" element={<Navigate to="/exam-bank" replace />} />
          <Route path="/exams/questions" element={<QuestionsByLecturePage />} />
          <Route path="/exams/questions/:lectureId/:fileId" element={<QuestionPdfPage />} />
          <Route path="/exams/past-exams" element={<PastExamsPage />} />
          <Route path="/exams/past-exams/:examId" element={<PastExamPdfPage />} />
          <Route path="/exams/:examId/results" element={<ExamResultsPage />} />
          <Route path="/assessment" element={<AssessmentPage />} />
          {/* Assessment Engine (off by default; set VITE_ENABLE_ASSESSMENT_ENGINE=true) */}
          {ASSESSMENT_ENGINE_ENABLED && <Route path="/exams/:examId" element={<AssessmentPlaceholderPage />} />}

          {/* Progress & Analytics */}
          <Route path="/progress" element={<ProgressPage />} />
          <Route path="/progress/sections" element={<Navigate to="/progress?view=sections" replace />} />
          <Route path="/progress/lectures" element={<Navigate to="/progress?view=lectures" replace />} />
          <Route path="/progress/exams" element={<Navigate to="/progress?view=exams" replace />} />
          <Route path="/progress/quiz-retake" element={<Navigate to="/progress?view=quiz-retake" replace />} />

          {/* Profile & Settings */}
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/change-password" element={<SettingsPage />} />
        </Route>

        {/* Distraction-Free Exam Runner (Figma Page 08 Full-Screen Assessment) */}
        <Route element={<ExamLayout />}>
          <Route path="/exams/:examId" element={<ExamRunnerPage />} />
        </Route>
      </Route>

      {/* 3. Fallback 404 Route */}
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
};

export default AppRoutes;
