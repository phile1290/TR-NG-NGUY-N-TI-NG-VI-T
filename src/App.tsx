/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Edit3,
  FileText,
  FileUp,
  Loader2,
  Play,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ApiKeySettingsModal } from './components/ApiKeySettingsModal';
import { ExamRoomView } from './components/ExamRoomView';
import { ResultReviewView } from './components/ResultReviewView';
import { StudioView } from './components/StudioView';
import { ExamSet, Question, UserAnswersMap } from './types';
import {
  buildApiHeaders,
  deleteExamFromDB,
  evaluateQuestionAnswer,
  exportExamToJsonFile,
  getAllExamsFromDB,
  getSavedGeminiApiKey,
  purgeLegacySampleExamsFromDB,
  saveExamToDB,
  saveGeminiApiKey,
} from './utils/dbAndSampleExam';
import {
  checkQuestionNeedsCompletion,
  compressImageForVisionAPI,
  hydrateQuestionImagesFromPage,
  mergeCompletedQuestion,
  mergeQuestionsAcrossPages,
  questionMissingReferencedImage,
  readImageFileToDataUrl,
  renderPdfToHighResPages,
} from './utils/pdfAndCrop';
import { enterBrowserFullscreen, exitBrowserFullscreen } from './utils/fullscreen';
import { runFullVerificationPipeline } from './utils/verifyPipeline';

type AppScreen = 'dashboard' | 'studio' | 'exam' | 'result';

interface ToastItem {
  id: number;
  message: string;
  type: 'success' | 'warning' | 'error';
}

export default function App() {
  const [screen, setScreen] = useState<AppScreen>('dashboard');
  const [exams, setExams] = useState<ExamSet[]>([]);
  const [isLoadingDB, setIsLoadingDB] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Saved Gemini API Key & Settings Modal state
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [activeExam, setActiveExam] = useState<ExamSet | null>(null);
  const [examFilterQuestionIds, setExamFilterQuestionIds] = useState<string[] | null>(null);
  const [lastAnswers, setLastAnswers] = useState<UserAnswersMap>({});
  const [lastElapsedSeconds, setLastElapsedSeconds] = useState(0);

  // PDF / Images Digitization Progress State
  const [isScanning, setIsScanning] = useState(false);
  const [scanStageText, setScanStageText] = useState('');
  const [scanProgress, setScanProgress] = useState(0);

  // Custom Modals & Toasts (No browser alert/confirm/prompt)
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [zoomModal, setZoomModal] = useState<{ src: string; title?: string } | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [deleteTargetExam, setDeleteTargetExam] = useState<ExamSet | null>(null);

  const openZoomModal = (src: string, title?: string) => {
    setZoomScale(1);
    setZoomModal({ src, title });
  };

  const startExamInFullscreen = (exam: ExamSet, filterIds: string[] | null = null) => {
    enterBrowserFullscreen();
    setActiveExam(exam);
    setExamFilterQuestionIds(filterIds);
    setLastAnswers({});
    setScreen('exam');
  };

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = (message: string, type: 'success' | 'warning' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  };

  // Load saved exams + saved Gemini API Key from IndexedDB on startup (and purge any legacy sample exam)
  useEffect(() => {
    async function initDB() {
      setIsLoadingDB(true);
      try {
        await purgeLegacySampleExamsFromDB();
        const [savedKey, list] = await Promise.all([
          getSavedGeminiApiKey(),
          getAllExamsFromDB(),
        ]);
        setGeminiApiKey(savedKey);
        setExams(list);
      } catch (err) {
        console.error('Failed to initialize IndexedDB:', err);
      } finally {
        setIsLoadingDB(false);
      }
    }
    initDB();
  }, []);

  const refreshExamsList = async () => {
    const list = await getAllExamsFromDB();
    setExams(list);
  };

  const handleSaveExam = async (updated: ExamSet) => {
    await saveExamToDB(updated);
    setActiveExam(updated);
    await refreshExamsList();
  };

  const handleSaveApiKey = async (newKey: string) => {
    await saveGeminiApiKey(newKey);
    setGeminiApiKey(newKey);
  };

  const filteredExams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return exams;
    return exams.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.grade.toLowerCase().includes(q)
    );
  }, [exams, searchQuery]);

  // Full Digitization Pipeline: PDF.js (scale: 2.5) / Images -> Gemini Vision OCR -> High-res Crop -> Cross-page Merge -> AI Auto-Complete -> Persist to IndexedDB -> Studio
  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files: File[] = Array.from(fileList);
    e.target.value = '';

    setIsScanning(true);
    setScanProgress(5);
    setScanStageText('Đang khởi tạo bộ kết xuất PDF chuẩn HD sắc nét (tối ưu quota)...');

    try {
      let highResPages: string[] = [];
      const firstFile = files[0];
      const examDefaultTitle = firstFile.name.replace(/\.(pdf|png|jpe?g|webp)$/i, '');

      if (files.length === 1 && firstFile.name.toLowerCase().endsWith('.pdf')) {
        highResPages = await renderPdfToHighResPages(firstFile, (curr, total) => {
          setScanStageText(`Đang kết xuất trang PDF ${curr}/${total} ở độ phân giải HD sắc nét...`);
          setScanProgress(Math.round((curr / total) * 20));
        });
      } else {
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          setScanStageText(`Đang nạp tệp ${i + 1}/${files.length}: ${f.name}...`);
          if (f.name.toLowerCase().endsWith('.pdf')) {
            const pdfPages = await renderPdfToHighResPages(f);
            highResPages.push(...pdfPages);
          } else {
            const imgUrl = await readImageFileToDataUrl(f);
            highResPages.push(imgUrl);
          }
          setScanProgress(Math.round(((i + 1) / files.length) * 20));
        }
      }

      if (highResPages.length === 0) {
        throw new Error('Không đọc được trang nào từ tệp đã tải lên.');
      }

      const apiHeaders = buildApiHeaders(geminiApiKey);

      // Phase 2: Page-by-page Gemini Vision OCR (gemini-3-flash-preview) + HD Precision Bounding Box Cropping
      const rawHydratedQuestions: (Question & { isContinuationOfPrevPage?: boolean })[] = [];
      let prevPageTailContext = '';

      for (let pIdx = 0; pIdx < highResPages.length; pIdx++) {
        const pageDataUrl = highResPages[pIdx];
        setScanStageText(
          `Gemini 3 Flash Preview đang đọc văn bản & cắt hình minh họa HD trang ${pIdx + 1}/${highResPages.length}...`
        );
        setScanProgress(20 + Math.round(((pIdx + 0.5) / highResPages.length) * 40));

        const compressedBase64 = await compressImageForVisionAPI(pageDataUrl, 1280, 0.85);
        const ocrRes = await fetch('/api/ocr-page', {
          method: 'POST',
          headers: apiHeaders,
          body: JSON.stringify({
            imageBase64: compressedBase64,
            mimeType: 'image/jpeg',
            pageIndex: pIdx,
            totalPages: highResPages.length,
            previousQuestionsContext: prevPageTailContext,
          }),
        });

        const rawResText = await ocrRes.text();
        let ocrData: any = {};
        try {
          ocrData = JSON.parse(rawResText);
        } catch {
          ocrData = { error: `Máy chủ trả về phản hồi không hợp lệ (HTTP ${ocrRes.status}).` };
        }
        if (!ocrRes.ok) {
          const errMsg = ocrData.error || `Lỗi khi phân tích trang ${pIdx + 1}`;
          if (/API Key|API_KEY|Cài đặt|Quota|429/i.test(errMsg)) {
            setSettingsOpen(true);
          }
          throw new Error(errMsg);
        }

        const pageRawQs = Array.isArray(ocrData.questions) ? ocrData.questions : [];
        for (let qIdx = 0; qIdx < pageRawQs.length; qIdx++) {
          const rawQ = pageRawQs[qIdx];
          const hydrated = await hydrateQuestionImagesFromPage(
            rawQ,
            pageDataUrl,
            pIdx,
            rawHydratedQuestions.length + 1
          );
          rawHydratedQuestions.push({
            ...hydrated,
            isContinuationOfPrevPage: Boolean(rawQ.isContinuationOfPrevPage),
          });
        }

        if (pageRawQs.length > 0) {
          const tail = pageRawQs.slice(-2).map((q: any) => ({
            questionNumber: q.questionNumber,
            type: q.type,
            prompt: q.prompt,
            subPrompt: q.subPrompt,
            sentence: q.sentence,
          }));
          prevPageTailContext = JSON.stringify(tail);
        }

        // Gentle pacing between pages to prevent RPM quota burst on Gemini API
        if (pIdx < highResPages.length - 1) {
          await new Promise((r) => setTimeout(r, 300));
        }
      }

      if (rawHydratedQuestions.length === 0) {
        throw new Error('Không tìm thấy câu hỏi nào trong tài liệu đã tải lên.');
      }

      // Phase 3: Cross-Page Intelligent Question Merger
      setScanStageText('Đang gộp thông minh các câu xuyên trang và đồng bộ menu xổ xuống...');
      setScanProgress(64);
      let mergedQuestions = mergeQuestionsAcrossPages(rawHydratedQuestions);

      // Phase 4: Comprehensive Quality Audit & AI Auto-Completion (chunked by 10 to conserve quota)
      const incompleteQuestions = mergedQuestions.filter((q) => checkQuestionNeedsCompletion(q).incomplete);

      if (incompleteQuestions.length > 0) {
        const completedMap = new Map<string, any>();
        const chunkSize = 10;
        const totalChunks = Math.ceil(incompleteQuestions.length / chunkSize);

        for (let c = 0; c < totalChunks; c++) {
          setScanStageText(
            `Đang xây dựng hoàn thiện ${incompleteQuestions.length} câu hỏi chưa đầy đủ (đợt ${c + 1}/${totalChunks})...`
          );
          setScanProgress(66 + Math.round(((c + 1) / totalChunks) * 12));

          const chunk = incompleteQuestions.slice(c * chunkSize, (c + 1) * chunkSize).map((q) => ({
            id: q.id,
            questionNumber: q.questionNumber,
            type: q.type,
            prompt: q.prompt,
            subPrompt: q.subPrompt,
            sentence: q.sentence,
            options: q.options?.map((o) => ({ id: o.id, text: o.text, label: o.label })),
            correctAnswer: q.correctAnswer,
            blanks: q.blanks,
            bank: q.bank,
            dropdowns: q.dropdowns,
            pairs: q.pairs?.map((p) => ({
              id: p.id,
              leftText: p.leftText,
              leftLabel: p.leftLabel,
              rightText: p.rightText,
              rightLabel: p.rightLabel,
            })),
            orderItems: q.orderItems?.map((it) => ({ id: it.id, text: it.text, label: it.label })),
            groups: q.groups,
            explanation: q.explanation,
          }));

          try {
            const compRes = await fetch('/api/complete-questions', {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify({ questions: chunk }),
            });

            if (compRes.ok) {
              const compData = await compRes.json();
              (compData.completedQuestions || []).forEach((cq: any) => {
                if (cq && cq.id) completedMap.set(cq.id, cq);
              });
            }
          } catch (compErr) {
            console.warn('Auto-completion batch warning:', compErr);
          }
        }

        mergedQuestions = mergedQuestions.map((origQ) => {
          const completed = completedMap.get(origQ.id);
          return completed ? mergeCompletedQuestion(origQ, completed) : origQ;
        });
      }

      // Phase 5: Auto-generate fallback SVG illustration ONLY for questions that reference a picture
      // in their prompt yet have zero cropped image from the original PDF (capped at 4 per scan)
      const missingVisualQs = mergedQuestions
        .filter((q) => questionMissingReferencedImage(q))
        .slice(0, 4);

      if (missingVisualQs.length > 0) {
        setScanStageText(
          `Đang dựng bổ sung hình minh họa cho ${missingVisualQs.length} câu bị khuyết ảnh trong file gốc...`
        );
        setScanProgress(82);

        for (const mvq of missingVisualQs) {
          try {
            const imgRes = await fetch('/api/generate-illustration', {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify({
                prompt: mvq.prompt,
                subPrompt: mvq.subPrompt,
              }),
            });
            if (imgRes.ok) {
              const imgData = await imgRes.json();
              if (imgData.imageDataUrl) {
                mergedQuestions = mergedQuestions.map((q) =>
                  q.id === mvq.id
                    ? {
                        ...q,
                        mainImage: imgData.imageDataUrl,
                        aiCompleted: true,
                        aiCompletionNote: q.aiCompletionNote
                          ? `${q.aiCompletionNote}; AI đã vẽ bổ sung hình minh họa do file gốc bị thiếu ảnh.`
                          : 'AI đã vẽ bổ sung hình minh họa sát đề do file gốc bị khuyết hình.',
                      }
                    : q
                );
              }
            }
          } catch (drawErr) {
            console.warn('Auto-illustration fallback warning:', drawErr);
          }
        }
      }

      // Phase 6: 3-Layer Independent Answer Verification (HD Zoom Visual AI + Deep Text AI + Deterministic Vietnamese Phonetics)
      setScanStageText('Đang kiểm chứng độc lập 3 lớp (ảnh HD cận cảnh + suy luận sâu + ngữ âm tiếng Việt)...');
      setScanProgress(85);
      const verificationResult = await runFullVerificationPipeline({
        questions: mergedQuestions,
        geminiApiKey,
        onProgress: (msg, pct) => {
          setScanStageText(msg);
          setScanProgress(85 + Math.round((pct / 100) * 14));
        },
      });
      mergedQuestions = verificationResult.questions;

      setScanProgress(100);
      const newExam: ExamSet = {
        id: `exam_${Date.now()}`,
        title: examDefaultTitle || `Đề luyện thi Trạng Nguyên (${new Date().toLocaleDateString('vi-VN')})`,
        grade: 'Lớp 1',
        durationMinutes: 30,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        questions: mergedQuestions,
        pdfPages: highResPages,
        attemptsCount: 0,
      };

      // Immediately persist uploaded exam to IndexedDB for future sessions
      await saveExamToDB(newExam);
      await refreshExamsList();
      setActiveExam(newExam);
      setScreen('studio');
      const fixedNote =
        verificationResult.correctedCount > 0
          ? ` Đã tự động chuẩn hóa ${verificationResult.correctedCount} đáp án!`
          : '';
      showToast(
        `Đã số hóa HD & lưu vĩnh viễn "${newExam.title}" (${mergedQuestions.length} câu từ ${highResPages.length} trang)!${fixedNote}`,
        'success'
      );
    } catch (error: any) {
      const msg = error?.message || 'Có lỗi xảy ra khi số hóa đề thi.';
      showToast(msg, 'error');
    } finally {
      setIsScanning(false);
      setScanProgress(0);
      setScanStageText('');
    }
  };

  // JSON Import handler
  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ExamSet;
      if (!parsed || !Array.isArray(parsed.questions) || parsed.questions.length === 0) {
        throw new Error('Tệp JSON không đúng định dạng bộ đề Trạng Nguyên AI Studio.');
      }
      const imported: ExamSet = {
        ...parsed,
        id: `exam_import_${Date.now()}`,
        isSample: false,
        updatedAt: Date.now(),
        pdfPages: Array.isArray(parsed.pdfPages) ? parsed.pdfPages : [],
      };
      await saveExamToDB(imported);
      await refreshExamsList();
      showToast(`Đã nhập & lưu vĩnh viễn bộ đề "${imported.title}" (${imported.questions.length} câu)!`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Không thể nhập tệp JSON.', 'error');
    }
  };

  // Record practice attempt score back to IndexedDB so users see progress on future visits
  const handleFinishExamAndRecord = async (answers: UserAnswersMap, elapsedSec: number) => {
    exitBrowserFullscreen();
    setLastAnswers(answers);
    setLastElapsedSeconds(elapsedSec);
    setScreen('result');

    if (activeExam && !examFilterQuestionIds) {
      const correctCount = activeExam.questions.filter(
        (q) => evaluateQuestionAnswer(q, answers[q.id]) === 'correct'
      ).length;
      const score = correctCount * 10;
      const maxScore = activeExam.questions.length * 10;
      const updatedExam: ExamSet = {
        ...activeExam,
        attemptsCount: (activeExam.attemptsCount || 0) + 1,
        bestScore: Math.max(activeExam.bestScore || 0, score),
        maxScore,
        lastPlayedAt: Date.now(),
      };
      try {
        await saveExamToDB(updatedExam);
        setActiveExam(updatedExam);
        await refreshExamsList();
      } catch (err) {
        console.warn('Could not persist score history:', err);
      }
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FFFDF5] text-slate-800">
      {/* Top Bar Contract: Hidden in Full-Screen Exam Mode so Game occupies 100% viewport */}
      {screen !== 'exam' && (
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-emerald-200/80 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-6">
        {/* Zone 1: Single-line Brand Title */}
        <button
          type="button"
          onClick={() => setScreen('dashboard')}
          className="font-display font-extrabold text-xl sm:text-2xl text-emerald-800 tracking-tight whitespace-nowrap shrink-0 cursor-pointer"
        >
          Trạng Nguyên AI Studio
        </button>

        {/* Zone 2: Concise single-line text navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-bold text-slate-600">
          <button
            type="button"
            onClick={() => setScreen('dashboard')}
            className={`hover:text-emerald-800 transition-colors whitespace-nowrap shrink-0 ${
              screen === 'dashboard' ? 'text-emerald-800 underline decoration-2 underline-offset-4' : ''
            }`}
          >
            Kho Đề Thi
          </button>
          <button
            type="button"
            onClick={() => {
              const target = activeExam || exams[0];
              if (target) {
                setActiveExam(target);
                setScreen('studio');
              } else {
                showToast('Kho đề đang trống. Hãy tải lên file PDF hoặc nhập đề JSON trước nhé!', 'warning');
              }
            }}
            className={`hover:text-emerald-800 transition-colors whitespace-nowrap shrink-0 ${
              screen === 'studio' ? 'text-emerald-800 underline decoration-2 underline-offset-4' : ''
            }`}
          >
            Phòng Duyệt Đề
          </button>
          <button
            type="button"
            onClick={() => jsonInputRef.current?.click()}
            className="hover:text-emerald-800 transition-colors whitespace-nowrap shrink-0"
          >
            Nhập Đề JSON
          </button>
        </nav>

        {/* Zone 3: Settings Gear Icon + Primary Upload Action */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="Cài đặt Gemini API Key (tự động lưu cho các lần sau)"
            aria-label="Cài đặt Gemini API Key"
            className={`p-2.5 rounded-2xl border-2 transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              geminiApiKey
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
            }`}
          >
            <Settings className="w-5 h-5" />
            <span className="hidden sm:inline font-display font-bold text-xs">
              Cài đặt
            </span>
          </button>

          <button
            type="button"
            onClick={() => pdfInputRef.current?.click()}
            disabled={isScanning}
            className="btn-3d-emerald px-4 py-2.5 rounded-2xl font-display font-bold text-xs sm:text-sm text-white flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <FileUp className="w-4 h-4" />
            <span>Tải Đề PDF / Ảnh</span>
          </button>
        </div>
      </header>
      )}

      {/* Hidden File Inputs */}
      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf,image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={handleFilesSelected}
      />
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportJson}
      />

      {/* Main Content Area by Active Screen */}
      <main className="flex-1">
        {screen === 'dashboard' && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-10">
            {/* Hero Upload & Digitization Banner */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-7 bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-900 text-white rounded-3xl p-6 sm:p-8 flex flex-col justify-between gap-6 shadow-lg border-2 border-emerald-700">
                <div className="space-y-4">
                  <div className="text-xs font-bold text-amber-300 tracking-wide">
                    TRÒ CHƠI LUYỆN THI TIẾNG VIỆT TIỂU HỌC TỪ FILE PDF CHUẨN 100%
                  </div>
                  <h1
                    style={{ textWrap: 'balance' }}
                    className="font-display font-extrabold text-3xl sm:text-4xl text-white leading-tight"
                  >
                    Số Hóa Mọi Đề Thi PDF Thành Trò Chơi Trạng Nguyên Tiếng Việt
                  </h1>
                  <p className="text-emerald-100 font-semibold text-base leading-relaxed max-w-2xl">
                    Đọc chính xác 100% dấu thanh tiếng Việt, cắt khít hình ảnh minh họa từ file gốc, tự động hoàn thiện câu hỏi bị thiếu dữ kiện, lưu trữ vĩnh viễn toàn bộ đề đã tải lên và tích hợp công cụ rèn sự tập trung "Mật mã 1-2-3" & "Thổi nến 10 giây".
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => pdfInputRef.current?.click()}
                    disabled={isScanning}
                    className="btn-3d-amber px-6 py-3.5 rounded-2xl font-display font-extrabold text-base text-amber-950 flex items-center gap-2 whitespace-nowrap"
                  >
                    <Upload className="w-5 h-5" />
                    <span>Tải Lên File PDF Hoặc Ảnh Chụp Đề Thi</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => jsonInputRef.current?.click()}
                    className="btn-3d-white px-5 py-3.5 rounded-2xl font-display font-extrabold text-base text-emerald-900 flex items-center gap-2 whitespace-nowrap"
                  >
                    <FileUp className="w-5 h-5 text-emerald-700" />
                    <span>Nhập Bộ Đề Đã Lưu (.json)</span>
                  </button>
                </div>
              </div>

              {/* Dropzone Card */}
              <div
                onClick={() => !isScanning && pdfInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (isScanning) return;
                  if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    const fakeEvent = {
                      target: { files: e.dataTransfer.files, value: '' },
                    } as unknown as React.ChangeEvent<HTMLInputElement>;
                    handleFilesSelected(fakeEvent);
                  }
                }}
                className="lg:col-span-5 bg-white rounded-3xl border-3 border-dashed border-amber-400 hover:border-emerald-600 p-6 sm:p-8 flex flex-col items-center justify-center text-center gap-4 cursor-pointer transition-all shadow-sm hover:bg-amber-50/30"
              >
                <div className="w-16 h-16 rounded-3xl bg-amber-100 border-2 border-amber-300 flex items-center justify-center text-amber-700 shadow-xs">
                  <FileText className="w-8 h-8" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="font-display font-extrabold text-xl text-slate-900">
                    Kéo thả file PDF hoặc nhiều ảnh chụp đề thi vào đây
                  </h2>
                  <p className="text-xs sm:text-sm font-semibold text-slate-600">
                    Hỗ trợ PDF văn bản, PDF ghép từ ảnh chụp màn hình và nhiều tệp ảnh (.png, .jpg, .webp). Đề tải lên được tự động lưu vĩnh viễn vào Kho Đề Thi cho các lần luyện tập sau.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-bold text-emerald-800 pt-1">
                  <span>Ảnh cắt gốc HD sắc nét</span>
                  <span>·</span>
                  <span>Gemini 3 Flash Preview</span>
                  <span>·</span>
                  <span>Chơi Toàn màn hình</span>
                </div>
              </div>
            </div>

            {/* Live Scanning Progress Banner */}
            {isScanning && (
              <div className="bg-white rounded-3xl border-2 border-emerald-500 p-6 shadow-lg space-y-4 animate-pop">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Loader2 className="w-6 h-6 text-emerald-600 animate-spin shrink-0" />
                    <div>
                      <h3 className="font-display font-extrabold text-lg text-emerald-950">
                        Đang Số Hóa & Hoàn Thiện Đề Thi Chuẩn 100%...
                      </h3>
                      <p className="text-xs sm:text-sm font-semibold text-slate-600">
                        {scanStageText}
                      </p>
                    </div>
                  </div>
                  <span className="font-display font-extrabold text-xl text-emerald-700 tabular-nums">
                    {scanProgress}%
                  </span>
                </div>
                <div className="w-full h-3.5 bg-emerald-100 rounded-full overflow-hidden p-0.5">
                  <div
                    style={{ width: `${scanProgress}%` }}
                    className="h-full bg-gradient-to-r from-emerald-600 via-teal-500 to-amber-400 rounded-full transition-all duration-300"
                  />
                </div>
              </div>
            )}

            {/* Saved Exam Library (Kho Đề Thi Lưu Trữ Vĩnh Viễn IndexedDB) */}
            <div className="space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <h2 className="font-display font-extrabold text-2xl text-slate-900">
                    Kho Đề Thi Đã Lưu ({exams.length} bộ đề)
                  </h2>
                  <p className="text-xs sm:text-sm font-semibold text-slate-600">
                    Mọi đề thi bạn tải lên đều được lưu tự động và vĩnh viễn trên máy để bé luyện tập lại nhiều lần mà không cần tải lại file PDF.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm bộ đề đã lưu..."
                      className="pl-9 pr-3 py-2 rounded-2xl bg-white border border-slate-300 text-xs font-semibold text-slate-800 focus:outline-none focus:border-emerald-600 w-48 sm:w-56"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => jsonInputRef.current?.click()}
                    className="btn-3d-white px-4 py-2 rounded-2xl font-display font-bold text-xs text-slate-700 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Nhập đề (.json)</span>
                  </button>
                </div>
              </div>

              {isLoadingDB ? (
                <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center">
                  <Loader2 className="w-7 h-7 text-emerald-600 animate-spin mx-auto mb-2" />
                  <p className="font-display font-bold text-slate-600">Đang mở Kho Đề Thi...</p>
                </div>
              ) : exams.length === 0 ? (
                <div className="bg-white rounded-3xl border-2 border-dashed border-emerald-200 p-10 text-center space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 mx-auto">
                    <FileUp className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <p className="font-display font-extrabold text-lg text-slate-900">
                      Kho Đề Thi của bạn hiện chưa có bộ đề nào
                    </p>
                    <p className="text-xs sm:text-sm font-semibold text-slate-600 max-w-lg mx-auto">
                      Hãy tải lên tệp PDF hoặc ảnh chụp đề thi Trạng Nguyên Tiếng Việt của bé. Hệ thống sẽ tự động số hóa chuẩn HD, kiểm chứng đáp án và lưu vĩnh viễn tại đây.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => pdfInputRef.current?.click()}
                      disabled={isScanning}
                      className="btn-3d-emerald px-5 py-2.5 rounded-2xl font-display font-extrabold text-sm text-white flex items-center gap-2 whitespace-nowrap"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Tải Đề PDF / Ảnh Ngay</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => jsonInputRef.current?.click()}
                      className="btn-3d-white px-4 py-2.5 rounded-2xl font-display font-bold text-sm text-slate-700 flex items-center gap-2 whitespace-nowrap"
                    >
                      <FileText className="w-4 h-4 text-emerald-700" />
                      <span>Nhập tệp (.json)</span>
                    </button>
                  </div>
                </div>
              ) : filteredExams.length === 0 ? (
                <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center space-y-2">
                  <p className="font-display font-bold text-lg text-slate-700">
                    Không tìm thấy bộ đề nào khớp với "{searchQuery}".
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {filteredExams.map((item) => {
                    const aiCompletedCount = item.questions.filter((q) => q.aiCompleted).length;
                    const savedDate = new Date(item.createdAt).toLocaleDateString('vi-VN');
                    return (
                      <div
                        key={item.id}
                        className="bg-white rounded-3xl border-2 border-slate-200/90 hover:border-emerald-400 p-5 flex flex-col justify-between gap-5 shadow-xs transition-all"
                      >
                        <div className="space-y-3">
                          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                            <div className="flex items-center gap-1.5">
                              <span className="text-emerald-800">{item.grade}</span>
                              <span>·</span>
                              <span className="tabular-nums">{item.questions.length} câu hỏi</span>
                              <span>·</span>
                              <span className="tabular-nums">{item.durationMinutes} phút</span>
                            </div>
                            <span className="tabular-nums">{savedDate}</span>
                          </div>

                          <h3 className="font-display font-extrabold text-xl text-slate-900 leading-snug">
                            {item.title}
                          </h3>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                            <span className="tabular-nums">{item.pdfPages?.length || 0} trang ảnh gốc</span>
                            {aiCompletedCount > 0 && (
                              <>
                                <span>·</span>
                                <span className="text-amber-800 font-bold tabular-nums">
                                  ✨ {aiCompletedCount} câu AI hoàn thiện
                                </span>
                              </>
                            )}
                            {item.attemptsCount && item.attemptsCount > 0 && (
                              <>
                                <span>·</span>
                                <span className="text-emerald-800 font-bold tabular-nums">
                                  Cao nhất: {item.bestScore}/{item.maxScore || item.questions.length * 10}đ ({item.attemptsCount} lượt)
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="space-y-2.5 pt-3 border-t border-slate-100">
                          <div className="grid grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              onClick={() => startExamInFullscreen(item, null)}
                              className="btn-3d-emerald py-2.5 px-3 rounded-2xl font-display font-extrabold text-sm text-white flex items-center justify-center gap-1.5 whitespace-nowrap"
                            >
                              <Play className="w-4 h-4 fill-current" />
                              <span>Vào Thi Ngay</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setActiveExam(item);
                                setScreen('studio');
                              }}
                              className="btn-3d-amber py-2.5 px-3 rounded-2xl font-display font-bold text-sm text-amber-950 flex items-center justify-center gap-1.5 whitespace-nowrap"
                            >
                              <Edit3 className="w-4 h-4" />
                              <span>Duyệt Studio</span>
                            </button>
                          </div>

                          <div className="flex items-center justify-between pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                exportExamToJsonFile(item);
                                showToast(`Đã xuất tệp JSON cho "${item.title}"!`, 'success');
                              }}
                              className="text-xs font-bold text-slate-600 hover:text-emerald-800 flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-100"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Xuất đề (.json)</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeleteTargetExam(item)}
                              className="text-xs font-bold text-rose-600 hover:text-rose-800 flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-rose-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Xóa đề</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Educational Psychology & 8 Question Types Feature Summary */}
            <div className="bg-white rounded-3xl border border-emerald-200/80 p-6 sm:p-8 grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-2">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-display font-extrabold text-lg">
                  1
                </div>
                <h3 className="font-display font-extrabold text-lg text-slate-900">
                  Mật Mã 1-2-3 & Thổi Nến 10 Giây
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Chống thói quen đọc lướt, bấm vội của trẻ lớp 1 với bộ đếm chờ 3 giây khi chuyển câu và bài tập hít thở thổi nến giúp não bộ tỉnh táo trở lại giữa bài thi.
                </p>
              </div>
              <div className="space-y-2">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center font-display font-extrabold text-lg">
                  2
                </div>
                <h3 className="font-display font-extrabold text-lg text-slate-900">
                  OCR Chuẩn Xác & Cắt Ảnh Từ File Gốc
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Cắt khít từng hình minh họa trực tiếp từ trang PDF gốc độ phân giải cao, tự động gọt viền trắng và hoàn thiện mọi câu hỏi chưa đầy đủ bám sát 100% đề gốc.
                </p>
              </div>
              <div className="space-y-2">
                <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-800 flex items-center justify-center font-display font-extrabold text-lg">
                  3
                </div>
                <h3 className="font-display font-extrabold text-lg text-slate-900">
                  Lưu Vĩnh Viễn & Đối Chiếu 8 Dạng Bài
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Lưu vĩnh viễn toàn bộ đề thi tải lên và Gemini API Key cá nhân trong trình duyệt; sau khi thi đối chiếu chi tiết 100% từng câu kèm nút chỉ làm lại câu sai.
                </p>
              </div>
            </div>
          </div>
        )}

        {screen === 'studio' && activeExam && (
          <StudioView
            exam={activeExam}
            geminiApiKey={geminiApiKey}
            onSaveExam={handleSaveExam}
            onStartExam={(updated) => startExamInFullscreen(updated, null)}
            onBackToDashboard={() => setScreen('dashboard')}
            onZoomImage={(src, title) => openZoomModal(src, title)}
            showToast={showToast}
          />
        )}

        {screen === 'exam' && activeExam && (
          <ExamRoomView
            exam={activeExam}
            questionFilterIds={examFilterQuestionIds}
            onFinishExam={handleFinishExamAndRecord}
            onExitExam={() => {
              exitBrowserFullscreen();
              setScreen('dashboard');
            }}
            onZoomImage={(src, title) => openZoomModal(src, title)}
          />
        )}

        {screen === 'result' && activeExam && (
          <ResultReviewView
            exam={activeExam}
            testedQuestionIds={examFilterQuestionIds}
            answers={lastAnswers}
            elapsedSeconds={lastElapsedSeconds}
            onRetryAll={() => startExamInFullscreen(activeExam, null)}
            onRetryWrongOnly={(wrongIds) => startExamInFullscreen(activeExam, wrongIds)}
            onOpenStudio={() => setScreen('studio')}
            onBackToDashboard={() => setScreen('dashboard')}
            onZoomImage={(src, title) => openZoomModal(src, title)}
          />
        )}
      </main>

      {/* Quiet Footer (Hidden in Full-Screen Exam Mode) */}
      {screen !== 'exam' && (
        <footer className="border-t border-slate-200/80 bg-white/70 py-4 px-6 text-center text-xs font-semibold text-slate-500">
          Trạng Nguyên AI Studio — Hệ thống số hóa đề thi PDF HD & rèn luyện sự tập trung cho học sinh Tiểu học Việt Nam.
        </footer>
      )}

      {/* SETTINGS MODAL (GEAR ICON) */}
      <ApiKeySettingsModal
        isOpen={settingsOpen}
        currentApiKey={geminiApiKey}
        onClose={() => setSettingsOpen(false)}
        onSaveKey={handleSaveApiKey}
        showToast={showToast}
      />

      {/* HD IMAGE ZOOM LIGHTBOX MODAL */}
      {zoomModal && (
        <div
          onClick={() => setZoomModal(null)}
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-6xl w-full p-4 sm:p-6 space-y-3 shadow-2xl animate-pop"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2.5">
              <h4 className="font-display font-bold text-lg text-slate-900">
                {zoomModal.title || 'Xem chi tiết hình minh họa HD'}
              </h4>
              <div className="flex items-center gap-2">
                <div className="flex items-center bg-slate-100 rounded-xl p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setZoomScale((s) => Math.max(1, Number((s - 0.5).toFixed(1))))}
                    disabled={zoomScale <= 1}
                    className="p-1.5 rounded-lg hover:bg-white text-slate-700 disabled:opacity-40"
                    title="Thu nhỏ"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <span className="px-2 text-xs font-display font-extrabold text-emerald-900 tabular-nums">
                    {Math.round(zoomScale * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoomScale((s) => Math.min(2.5, Number((s + 0.5).toFixed(1))))}
                    disabled={zoomScale >= 2.5}
                    className="p-1.5 rounded-lg hover:bg-white text-slate-700 disabled:opacity-40"
                    title="Phóng lớn chi tiết HD"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setZoomModal(null)}
                  className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="max-h-[80vh] overflow-auto flex justify-center items-start bg-slate-50 rounded-2xl p-4">
              <img
                src={zoomModal.src}
                alt={zoomModal.title || 'Phóng to HD'}
                referrerPolicy="no-referrer"
                style={{
                  width: zoomScale === 1 ? 'auto' : `${Math.round(zoomScale * 100)}%`,
                  maxWidth: zoomScale === 1 ? '100%' : 'none',
                  maxHeight: zoomScale === 1 ? '72vh' : 'none',
                }}
                className="object-contain rounded-xl shadow-sm bg-white transition-all"
              />
            </div>
          </div>
        </div>
      )}

      {/* DELETE EXAM CONFIRMATION MODAL */}
      {deleteTargetExam && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border-2 border-rose-200 shadow-2xl animate-pop">
            <h3 className="font-display font-extrabold text-xl text-slate-900">
              Xóa bộ đề thi khỏi Kho Đề?
            </h3>
            <p className="text-sm font-semibold text-slate-600">
              Bạn có chắc chắn muốn xóa bộ đề{' '}
              <strong className="text-slate-900">"{deleteTargetExam.title}"</strong> khỏi bộ nhớ trình duyệt?
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTargetExam(null)}
                className="btn-3d-white px-4 py-2 rounded-2xl font-display font-bold text-sm text-slate-700"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = deleteTargetExam.id;
                  setDeleteTargetExam(null);
                  await deleteExamFromDB(id);
                  await refreshExamsList();
                  showToast('Đã xóa bộ đề khỏi Kho Đề Thi.', 'success');
                }}
                className="btn-3d-rose px-5 py-2 rounded-2xl font-display font-extrabold text-sm text-white"
              >
                Xóa bộ đề
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CUSTOM TOAST NOTIFICATIONS */}
      <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-2xl px-4 py-3 shadow-xl border-2 flex items-center justify-between gap-3 animate-pop ${
              t.type === 'success'
                ? 'bg-emerald-800 text-white border-emerald-600'
                : t.type === 'warning'
                ? 'bg-amber-400 text-amber-950 border-amber-600'
                : 'bg-rose-700 text-white border-rose-500'
            }`}
          >
            <span className="font-body font-bold text-sm">{t.message}</span>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="opacity-80 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
