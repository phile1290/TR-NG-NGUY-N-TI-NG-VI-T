import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Crop,
  ImagePlus,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ExamSet,
  Question,
  QuestionType,
} from '../types';
import { buildApiHeaders } from '../utils/dbAndSampleExam';
import {
  checkQuestionNeedsCompletion,
  compressImageForVisionAPI,
  enhanceCroppedCanvasTo2K,
  hydrateQuestionImagesFromPage,
  mergeCompletedQuestion,
  questionMissingReferencedImage,
  readImageFileToDataUrl,
  trimCanvasWhitespace,
} from '../utils/pdfAndCrop';
import { runFullVerificationPipeline } from '../utils/verifyPipeline';

interface StudioViewProps {
  exam: ExamSet;
  geminiApiKey: string;
  onSaveExam: (updated: ExamSet) => Promise<void>;
  onStartExam: (updated: ExamSet) => void;
  onBackToDashboard: () => void;
  onZoomImage: (src: string, title?: string) => void;
  showToast: (msg: string, type?: 'success' | 'warning' | 'error') => void;
}

interface CropTarget {
  kind: 'main' | 'option' | 'pairLeft' | 'pairRight' | 'orderItem';
  index?: number;
  label: string;
}

const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  single: '1. Trắc nghiệm 1 đáp án (single)',
  multi: '2. Chọn nhiều đáp án (multi)',
  fill: '3. Điền từ vào chỗ trống (fill)',
  dropdown: '4. Menu xổ xuống trong câu (dropdown)',
  match: '5. Ghép cặp 2 cột (match)',
  order: '6. Sắp xếp thứ tự (order)',
  group: '7. Phân loại vào rổ/nhóm (group)',
  drag_fill: '8. Kéo thả thẻ từ vào câu (drag_fill)',
};

export const StudioView: React.FC<StudioViewProps> = ({
  exam,
  geminiApiKey,
  onSaveExam,
  onStartExam,
  onBackToDashboard,
  onZoomImage,
  showToast,
}) => {
  const [draftExam, setDraftExam] = useState<ExamSet>(() => JSON.parse(JSON.stringify(exam)));
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [isSaving, setIsSaving] = useState(false);
  const [isDrawingAI, setIsDrawingAI] = useState<string | null>(null);
  const [isRescanningPage, setIsRescanningPage] = useState(false);
  const [isAutoCompletingAll, setIsAutoCompletingAll] = useState(false);
  const [isVerifyingAll, setIsVerifyingAll] = useState(false);
  const [verifyProgressText, setVerifyProgressText] = useState('');

  // Manual PDF Cropper Modal State
  const [cropTarget, setCropTarget] = useState<CropTarget | null>(null);
  const [cropPageIndex, setCropPageIndex] = useState<number>(0);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const [isDraggingCrop, setIsDraggingCrop] = useState(false);
  const cropImgRef = useRef<HTMLImageElement | null>(null);

  const questions = draftExam.questions;
  const activeQ = questions[selectedIdx] || questions[0];

  const updateQuestion = (updater: (q: Question) => Question) => {
    if (!activeQ) return;
    setDraftExam((prev) => {
      const nextQs = [...prev.questions];
      nextQs[selectedIdx] = updater({ ...nextQs[selectedIdx] });
      return { ...prev, questions: nextQs };
    });
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSaveExam(draftExam);
      showToast('Đã lưu bộ đề chuẩn vào Kho Đề Thi!', 'success');
    } catch (e: any) {
      showToast(e?.message || 'Lỗi khi lưu đề thi.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddQuestion = () => {
    const newNum = questions.length + 1;
    const newQ: Question = {
      id: `q_manual_${Date.now()}`,
      questionNumber: newNum,
      pageIndex: 0,
      type: 'single',
      prompt: `Câu hỏi mới số ${newNum}`,
      subPrompt: '',
      options: [
        { id: 'A', text: 'Phương án A' },
        { id: 'B', text: 'Phương án B' },
        { id: 'C', text: 'Phương án C' },
        { id: 'D', text: 'Phương án D' },
      ],
      correctAnswer: 'A',
      explanation: 'Giải thích đáp án đúng cho học sinh lớp 1.',
    };
    setDraftExam((prev) => ({
      ...prev,
      questions: [...prev.questions, newQ],
    }));
    setSelectedIdx(questions.length);
    showToast(`Đã thêm Câu ${newNum}`, 'success');
  };

  const handleDeleteQuestion = (idx: number) => {
    if (questions.length <= 1) {
      showToast('Bộ đề phải có ít nhất 1 câu hỏi.', 'warning');
      return;
    }
    const nextQs = questions
      .filter((_, i) => i !== idx)
      .map((q, i) => ({ ...q, questionNumber: i + 1 }));
    setDraftExam((prev) => ({ ...prev, questions: nextQs }));
    setSelectedIdx(Math.max(0, Math.min(idx, nextQs.length - 1)));
    showToast('Đã xóa câu hỏi.', 'success');
  };

  // Manual file upload for an image slot
  const handleUploadLocalImage = async (e: React.ChangeEvent<HTMLInputElement>, target: CropTarget) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readImageFileToDataUrl(file);
      applyImageToTarget(dataUrl, target);
      showToast('Đã cập nhật hình ảnh từ máy tính!', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Không thể đọc tệp ảnh.', 'error');
    }
  };

  const applyImageToTarget = (dataUrl: string, target: CropTarget) => {
    updateQuestion((q) => {
      if (target.kind === 'main') {
        return { ...q, mainImage: dataUrl };
      }
      if (target.kind === 'option' && typeof target.index === 'number' && q.options) {
        const nextOpts = [...q.options];
        nextOpts[target.index] = { ...nextOpts[target.index], image: dataUrl };
        return { ...q, options: nextOpts };
      }
      if (target.kind === 'pairLeft' && typeof target.index === 'number' && q.pairs) {
        const nextPairs = [...q.pairs];
        nextPairs[target.index] = { ...nextPairs[target.index], leftImage: dataUrl };
        return { ...q, pairs: nextPairs };
      }
      if (target.kind === 'pairRight' && typeof target.index === 'number' && q.pairs) {
        const nextPairs = [...q.pairs];
        nextPairs[target.index] = { ...nextPairs[target.index], rightImage: dataUrl };
        return { ...q, pairs: nextPairs };
      }
      if (target.kind === 'orderItem' && typeof target.index === 'number' && q.orderItems) {
        const nextItems = [...q.orderItems];
        nextItems[target.index] = { ...nextItems[target.index], image: dataUrl };
        return { ...q, orderItems: nextItems };
      }
      return q;
    });
  };

  // Fallback AI SVG illustration generator ("✨ AI vẽ sát đề")
  const handleGenerateAIIllustration = async (target: CropTarget, targetLabelText?: string) => {
    if (!activeQ) return;
    const key = `${target.kind}_${target.index ?? 'main'}`;
    setIsDrawingAI(key);
    try {
      const res = await fetch('/api/generate-illustration', {
        method: 'POST',
        headers: buildApiHeaders(geminiApiKey),
        body: JSON.stringify({
          prompt: activeQ.prompt,
          subPrompt: activeQ.subPrompt,
          targetLabel: targetLabelText,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.imageDataUrl) {
        throw new Error(data.error || 'Không thể tạo hình minh họa AI.');
      }
      applyImageToTarget(data.imageDataUrl, target);
      showToast('✨ AI đã vẽ hình minh họa bám sát đề gốc!', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Lỗi khi gọi AI vẽ hình.', 'error');
    } finally {
      setIsDrawingAI(null);
    }
  };

  // Auto-complete all incomplete questions in the current draft exam
  const handleAutoCompleteIncompleteQuestions = async () => {
    const incompleteList = draftExam.questions.filter(
      (q) => checkQuestionNeedsCompletion(q).incomplete
    );
    if (incompleteList.length === 0) {
      showToast('Tất cả câu hỏi trong bộ đề đều đã đầy đủ và hoàn thiện 100%!', 'success');
      return;
    }

    setIsAutoCompletingAll(true);
    try {
      const completedMap = new Map<string, any>();
      const chunkSize = 6;
      for (let i = 0; i < incompleteList.length; i += chunkSize) {
        const chunk = incompleteList.slice(i, i + chunkSize).map((q) => ({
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

        const res = await fetch('/api/complete-questions', {
          method: 'POST',
          headers: buildApiHeaders(geminiApiKey),
          body: JSON.stringify({ questions: chunk }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Lỗi khi AI tự động hoàn thiện câu hỏi.');
        }
        (data.completedQuestions || []).forEach((cq: any) => {
          if (cq && cq.id) completedMap.set(cq.id, cq);
        });
      }

      setDraftExam((prev) => ({
        ...prev,
        questions: prev.questions.map((origQ) => {
          const completed = completedMap.get(origQ.id);
          return completed ? mergeCompletedQuestion(origQ, completed) : origQ;
        }),
      }));

      showToast(
        `✨ AI đã xây dựng hoàn thiện ${completedMap.size} câu hỏi chưa đầy đủ (giữ nguyên 100% nội dung và ảnh gốc)!`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Lỗi khi gọi AI hoàn thiện bộ đề.', 'error');
    } finally {
      setIsAutoCompletingAll(false);
    }
  };

  // Run 3-Layer Verification Pipeline (2K Zoom Visual AI + High-Thinking Text AI + Deterministic Vietnamese Phonetics)
  const handleVerifyAllQuestions = async () => {
    if (draftExam.questions.length === 0) return;
    setIsVerifyingAll(true);
    setVerifyProgressText('Đang kiểm chứng hình ảnh 2K & ngữ âm tiếng Việt...');
    try {
      const result = await runFullVerificationPipeline({
        questions: draftExam.questions,
        geminiApiKey,
        onProgress: (msg) => setVerifyProgressText(msg),
      });

      setDraftExam((prev) => ({
        ...prev,
        questions: result.questions,
      }));

      if (result.correctedCount > 0) {
        showToast(
          `Đã kiểm chứng & chuẩn hóa lại ${result.correctedCount} câu hỏi bị lệch đáp án (ảnh 2K, suy luận sâu & ngữ âm tiếng Việt). Hãy bấm "Lưu Đề Chuẩn"!`,
          'success'
        );
      } else {
        showToast('Tất cả câu hỏi và đáp án trong bộ đề đều đã chuẩn xác 100%!', 'success');
      }
    } catch (err: any) {
      showToast(err?.message || 'Lỗi khi kiểm chứng đáp án.', 'error');
    } finally {
      setIsVerifyingAll(false);
      setVerifyProgressText('');
    }
  };

  // Rescan a single PDF page with Gemini Vision OCR
  const handleRescanCurrentPage = async (pageIdx: number) => {
    const pageDataUrl = draftExam.pdfPages[pageIdx];
    if (!pageDataUrl) {
      showToast('Không tìm thấy trang PDF gốc để quét lại.', 'warning');
      return;
    }
    setIsRescanningPage(true);
    try {
      const compressed = await compressImageForVisionAPI(pageDataUrl);
      const res = await fetch('/api/ocr-page', {
        method: 'POST',
        headers: buildApiHeaders(geminiApiKey),
        body: JSON.stringify({
          imageBase64: compressed,
          mimeType: 'image/jpeg',
          pageIndex: pageIdx,
          totalPages: draftExam.pdfPages.length,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Lỗi khi quét lại trang PDF.');
      }
      const rawQs = Array.isArray(data.questions) ? data.questions : [];
      if (rawQs.length === 0) {
        showToast('Không tìm thấy câu hỏi nào trên trang này.', 'warning');
        return;
      }
      const hydrated: Question[] = [];
      for (let i = 0; i < rawQs.length; i++) {
        const q = await hydrateQuestionImagesFromPage(rawQs[i], pageDataUrl, pageIdx, i + 1);
        hydrated.push(q);
      }

      // Replace questions belonging to pageIdx or append
      setDraftExam((prev) => {
        const otherQs = prev.questions.filter((q) => q.pageIndex !== pageIdx);
        const combined = [...otherQs, ...hydrated].map((q, idx) => ({
          ...q,
          questionNumber: idx + 1,
        }));
        return { ...prev, questions: combined };
      });
      showToast(`Đã quét lại trang ${pageIdx + 1} và cập nhật ${hydrated.length} câu hỏi!`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Lỗi khi quét lại trang.', 'error');
    } finally {
      setIsRescanningPage(false);
    }
  };

  // Manual PDF Cropper handlers
  const openCropper = (target: CropTarget) => {
    if (!draftExam.pdfPages || draftExam.pdfPages.length === 0) {
      showToast('Bộ đề này chưa có ảnh trang PDF gốc. Bạn có thể tải ảnh từ máy tính.', 'warning');
      return;
    }
    const defaultPage = Math.min(
      Math.max(0, activeQ?.pageIndex || 0),
      draftExam.pdfPages.length - 1
    );
    setCropPageIndex(defaultPage);
    setDragStart(null);
    setDragCurrent(null);
    setCropTarget(target);
  };

  const getRelativeCoords = (e: React.MouseEvent<HTMLDivElement>) => {
    const imgEl = cropImgRef.current;
    if (!imgEl) return { x: 0, y: 0 };
    const rect = imgEl.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    return { x, y };
  };

  const handleConfirmManualCrop = () => {
    const imgEl = cropImgRef.current;
    if (!imgEl || !dragStart || !dragCurrent || !cropTarget) return;

    const rect = imgEl.getBoundingClientRect();
    const minX = Math.min(dragStart.x, dragCurrent.x);
    const maxX = Math.max(dragStart.x, dragCurrent.x);
    const minY = Math.min(dragStart.y, dragCurrent.y);
    const maxY = Math.max(dragStart.y, dragCurrent.y);

    if (maxX - minX < 10 || maxY - minY < 10) {
      showToast('Vùng khoanh chọn quá nhỏ, vui lòng kéo chuột khoanh vùng rộng hơn.', 'warning');
      return;
    }

    const scaleX = imgEl.naturalWidth / rect.width;
    const scaleY = imgEl.naturalHeight / rect.height;

    const sx = Math.floor(minX * scaleX);
    const sy = Math.floor(minY * scaleY);
    const sw = Math.ceil((maxX - minX) * scaleX);
    const sh = Math.ceil((maxY - minY) * scaleY);

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, sw, sh);

    const trimmed = trimCanvasWhitespace(canvas, 10);
    const targetLongEdge = cropTarget.kind === 'main' ? 1920 : 1152;
    const enhanced2K = enhanceCroppedCanvasTo2K(trimmed, targetLongEdge);
    const dataUrl = enhanced2K.toDataURL('image/png');

    applyImageToTarget(dataUrl, cropTarget);
    setCropTarget(null);
    showToast(`Đã cắt & nâng cấp ảnh 2K sắc nét từ trang PDF số ${cropPageIndex + 1}!`, 'success');
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Studio Top Header */}
      <div className="bg-white rounded-3xl border border-emerald-200/80 shadow-sm p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1 flex-1">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-700">
            <span>PHÒNG DUYỆT & HIỆU CHỈNH ĐỀ CHUẨN 100% (STUDIO)</span>
            <span>·</span>
            <span>{questions.length} câu hỏi</span>
            <span>·</span>
            <span>{draftExam.pdfPages.length} trang gốc</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={draftExam.title}
              onChange={(e) => setDraftExam((prev) => ({ ...prev, title: e.target.value }))}
              className="font-display text-xl sm:text-2xl font-bold text-slate-900 bg-amber-50/60 border border-amber-300 rounded-xl px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-600 w-full sm:w-auto sm:min-w-[380px]"
              placeholder="Tên bộ đề thi..."
            />
            <select
              value={draftExam.grade}
              onChange={(e) => setDraftExam((prev) => ({ ...prev, grade: e.target.value }))}
              className="text-sm font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2"
            >
              <option value="Lớp 1">Lớp 1</option>
              <option value="Lớp 2">Lớp 2</option>
              <option value="Lớp 3">Lớp 3</option>
              <option value="Lớp 4">Lớp 4</option>
              <option value="Lớp 5">Lớp 5</option>
            </select>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 bg-slate-100 rounded-xl px-3 py-1.5">
              <span>Thời gian:</span>
              <input
                type="number"
                min={5}
                max={120}
                value={draftExam.durationMinutes}
                onChange={(e) =>
                  setDraftExam((prev) => ({
                    ...prev,
                    durationMinutes: Math.max(5, Number(e.target.value) || 30),
                  }))
                }
                className="w-14 text-center font-bold bg-white border border-slate-300 rounded-lg py-0.5 tabular-nums"
              />
              <span>phút</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            onClick={onBackToDashboard}
            className="btn-3d-white px-4 py-2.5 rounded-2xl font-display font-bold text-sm text-slate-700 whitespace-nowrap"
          >
            Về Kho Đề
          </button>
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="btn-3d-amber px-4 py-2.5 rounded-2xl font-display font-bold text-sm text-amber-950 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? 'Đang lưu...' : 'Lưu Đề Chuẩn'}</span>
          </button>
          <button
            onClick={async () => {
              await onSaveExam(draftExam);
              onStartExam(draftExam);
            }}
            className="btn-3d-emerald px-5 py-2.5 rounded-2xl font-display font-bold text-sm text-white flex items-center gap-1.5 whitespace-nowrap"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>Vào Phòng Thi Ngay</span>
          </button>
        </div>
      </div>

      {/* Main Studio 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Sidebar: Question List & Page Rescan */}
        <div className="lg:col-span-4 bg-white rounded-3xl border border-slate-200/90 shadow-sm p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-bold text-lg text-slate-900">
              Danh sách câu hỏi ({questions.length})
            </h2>
            <button
              onClick={handleAddQuestion}
              className="btn-3d-emerald px-3 py-1.5 rounded-xl font-display font-bold text-xs text-white flex items-center gap-1 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm câu</span>
            </button>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={isAutoCompletingAll || isVerifyingAll}
              onClick={handleAutoCompleteIncompleteQuestions}
              className="w-full btn-3d-amber py-2 px-3 rounded-2xl font-display font-extrabold text-xs text-amber-950 flex items-center justify-center gap-1.5"
            >
              <Sparkles className={`w-4 h-4 ${isAutoCompletingAll ? 'animate-spin' : ''}`} />
              <span>
                {isAutoCompletingAll
                  ? 'AI đang kiểm tra & hoàn thiện...'
                  : 'Tự động hoàn thiện các câu còn thiếu'}
              </span>
            </button>

            <button
              type="button"
              disabled={isVerifyingAll || isAutoCompletingAll}
              onClick={handleVerifyAllQuestions}
              className="w-full btn-3d-emerald py-2 px-3 rounded-2xl font-display font-extrabold text-xs text-white flex items-center justify-center gap-1.5"
              title="Kiểm chứng độc lập 3 lớp: Đọc lại ảnh 2K cận cảnh + Suy luận sâu + Kiểm tra ngữ âm vần/thanh tiếng Việt"
            >
              <ShieldCheck className={`w-4 h-4 shrink-0 ${isVerifyingAll ? 'animate-pulse' : ''}`} />
              <span className="truncate">
                {isVerifyingAll
                  ? verifyProgressText || 'Đang kiểm chứng đáp án 100%...'
                  : 'Kiểm chứng & Chuẩn hóa Đáp án 100%'}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-4 sm:grid-cols-5 lg:grid-cols-4 gap-2 max-h-[340px] overflow-y-auto pr-1">
            {questions.map((q, idx) => {
              const check = checkQuestionNeedsCompletion(q);
              const missingPic = questionMissingReferencedImage(q);
              const hasWarning = q.needsAttention || check.incomplete || missingPic;
              const isSelected = idx === selectedIdx;
              return (
                <button
                  key={q.id}
                  onClick={() => setSelectedIdx(idx)}
                  className={`relative p-2.5 rounded-2xl font-display font-bold text-sm transition-all flex flex-col items-center justify-center border-2 tabular-nums ${
                    isSelected
                      ? 'bg-emerald-700 text-white border-emerald-800 shadow-md scale-105'
                      : hasWarning
                      ? 'bg-amber-50 text-amber-900 border-amber-300 hover:border-amber-500'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-emerald-400'
                  }`}
                >
                  <span>Câu {idx + 1}</span>
                  <span className="text-[10px] font-sans font-semibold opacity-80 truncate max-w-full">
                    {q.type}
                  </span>
                  {q.aiCompleted && (
                    <span
                      title="AI đã tự động hoàn thiện dữ kiện thiếu"
                      className="absolute -top-1.5 -right-1.5 bg-amber-400 text-amber-950 rounded-full p-0.5 shadow"
                    >
                      <Sparkles className="w-3 h-3" />
                    </span>
                  )}
                  {hasWarning && !q.aiCompleted && (
                    <span
                      title={[
                        ...check.reasons,
                        ...(missingPic ? ['Câu hỏi nhắc đến hình minh họa nhưng chưa có ảnh'] : []),
                      ].join('; ')}
                      className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white rounded-full p-0.5 shadow"
                    >
                      <AlertTriangle className="w-3 h-3" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Original PDF Pages Quick Rescan & Cropper Access */}
          {draftExam.pdfPages && draftExam.pdfPages.length > 0 && (
            <div className="pt-3 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                <span>TRANG ĐỀ GỐC ({draftExam.pdfPages.length} TRANG)</span>
              </div>
              <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                {draftExam.pdfPages.map((pgUrl, pIdx) => (
                  <div
                    key={pIdx}
                    className="border border-slate-200 rounded-xl p-1.5 bg-slate-50 flex flex-col gap-1.5"
                  >
                    <div
                      onClick={() => onZoomImage(pgUrl, `Trang PDF gốc số ${pIdx + 1}`)}
                      className="relative h-24 bg-white rounded-lg overflow-hidden cursor-zoom-in border border-slate-200"
                    >
                      <img
                        src={pgUrl}
                        alt={`Trang ${pIdx + 1}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-slate-600 tabular-nums">
                        Trang {pIdx + 1}
                      </span>
                      <button
                        onClick={() => handleRescanCurrentPage(pIdx)}
                        disabled={isRescanningPage}
                        title="Quét lại trang PDF này bằng Gemini Vision AI"
                        className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 px-2 py-1 rounded-lg flex items-center gap-1 whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3 h-3 ${isRescanningPage ? 'animate-spin' : ''}`} />
                        <span>Quét lại</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Main Editor: Active Question Editor */}
        {activeQ && (
          <div className="lg:col-span-8 bg-white rounded-3xl border border-slate-200/90 shadow-sm p-6 space-y-6">
            {/* Active Question Top Status Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <span className="font-display font-extrabold text-2xl text-emerald-800">
                  Câu hỏi {selectedIdx + 1}
                </span>
                {activeQ.aiCompleted && (
                  <span className="text-xs font-bold text-amber-800 bg-amber-100/90 px-3 py-1 rounded-xl flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                    <span>✨ AI hoàn thiện</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={activeQ.type}
                  onChange={(e) => {
                    const newType = e.target.value as QuestionType;
                    updateQuestion((q) => ({
                      ...q,
                      type: newType,
                      options:
                        (newType === 'single' || newType === 'multi') && (!q.options || q.options.length === 0)
                          ? [
                              { id: 'A', text: 'Đáp án A' },
                              { id: 'B', text: 'Đáp án B' },
                              { id: 'C', text: 'Đáp án C' },
                              { id: 'D', text: 'Đáp án D' },
                            ]
                          : q.options,
                      dropdowns:
                        newType === 'dropdown' && (!q.dropdowns || q.dropdowns.length === 0)
                          ? [{ index: 0, options: ['lựa chọn 1', 'lựa chọn 2', 'lựa chọn 3'], correct: 'lựa chọn 1' }]
                          : q.dropdowns,
                      pairs:
                        newType === 'match' && (!q.pairs || q.pairs.length === 0)
                          ? [
                              { id: 'p1', leftText: 'Vế trái 1', rightText: 'Vế phải 1' },
                              { id: 'p2', leftText: 'Vế trái 2', rightText: 'Vế phải 2' },
                            ]
                          : q.pairs,
                      orderItems:
                        newType === 'order' && (!q.orderItems || q.orderItems.length === 0)
                          ? [
                              { id: 'o1', text: 'Thẻ 1', label: 'Thẻ 1' },
                              { id: 'o2', text: 'Thẻ 2', label: 'Thẻ 2' },
                              { id: 'o3', text: 'Thẻ 3', label: 'Thẻ 3' },
                            ]
                          : q.orderItems,
                      groups:
                        newType === 'group' && (!q.groups || q.groups.length === 0)
                          ? [
                              { id: 'g1', name: 'Nhóm 1', items: ['Từ 1', 'Từ 2'] },
                              { id: 'g2', name: 'Nhóm 2', items: ['Từ 3', 'Từ 4'] },
                            ]
                          : q.groups,
                    }));
                  }}
                  className="text-sm font-bold text-slate-800 bg-slate-100 border border-slate-300 rounded-xl px-3 py-2"
                >
                  {Object.entries(QUESTION_TYPE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>

                <button
                  onClick={() => handleDeleteQuestion(selectedIdx)}
                  className="p-2 text-rose-600 hover:bg-rose-50 rounded-xl transition-colors"
                  title="Xóa câu hỏi này"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* AI Completion Note or Quality Check Warning Banner */}
            {activeQ.aiCompleted && activeQ.aiCompletionNote && (
              <div className="bg-amber-50/90 border border-amber-300 rounded-2xl p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Ghi chú ✨ AI hoàn thiện: </span>
                  <span>{activeQ.aiCompletionNote}</span>
                </div>
              </div>
            )}

            {/* Main Prompt & SubPrompt (Anti-Error Rule 1) */}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  YÊU CẦU CHÍNH CỦA CÂU HỎI (PROMPT)
                </label>
                <textarea
                  rows={2}
                  value={activeQ.prompt}
                  onChange={(e) => updateQuestion((q) => ({ ...q, prompt: e.target.value }))}
                  className="w-full rounded-2xl border border-slate-300 px-4 py-2.5 font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  placeholder="Nhập yêu cầu chính của đề bài..."
                />
              </div>

              <div className="bg-[#FFFBEB] border-2 border-amber-400 rounded-2xl p-4 space-y-1.5">
                <label className="block text-xs font-extrabold text-amber-900">
                  DỮ KIỆN PHỤ / THỨ TỰ YÊU CẦU / TỪ GỢI Ý TRONG NGOẶC (subPrompt — Quy tắc Chống lỗi 1)
                </label>
                <input
                  type="text"
                  value={activeQ.subPrompt || ''}
                  onChange={(e) => updateQuestion((q) => ({ ...q, subPrompt: e.target.value }))}
                  className="w-full rounded-xl bg-white border border-amber-300 px-3.5 py-2 font-bold text-amber-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  placeholder="Ví dụ: khế, nho, nhãn, me — hoặc (cau, nho, chanh) — hoặc câu thơ phụ..."
                />
                <p className="text-[11px] text-amber-800">
                  Dòng dữ kiện phụ này luôn được đóng khung nền vàng kem nổi bật ngay dưới đề bài để bé lớp 1 không bao giờ bị sót dữ kiện.
                </p>
              </div>
            </div>

            {/* Main Question Illustration & Manual PDF Cropper / AI Draw Fallback */}
            <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700">
                  ẢNH MINH HỌA CHÍNH CỦA CÂU HỎI (ƯU TIÊN CẮT GỐC TỪ PDF)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openCropper({ kind: 'main', label: `Ảnh chính Câu ${selectedIdx + 1}` })}
                    className="btn-3d-emerald px-3 py-1.5 rounded-xl font-display font-bold text-xs text-white flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Crop className="w-3.5 h-3.5" />
                    <span>Cắt ảnh từ trang PDF</span>
                  </button>

                  <label className="btn-3d-white px-3 py-1.5 rounded-xl font-display font-bold text-xs text-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Tải ảnh từ máy</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) =>
                        handleUploadLocalImage(e, { kind: 'main', label: `Ảnh chính Câu ${selectedIdx + 1}` })
                      }
                    />
                  </label>

                  <button
                    type="button"
                    disabled={isDrawingAI === 'main_main'}
                    onClick={() =>
                      handleGenerateAIIllustration({ kind: 'main', label: `Ảnh chính Câu ${selectedIdx + 1}` })
                    }
                    className="btn-3d-amber px-3 py-1.5 rounded-xl font-display font-bold text-xs text-amber-950 flex items-center gap-1.5 whitespace-nowrap"
                    title="Phương án dự phòng khi file PDF gốc bị mất hoặc hỏng hình ảnh"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{isDrawingAI === 'main_main' ? 'Đang vẽ...' : '✨ AI vẽ sát đề'}</span>
                  </button>

                  {activeQ.mainImage && (
                    <button
                      type="button"
                      onClick={() => updateQuestion((q) => ({ ...q, mainImage: undefined }))}
                      className="text-xs font-bold text-rose-600 hover:underline px-2 py-1"
                    >
                      Xóa ảnh
                    </button>
                  )}
                </div>
              </div>

              {activeQ.mainImage ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-3 flex justify-center">
                  <img
                    src={activeQ.mainImage}
                    alt="Minh họa câu hỏi"
                    referrerPolicy="no-referrer"
                    onClick={() => onZoomImage(activeQ.mainImage!, `Ảnh minh họa Câu ${selectedIdx + 1} (2K)`)}
                    className="max-h-80 object-contain rounded-xl cursor-zoom-in"
                  />
                </div>
              ) : (
                <div className="text-xs text-slate-500 italic py-2">
                  Câu hỏi này hiện không có ảnh minh họa chung. Bạn có thể bấm "Cắt ảnh từ trang PDF" để khoanh vùng bất kỳ hình nào trong đề gốc.
                </div>
              )}
            </div>

            {/* Type-Specific Editors for all 8 Question Types */}
            {(activeQ.type === 'single' || activeQ.type === 'multi') && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    CÁC PHƯƠNG ÁN TRẮC NGHIỆM ({activeQ.type === 'single' ? 'CHỌN 1 ĐÁP ÁN ĐÚNG' : 'CHỌN NHIỀU ĐÁP ÁN ĐÚNG'})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateQuestion((q) => {
                        const opts = q.options ? [...q.options] : [];
                        const nextId = String.fromCharCode(65 + opts.length);
                        opts.push({ id: nextId, text: '' });
                        return { ...q, options: opts };
                      })
                    }
                    className="text-xs font-bold text-emerald-700 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm phương án</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(activeQ.options || []).map((opt, oIdx) => {
                    const isCorrect =
                      activeQ.type === 'single'
                        ? activeQ.correctAnswer === opt.id
                        : Array.isArray(activeQ.correctAnswer) && activeQ.correctAnswer.includes(opt.id);

                    return (
                      <div
                        key={opt.id}
                        className={`rounded-2xl border-2 p-3.5 space-y-2.5 transition-colors ${
                          isCorrect ? 'bg-emerald-50/70 border-emerald-500' : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              updateQuestion((q) => {
                                if (q.type === 'single') {
                                  return { ...q, correctAnswer: opt.id };
                                }
                                const curr = Array.isArray(q.correctAnswer) ? [...q.correctAnswer] : [];
                                const exists = curr.includes(opt.id);
                                const next = exists ? curr.filter((x) => x !== opt.id) : [...curr, opt.id];
                                return { ...q, correctAnswer: next };
                              })
                            }
                            className={`px-3 py-1 rounded-xl font-display font-bold text-xs flex items-center gap-1.5 ${
                              isCorrect
                                ? 'bg-emerald-600 text-white'
                                : 'bg-white border border-slate-300 text-slate-700 hover:border-emerald-500'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>
                              {opt.id}. {isCorrect ? 'Đáp án đúng' : 'Đặt làm đáp án đúng'}
                            </span>
                          </button>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                openCropper({
                                  kind: 'option',
                                  index: oIdx,
                                  label: `Ảnh đáp án ${opt.id}`,
                                })
                              }
                              title="Cắt ảnh đáp án này từ PDF"
                              className="p-1.5 bg-white border border-slate-300 rounded-lg text-emerald-700 hover:bg-emerald-50"
                            >
                              <Crop className="w-3.5 h-3.5" />
                            </button>
                            <label
                              title="Tải ảnh cho đáp án này"
                              className="p-1.5 bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <ImagePlus className="w-3.5 h-3.5" />
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) =>
                                  handleUploadLocalImage(e, {
                                    kind: 'option',
                                    index: oIdx,
                                    label: `Ảnh đáp án ${opt.id}`,
                                  })
                                }
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                handleGenerateAIIllustration(
                                  { kind: 'option', index: oIdx, label: `Ảnh đáp án ${opt.id}` },
                                  opt.label || opt.text
                                )
                              }
                              title="AI vẽ hình cho đáp án này"
                              className="p-1.5 bg-amber-100 border border-amber-300 rounded-lg text-amber-900 hover:bg-amber-200"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <input
                          type="text"
                          value={opt.text}
                          onChange={(e) =>
                            updateQuestion((q) => {
                              const nextOpts = [...(q.options || [])];
                              nextOpts[oIdx] = { ...nextOpts[oIdx], text: e.target.value };
                              return { ...q, options: nextOpts };
                            })
                          }
                          placeholder="Chữ hiển thị trên thẻ (Để trống nếu thẻ chỉ có hình - Quy tắc 3)"
                          className="w-full rounded-xl bg-white border border-slate-300 px-3 py-1.5 text-sm font-semibold"
                        />

                        <input
                          type="text"
                          value={opt.label || ''}
                          onChange={(e) =>
                            updateQuestion((q) => {
                              const nextOpts = [...(q.options || [])];
                              nextOpts[oIdx] = { ...nextOpts[oIdx], label: e.target.value };
                              return { ...q, options: nextOpts };
                            })
                          }
                          placeholder="Nhãn ẩn (label) chấm điểm/xem lại cho thẻ chỉ có ảnh"
                          className="w-full rounded-xl bg-amber-50/70 border border-amber-200 px-3 py-1 text-xs text-amber-950"
                        />

                        {opt.image && (
                          <div className="relative bg-white rounded-xl border border-slate-200 p-2 flex justify-center">
                            <img
                              src={opt.image}
                              alt={`Đáp án ${opt.id}`}
                              referrerPolicy="no-referrer"
                              onClick={() => onZoomImage(opt.image!, `Đáp án ${opt.id}`)}
                              className="h-24 object-contain cursor-zoom-in"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateQuestion((q) => {
                                  const nextOpts = [...(q.options || [])];
                                  nextOpts[oIdx] = { ...nextOpts[oIdx], image: undefined };
                                  return { ...q, options: nextOpts };
                                })
                              }
                              className="absolute top-1 right-1 bg-rose-100 text-rose-700 rounded-full p-1"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {(activeQ.type === 'fill' || activeQ.type === 'drag_fill') && (
              <div className="space-y-4 bg-slate-50 rounded-2xl border border-slate-200 p-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    CÂU VĂN CÓ CHỖ TRỐNG ({activeQ.type === 'fill' ? 'Dùng [BLANK] cho mỗi ô trống' : 'Dùng [DROP_0], [DROP_1]... cho mỗi ô trống'})
                  </label>
                  <textarea
                    rows={2}
                    value={activeQ.sentence || ''}
                    onChange={(e) => updateQuestion((q) => ({ ...q, sentence: e.target.value }))}
                    className="w-full rounded-xl bg-white border border-slate-300 px-3.5 py-2 font-semibold text-slate-900"
                    placeholder={
                      activeQ.type === 'fill'
                        ? 'Ví dụ: Công cha như núi [BLANK], nghĩa mẹ như nước [BLANK] chảy ra.'
                        : 'Ví dụ: Bầu trời xanh [DROP_0], tiếng trống báo hiệu ngày [DROP_1].'
                    }
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    ĐÁP ÁN ĐÚNG CHO TỪNG Ô TRỐNG (Ngăn cách bằng dấu phẩy theo đúng thứ tự)
                  </label>
                  <input
                    type="text"
                    value={(activeQ.blanks || []).join(', ')}
                    onChange={(e) =>
                      updateQuestion((q) => ({
                        ...q,
                        blanks: e.target.value.split(',').map((s) => s.trim()),
                      }))
                    }
                    className="w-full rounded-xl bg-white border border-emerald-400 px-3.5 py-2 font-bold text-emerald-950"
                    placeholder="Ví dụ: Thái Sơn, trong nguồn"
                  />
                </div>

                {activeQ.type === 'drag_fill' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      KHO TỪ KÉO THẢ (BANK — Gồm các từ đúng + các từ nhiễu, ngăn cách bằng dấu phẩy)
                    </label>
                    <input
                      type="text"
                      value={(activeQ.bank || []).join(', ')}
                      onChange={(e) =>
                        updateQuestion((q) => ({
                          ...q,
                          bank: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        }))
                      }
                      className="w-full rounded-xl bg-white border border-amber-400 px-3.5 py-2 font-semibold text-slate-900"
                      placeholder="Ví dụ: trong vắt, khai giảng, nắng gắt, nghỉ hè"
                    />
                  </div>
                )}
              </div>
            )}

            {activeQ.type === 'dropdown' && (
              <div className="space-y-4 bg-slate-50 rounded-2xl border border-slate-200 p-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    CÂU VĂN CHỨA MENU XỔ XUỐNG (Dùng [DROPDOWN_0], [DROPDOWN_1]...)
                  </label>
                  <textarea
                    rows={2}
                    value={activeQ.sentence || ''}
                    onChange={(e) => updateQuestion((q) => ({ ...q, sentence: e.target.value }))}
                    className="w-full rounded-xl bg-white border border-slate-300 px-3.5 py-2 font-semibold text-slate-900"
                    placeholder="Ví dụ: Chú chim [DROPDOWN_0] hót trên cành [DROPDOWN_1]."
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">
                      CẤU HÌNH TỪNG Ô MENU XỔ XUỐNG (Quy tắc Chống lỗi 2: Luôn đủ 3–4 lựa chọn)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateQuestion((q) => {
                          const list = q.dropdowns ? [...q.dropdowns] : [];
                          const nextIdx = list.length;
                          list.push({
                            index: nextIdx,
                            options: ['lựa chọn 1', 'lựa chọn 2', 'lựa chọn 3'],
                            correct: 'lựa chọn 1',
                          });
                          return { ...q, dropdowns: list };
                        })
                      }
                      className="text-xs font-bold text-emerald-700 hover:underline flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm menu [DROPDOWN_{(activeQ.dropdowns || []).length}]</span>
                    </button>
                  </div>

                  {(activeQ.dropdowns || []).map((dd, dIdx) => (
                    <div
                      key={dIdx}
                      className="bg-white rounded-xl border border-slate-300 p-3 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                    >
                      <div className="sm:col-span-2 font-display font-bold text-sm text-emerald-800">
                        [DROPDOWN_{dIdx}]
                      </div>
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-bold text-slate-500">
                          Các lựa chọn (3–4 từ, ngăn cách bằng dấu phẩy)
                        </label>
                        <input
                          type="text"
                          value={dd.options.join(', ')}
                          onChange={(e) =>
                            updateQuestion((q) => {
                              const nextD = [...(q.dropdowns || [])];
                              const opts = e.target.value
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean);
                              nextD[dIdx] = { ...nextD[dIdx], options: opts };
                              return { ...q, dropdowns: nextD };
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-semibold"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-bold text-emerald-700">
                          Đáp án đúng
                        </label>
                        <input
                          type="text"
                          value={dd.correct}
                          onChange={(e) =>
                            updateQuestion((q) => {
                              const nextD = [...(q.dropdowns || [])];
                              nextD[dIdx] = { ...nextD[dIdx], correct: e.target.value.trim() };
                              return { ...q, dropdowns: nextD };
                            })
                          }
                          className="w-full rounded-lg border border-emerald-400 bg-emerald-50/50 px-2.5 py-1.5 text-sm font-bold text-emerald-950"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeQ.type === 'match' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    CÁC CẶP GHÉP TƯƠNG ỨNG (CỘT TRÁI ➔ CỘT PHẢI)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateQuestion((q) => {
                        const pairs = q.pairs ? [...q.pairs] : [];
                        pairs.push({
                          id: `p_${Date.now()}`,
                          leftText: `Vế trái ${pairs.length + 1}`,
                          rightText: `Vế phải ${pairs.length + 1}`,
                        });
                        return { ...q, pairs };
                      })
                    }
                    className="text-xs font-bold text-emerald-700 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm cặp ghép</span>
                  </button>
                </div>

                {(activeQ.pairs || []).map((pair, pIdx) => (
                  <div
                    key={pair.id}
                    className="bg-slate-50 rounded-2xl border border-slate-200 p-3.5 grid grid-cols-1 md:grid-cols-2 gap-4"
                  >
                    {/* Left item */}
                    <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-emerald-800">
                          Cặp #{pIdx + 1} — Cột Trái
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              openCropper({
                                kind: 'pairLeft',
                                index: pIdx,
                                label: `Cặp #${pIdx + 1} (Trái)`,
                              })
                            }
                            className="p-1 bg-emerald-50 text-emerald-700 rounded-lg text-xs flex items-center gap-1 px-2 font-bold"
                          >
                            <Crop className="w-3 h-3" />
                            <span>Cắt PDF</span>
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={pair.leftText}
                        onChange={(e) =>
                          updateQuestion((q) => {
                            const next = [...(q.pairs || [])];
                            next[pIdx] = { ...next[pIdx], leftText: e.target.value };
                            return { ...q, pairs: next };
                          })
                        }
                        placeholder="Chữ cột trái (để trống nếu chỉ hiện ảnh)"
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-semibold"
                      />
                      <input
                        type="text"
                        value={pair.leftLabel || ''}
                        onChange={(e) =>
                          updateQuestion((q) => {
                            const next = [...(q.pairs || [])];
                            next[pIdx] = { ...next[pIdx], leftLabel: e.target.value };
                            return { ...q, pairs: next };
                          })
                        }
                        placeholder="Tên ẩn (label) của ảnh cột trái"
                        className="w-full rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs"
                      />
                      {pair.leftImage && (
                        <img
                          src={pair.leftImage}
                          alt="Trái"
                          referrerPolicy="no-referrer"
                          className="h-20 object-contain mx-auto rounded-lg"
                        />
                      )}
                    </div>

                    {/* Right item */}
                    <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-amber-800">
                          Cặp #{pIdx + 1} — Cột Phải (Khớp với Cột Trái)
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              openCropper({
                                kind: 'pairRight',
                                index: pIdx,
                                label: `Cặp #${pIdx + 1} (Phải)`,
                              })
                            }
                            className="p-1 bg-emerald-50 text-emerald-700 rounded-lg text-xs flex items-center gap-1 px-2 font-bold"
                          >
                            <Crop className="w-3 h-3" />
                            <span>Cắt PDF</span>
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={pair.rightText}
                        onChange={(e) =>
                          updateQuestion((q) => {
                            const next = [...(q.pairs || [])];
                            next[pIdx] = { ...next[pIdx], rightText: e.target.value };
                            return { ...q, pairs: next };
                          })
                        }
                        placeholder="Chữ cột phải"
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-semibold"
                      />
                      <input
                        type="text"
                        value={pair.rightLabel || ''}
                        onChange={(e) =>
                          updateQuestion((q) => {
                            const next = [...(q.pairs || [])];
                            next[pIdx] = { ...next[pIdx], rightLabel: e.target.value };
                            return { ...q, pairs: next };
                          })
                        }
                        placeholder="Tên ẩn (label) của ảnh cột phải"
                        className="w-full rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs"
                      />
                      {pair.rightImage && (
                        <img
                          src={pair.rightImage}
                          alt="Phải"
                          referrerPolicy="no-referrer"
                          className="h-20 object-contain mx-auto rounded-lg"
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeQ.type === 'order' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    CÁC THẺ SẮP XẾP THEO ĐÚNG THỨ TỰ CHUẨN (1 ➔ N)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateQuestion((q) => {
                        const list = q.orderItems ? [...q.orderItems] : [];
                        list.push({
                          id: `ord_${Date.now()}`,
                          text: `Thẻ ${list.length + 1}`,
                          label: `Thẻ ${list.length + 1}`,
                        });
                        return { ...q, orderItems: list };
                      })
                    }
                    className="text-xs font-bold text-emerald-700 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm thẻ sắp xếp</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(activeQ.orderItems || []).map((item, idx) => (
                    <div
                      key={item.id}
                      className="bg-slate-50 rounded-2xl border border-slate-200 p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display font-bold text-sm text-emerald-800">
                          Vị trí đúng #{idx + 1}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              openCropper({
                                kind: 'orderItem',
                                index: idx,
                                label: `Thẻ sắp xếp #${idx + 1}`,
                              })
                            }
                            className="p-1 bg-white border border-slate-300 rounded-lg text-emerald-700 text-xs px-2 font-bold flex items-center gap-1"
                          >
                            <Crop className="w-3 h-3" />
                            <span>Cắt PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleGenerateAIIllustration(
                                { kind: 'orderItem', index: idx, label: `Thẻ #${idx + 1}` },
                                item.label || item.text
                              )
                            }
                            className="p-1 bg-amber-100 border border-amber-300 rounded-lg text-amber-900 text-xs px-2 font-bold"
                            title="AI vẽ minh họa cho thẻ này"
                          >
                            <Sparkles className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={item.text}
                        onChange={(e) =>
                          updateQuestion((q) => {
                            const next = [...(q.orderItems || [])];
                            next[idx] = { ...next[idx], text: e.target.value };
                            return { ...q, orderItems: next };
                          })
                        }
                        placeholder="Chữ hiển thị trên thẻ (Để trống nếu thẻ chỉ có hình - Quy tắc 3)"
                        className="w-full rounded-xl bg-white border border-slate-300 px-3 py-1.5 text-sm font-semibold"
                      />
                      <input
                        type="text"
                        value={item.label || ''}
                        onChange={(e) =>
                          updateQuestion((q) => {
                            const next = [...(q.orderItems || [])];
                            next[idx] = { ...next[idx], label: e.target.value };
                            return { ...q, orderItems: next };
                          })
                        }
                        placeholder="Tên ẩn (label) để đối chiếu khi nộp bài (ví dụ: Quả khế)"
                        className="w-full rounded-xl bg-amber-50 border border-amber-200 px-3 py-1 text-xs text-amber-950"
                      />
                      {item.image && (
                        <img
                          src={item.image}
                          alt={item.label || `Thẻ ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="h-20 object-contain mx-auto rounded-lg bg-white p-1 border border-slate-200"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeQ.type === 'group' && (
              <div className="space-y-3">
                <span className="text-xs font-bold text-slate-700 block">
                  CÁC RỔ / NHÓM PHÂN LOẠI TỪ NGỮ
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(activeQ.groups || []).map((grp, gIdx) => (
                    <div
                      key={grp.id}
                      className="bg-slate-50 rounded-2xl border border-slate-200 p-3.5 space-y-2"
                    >
                      <input
                        type="text"
                        value={grp.name}
                        onChange={(e) =>
                          updateQuestion((q) => {
                            const next = [...(q.groups || [])];
                            next[gIdx] = { ...next[gIdx], name: e.target.value };
                            return { ...q, groups: next };
                          })
                        }
                        className="w-full rounded-xl bg-white border border-emerald-400 px-3 py-1.5 font-display font-bold text-emerald-900"
                        placeholder="Tên nhóm/rổ chủ đề..."
                      />
                      <label className="block text-[11px] font-bold text-slate-500">
                        Các thẻ từ thuộc nhóm này (ngăn cách bằng dấu phẩy):
                      </label>
                      <textarea
                        rows={2}
                        value={grp.items.join(', ')}
                        onChange={(e) =>
                          updateQuestion((q) => {
                            const next = [...(q.groups || [])];
                            next[gIdx] = {
                              ...next[gIdx],
                              items: e.target.value
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean),
                            };
                            return { ...q, groups: next };
                          })
                        }
                        className="w-full rounded-xl bg-white border border-slate-300 px-3 py-1.5 text-sm font-semibold"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Pedagogical Explanation Field */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                GIẢI THÍCH LÝ DO ĐÚNG / SAI CHO HỌC SINH LỚP 1
              </label>
              <textarea
                rows={2}
                value={activeQ.explanation}
                onChange={(e) => updateQuestion((q) => ({ ...q, explanation: e.target.value }))}
                className="w-full rounded-2xl bg-emerald-50/40 border border-emerald-300 px-4 py-2.5 text-sm font-semibold text-slate-800"
                placeholder="Giải thích ngắn gọn, dễ hiểu vì sao đáp án chuẩn lại đúng..."
              />
            </div>
          </div>
        )}
      </div>

      {/* MANUAL PDF CROPPER MODAL */}
      {cropTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-emerald-200 overflow-hidden animate-pop">
            <div className="px-6 py-4 bg-emerald-800 text-white flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-lg">
                  Cắt Ảnh Thủ Công Từ Trang PDF Gốc — {cropTarget.label}
                </h3>
                <p className="text-xs text-emerald-100">
                  Kéo chuột khoanh vùng trực tiếp trên trang PDF để cắt chính xác hình minh họa (tự động gọt viền trắng thừa).
                </p>
              </div>
              <button
                onClick={() => setCropTarget(null)}
                className="p-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Page selector bar */}
            <div className="px-6 py-3 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 overflow-x-auto">
                <span className="text-xs font-bold text-slate-600 whitespace-nowrap">
                  Chọn trang PDF:
                </span>
                {draftExam.pdfPages.map((_, pIdx) => (
                  <button
                    key={pIdx}
                    onClick={() => {
                      setCropPageIndex(pIdx);
                      setDragStart(null);
                      setDragCurrent(null);
                    }}
                    className={`px-3 py-1 rounded-xl text-xs font-bold tabular-nums whitespace-nowrap ${
                      cropPageIndex === pIdx
                        ? 'bg-emerald-700 text-white'
                        : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Trang {pIdx + 1}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCropTarget(null)}
                  className="btn-3d-white px-4 py-1.5 rounded-xl font-display font-bold text-xs text-slate-700"
                >
                  Hủy
                </button>
                <button
                  onClick={handleConfirmManualCrop}
                  className="btn-3d-emerald px-4 py-1.5 rounded-xl font-display font-bold text-xs text-white flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>Cắt & Áp Dụng Hình Này</span>
                </button>
              </div>
            </div>

            {/* Interactive Crop Canvas Area */}
            <div className="p-6 overflow-auto flex-1 flex justify-center bg-slate-800/90 select-none">
              <div
                className="relative inline-block cursor-crosshair"
                onMouseDown={(e) => {
                  e.preventDefault();
                  const coords = getRelativeCoords(e);
                  setDragStart(coords);
                  setDragCurrent(coords);
                  setIsDraggingCrop(true);
                }}
                onMouseMove={(e) => {
                  if (!isDraggingCrop) return;
                  setDragCurrent(getRelativeCoords(e));
                }}
                onMouseUp={() => {
                  setIsDraggingCrop(false);
                }}
              >
                <img
                  ref={cropImgRef}
                  src={draftExam.pdfPages[cropPageIndex]}
                  alt={`Trang PDF ${cropPageIndex + 1}`}
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className="max-w-full max-h-[64vh] object-contain rounded-lg shadow-lg"
                />
                {dragStart && dragCurrent && (
                  <div
                    style={{
                      left: Math.min(dragStart.x, dragCurrent.x),
                      top: Math.min(dragStart.y, dragCurrent.y),
                      width: Math.abs(dragCurrent.x - dragStart.x),
                      height: Math.abs(dragCurrent.y - dragStart.y),
                    }}
                    className="absolute border-2 border-amber-400 bg-amber-400/25 pointer-events-none rounded-xs shadow-sm"
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
