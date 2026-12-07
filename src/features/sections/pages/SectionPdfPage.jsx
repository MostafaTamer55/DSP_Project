import React, { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { getSectionById } from '../data/mockSections';
import { MarkDoneButton } from '../../progress/components/MarkDoneButton';
import { useCourse } from '../../courses/context/CourseContext';
import {
  ArrowLeft,
  Download,
  Check,
} from 'lucide-react';

/**
 * SectionPdfPage Component
 * Exact match to user screenshot for Section PDF viewer (media_1792953632479.png):
 * - Breadcrumbs: Sections / Section 01 / PDF
 * - Floating PDF Toolbar:
 *   - "Back to section" pill button
 *   - "Section 01 · Section title" with "PDF" pill badge & "Section PDF" subtitle
 *   - Pagination controls (< 1/N >)
 *   - Zoom controls (- 100% +)
 *   - Download button (#CCEB74 lime)
 * - Large elevated rounded viewer card with "● PDF viewer area" badge
 * - Document sheet skeleton with headers, paragraphs, and central diagram placeholder
 * - 100% pure frontend, ready for data team integration later without backend dependencies
 */
export const SectionPdfPage = () => {
  const { sectionId = '1' } = useParams();
  const currentId = parseInt(sectionId, 10) || 1;

  const [downloadSuccess, setDownloadSuccess] = useState(false);

  const { courseId } = useCourse();
  const section = getSectionById(currentId, courseId);
  const sectionNumberStr = section.number || `Section ${currentId.toString().padStart(2, '0')}`;

  const handleDownload = () => {
    setDownloadSuccess(true);
    if (section.pdfDriveId) {
      window.open(`https://drive.google.com/uc?export=download&id=${section.pdfDriveId}`, '_blank');
    }
    setTimeout(() => setDownloadSuccess(false), 2500);
  };

  return (
    <div className="space-y-5 pb-16 select-none">
      {/* 1. BREADCRUMBS */}
      <nav className="flex items-center gap-2 text-xs font-medium text-[#6B8089] pt-1">
        <Link to="/sections" className="hover:text-[#15313C] transition-colors">
          Sections
        </Link>
        <span>/</span>
        <Link to={`/sections/${currentId}`} className="hover:text-[#15313C] transition-colors">
          {sectionNumberStr}
        </Link>
        <span>/</span>
        <span className="font-bold text-[#15313C]">PDF</span>
      </nav>

      {/* 2. FLOATING PDF TOOLBAR */}
      <div className="bg-white/95 backdrop-blur-md rounded-2xl sm:rounded-full border border-[#EAF0F2] shadow-[0_8px_30px_rgba(21,49,60,0.04)] py-2.5 px-3.5 sm:px-6 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        {/* Left: Back to Section Button */}
        <Link
          to={`/sections/${currentId}`}
          className="inline-flex items-center gap-2 px-5 py-2 rounded-full border border-[#D7E0E3] bg-white hover:bg-slate-50 text-xs font-bold text-[#15313C] transition-colors shadow-2xs shrink-0"
        >
          <ArrowLeft className="w-4 h-4 stroke-[2]" />
          <span>Back to section</span>
        </Link>

        {/* Center-Left: Section Title & PDF Pill Badge */}
        <div className="flex flex-col justify-center min-w-0 mr-auto sm:ml-2">
          <div className="flex items-center gap-2">
            <h2 className="text-xs sm:text-sm font-bold text-[#15313C] truncate">
              {sectionNumberStr} · {section.title}
            </h2>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-semibold bg-[#F5F8F9] border border-[#D7E0E3] text-[#15313C]">
              PDF
            </span>
          </div>
          <p className="text-[11px] text-[#6B8089]">Section PDF</p>
        </div>

        {/* Right Controls: Download */}
        <div className="flex items-center gap-2 sm:gap-3.5 shrink-0">
          <MarkDoneButton kind="section" id={currentId} />
          {/* Download Button */}
          <button
            type="button"
            onClick={handleDownload}
            className="bg-[#CCEB74] hover:bg-[#bfee50] active:scale-95 text-[#15313C] font-bold text-xs py-2 px-4 sm:px-5 rounded-full inline-flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer ml-1"
          >
            {downloadSuccess ? (
              <>
                <Check className="w-3.5 h-3.5 stroke-[2.5] text-emerald-800" />
                <span>Downloaded</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5 stroke-[2.25]" />
                <span>Download</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* 3. PDF VIEWER MAIN DISPLAY AREA */}
      <div className="w-full bg-white/70 backdrop-blur-sm rounded-[32px] sm:rounded-[36px] border border-[#EAF0F2] shadow-[0_15px_45px_rgba(21,49,60,0.035)] p-6 sm:p-10 min-h-[760px] relative overflow-hidden flex flex-col items-center">
        {/* Top-Left Badge: PDF viewer area */}
        <div className="self-start mb-6 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#DCE8ED]/70 border border-[#D0DFE5] text-[11px] font-medium text-[#2F5968] shadow-2xs">
          <span className="w-1.5 h-1.5 rounded-full bg-[#2F5968]" />
          <span>PDF viewer area</span>
        </div>

        {section.pdfDriveId ? (
          <div className="w-full max-w-4xl bg-white rounded-2xl shadow-md border border-[#EAF0F2] overflow-hidden" style={{ minHeight: '740px' }}>
            <iframe
              src={`https://drive.google.com/file/d/${section.pdfDriveId}/preview`}
              title={`${sectionNumberStr} PDF`}
              className="w-full h-[740px] border-0"
              allow="autoplay"
            />
          </div>
        ) : (
          <div
            className="w-full max-w-[580px] sm:max-w-[620px] bg-white rounded-2xl shadow-[0_10px_35px_rgba(0,0,0,0.05)] border border-[#EAF0F2] p-8 sm:p-14 min-h-[720px] transition-transform duration-200 select-none text-center"
          >
            <div className="py-20">
              <p className="text-base font-bold text-[#15313C] mb-2">{section.title}</p>
              <p className="text-xs text-[#6B8089] mb-6">{section.description}</p>
              <a
                href={section.driveFolderUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-5 py-2.5 rounded-full bg-[#15313C] text-white text-xs font-semibold inline-flex items-center gap-2"
              >
                Open Section Materials on Google Drive ↗
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SectionPdfPage;
