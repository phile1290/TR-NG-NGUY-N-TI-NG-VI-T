import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Flame,
  Maximize2,
  Minimize2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import { ExamSet, OrderItem, Question, UserAnswersMap, UserAnswerValue } from '../types';
import { enterBrowserFullscreen, exitBrowserFullscreen, isBrowserFullscreen } from '../utils/fullscreen';
import { soundFX, speakVietnameseQuestion, stopSpeakingVietnamese } from '../utils/soundAndSpeech';

interface ExamRoomViewProps {
  exam: ExamSet;
  questionFilterIds?: string[] | null; // If retrying only wrong questions
  onFinishExam: (answers: UserAnswersMap, elapsedSeconds: number) => void;
  onExitExam: () => void;
  onZoomImage: (src: string, title?: string) => void;
}

const PAIR_BADGE_COLORS = [
  'bg-emerald-600 text-white border-emerald-700',
  'bg-amber-500 text-amber-950 border-amber-600',
  'bg-sky-600 text-white border-sky-700',
  'bg-rose-600 text-white border-rose-700',
  'bg-purple-600 text-white border-purple-700',
  'bg-teal-600 text-white border-teal-700',
];

function isQuestionAnswered(q: Question, val: UserAnswerValue): boolean {
  if (val === undefined || val === null) return false;
  if (q.type === 'single') return Boolean(String(val).trim());
  if (q.type === 'multi') return Array.isArray(val) && val.length > 0;
  if (q.type === 'fill' || q.type === 'drag_fill' || q.type === 'dropdown') {
    return Array.isArray(val) && val.some((v) => Boolean(String(v || '').trim()));
  }
  if (q.type === 'order') {
    return Array.isArray(val) && val.length > 0;
  }
  if (q.type === 'match' || q.type === 'group') {
    return typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length > 0;
  }
  return false;
}

export const ExamRoomView: React.FC<ExamRoomViewProps> = ({
  exam,
  questionFilterIds,
  onFinishExam,
  onExitExam,
  onZoomImage,
}) => {
  const activeQuestions = useMemo(() => {
    if (questionFilterIds && questionFilterIds.length > 0) {
      const filtered = exam.questions.filter((q) => questionFilterIds.includes(q.id));
      return filtered.length > 0 ? filtered : exam.questions;
    }
    return exam.questions;
  }, [exam.questions, questionFilterIds]);

  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<UserAnswersMap>({});

  // Psychological support controls for Grade 1 students
  const [code123Enabled, setCode123Enabled] = useState(true);
  const [lockCountdown, setLockCountdown] = useState(3);
  const [showTimer, setShowTimer] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isBrowserFullscreen());

  useEffect(() => {
    const syncFs = () => setIsFullscreen(isBrowserFullscreen());
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    document.addEventListener('mozfullscreenchange', syncFs);
    document.addEventListener('MSFullscreenChange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      document.removeEventListener('mozfullscreenchange', syncFs);
      document.removeEventListener('MSFullscreenChange', syncFs);
    };
  }, []);

  const handleToggleFullscreen = () => {
    if (isBrowserFullscreen()) {
      exitBrowserFullscreen();
    } else {
      enterBrowserFullscreen();
    }
  };

  // Exam timer state
  const totalDurationSeconds = (exam.durationMinutes || 30) * 60;
  const [remainingSeconds, setRemainingSeconds] = useState(totalDurationSeconds);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // "Nghỉ 10 giây — Thổi nến" (Candle breathing focus reset) modal state
  const [candleModalOpen, setCandleModalOpen] = useState(false);
  const [candleCycle, setCandleCycle] = useState(1); // 1 or 2
  const [candlePhase, setCandlePhase] = useState<'inhale' | 'blow' | 'done'>('inhale');
  const [candleTimer, setCandleTimer] = useState(3);

  // Custom Submit / Exit confirmation modal
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);

  // Interactive helper states for Match, DragFill, Group
  const [selectedLeftPairId, setSelectedLeftPairId] = useState<string | null>(null);
  const [selectedBankWord, setSelectedBankWord] = useState<string | null>(null);
  const [selectedGroupItem, setSelectedGroupItem] = useState<string | null>(null);
  const [draggedOrderIdx, setDraggedOrderIdx] = useState<number | null>(null);

  const currentQ = activeQuestions[currentIdx] || activeQuestions[0];

  // Shuffle right column for Match & shuffle initial order for Order questions deterministically per question
  const shuffledMatchRights = useMemo(() => {
    if (!currentQ || currentQ.type !== 'match' || !currentQ.pairs) return [];
    const list = [...currentQ.pairs];
    // Deterministic rotate/shuffle so right column isn't already aligned 1-1
    if (list.length > 1) {
      const rotated = [...list.slice(1), list[0]];
      return rotated;
    }
    return list;
  }, [currentQ]);

  // Initialize shuffled order items for 'order' questions if not yet in answers
  useEffect(() => {
    if (!currentQ) return;
    setSelectedLeftPairId(null);
    setSelectedBankWord(null);
    setSelectedGroupItem(null);
    stopSpeakingVietnamese();
    setIsSpeaking(false);

    if (currentQ.type === 'order' && currentQ.orderItems && currentQ.orderItems.length > 1) {
      setAnswers((prev) => {
        if (Array.isArray(prev[currentQ.id]) && (prev[currentQ.id] as string[]).length === currentQ.orderItems!.length) {
          return prev;
        }
        // Provide a shuffled starting order so the child actively arranges them
        const ids = currentQ.orderItems!.map((item) => item.id);
        const reversed = [...ids].reverse();
        const initialOrder =
          reversed.every((id, i) => id === ids[i]) && ids.length > 1
            ? [ids[1], ids[0], ...ids.slice(2)]
            : reversed;
        return { ...prev, [currentQ.id]: initialOrder };
      });
    }
  }, [currentQ]);

  // "Mật mã 1-2-3" 3-second gentle anti-rush countdown when switching to a new question
  useEffect(() => {
    if (!code123Enabled) {
      setLockCountdown(0);
      return;
    }
    setLockCountdown(3);
    const interval = setInterval(() => {
      setLockCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          soundFX.playUnlock();
          return 0;
        }
        soundFX.playTick();
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [currentIdx, code123Enabled]);

  // Main Exam Countdown Timer (pauses when Candle modal is open)
  useEffect(() => {
    if (candleModalOpen) return;
    const timer = setInterval(() => {
      setElapsedSeconds((e) => e + 1);
      setRemainingSeconds((rem) => {
        if (rem <= 1) {
          clearInterval(timer);
          return 0;
        }
        return rem - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [candleModalOpen]);

  // Auto-submit if time runs out
  useEffect(() => {
    if (remainingSeconds === 0) {
      stopSpeakingVietnamese();
      onFinishExam(answers, elapsedSeconds);
    }
  }, [remainingSeconds]);

  // Candle Breathing Guided Cycle: Hít sâu (3s) -> Thổi nến thật chậm (4s) x 2 cycles
  useEffect(() => {
    if (!candleModalOpen) return;
    if (candlePhase === 'done') return;

    const timer = setInterval(() => {
      setCandleTimer((prev) => {
        if (prev > 1) {
          return prev - 1;
        }
        // Transition phase
        if (candlePhase === 'inhale') {
          setCandlePhase('blow');
          soundFX.playBreathTone(false);
          return 4;
        } else if (candlePhase === 'blow') {
          if (candleCycle < 2) {
            setCandleCycle((c) => c + 1);
            setCandlePhase('inhale');
            soundFX.playBreathTone(true);
            return 3;
          } else {
            setCandlePhase('done');
            soundFX.playSelect();
            return 0;
          }
        }
        return 0;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [candleModalOpen, candlePhase, candleCycle]);

  const openCandleFocusReset = () => {
    stopSpeakingVietnamese();
    setIsSpeaking(false);
    setCandleCycle(1);
    setCandlePhase('inhale');
    setCandleTimer(3);
    setCandleModalOpen(true);
    soundFX.playBreathTone(true);
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    soundFX.enabled = next;
  };

  const handleSpeakQuestion = () => {
    if (!currentQ) return;
    if (isSpeaking) {
      stopSpeakingVietnamese();
      setIsSpeaking(false);
      return;
    }
    speakVietnameseQuestion({
      prompt: currentQ.prompt,
      subPrompt: currentQ.subPrompt,
      sentence: currentQ.sentence,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
    });
  };

  const isLockedBy123 = code123Enabled && lockCountdown > 0;

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const answeredCount = useMemo(() => {
    return activeQuestions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  }, [activeQuestions, answers]);

  const progressPercent = Math.round(((currentIdx + 1) / activeQuestions.length) * 100);

  // Handlers for each of the 8 question types
  const handleSelectSingle = (optId: string) => {
    if (isLockedBy123) return;
    soundFX.playSelect();
    setAnswers((prev) => ({ ...prev, [currentQ.id]: optId }));
  };

  const handleToggleMulti = (optId: string) => {
    if (isLockedBy123) return;
    soundFX.playSelect();
    setAnswers((prev) => {
      const curr = Array.isArray(prev[currentQ.id]) ? [...(prev[currentQ.id] as string[])] : [];
      const exists = curr.includes(optId);
      const next = exists ? curr.filter((x) => x !== optId) : [...curr, optId];
      return { ...prev, [currentQ.id]: next };
    });
  };

  const handleUpdateBlankAt = (blankIdx: number, val: string) => {
    setAnswers((prev) => {
      const curr = Array.isArray(prev[currentQ.id]) ? [...(prev[currentQ.id] as string[])] : [];
      curr[blankIdx] = val;
      return { ...prev, [currentQ.id]: curr };
    });
  };

  const handleMatchClickRight = (rightPairId: string) => {
    if (isLockedBy123) return;
    if (!selectedLeftPairId) return;
    soundFX.playSelect();
    setAnswers((prev) => {
      const curr =
        typeof prev[currentQ.id] === 'object' && !Array.isArray(prev[currentQ.id])
          ? { ...(prev[currentQ.id] as Record<string, string>) }
          : {};
      // Remove any existing link pointing to rightPairId
      Object.keys(curr).forEach((k) => {
        if (curr[k] === rightPairId) delete curr[k];
      });
      curr[selectedLeftPairId] = rightPairId;
      return { ...prev, [currentQ.id]: curr };
    });
    setSelectedLeftPairId(null);
  };

  const handleMoveOrderItem = (fromIdx: number, toIdx: number) => {
    if (isLockedBy123) return;
    if (!currentQ.orderItems) return;
    const currIds = Array.isArray(answers[currentQ.id])
      ? [...(answers[currentQ.id] as string[])]
      : currentQ.orderItems.map((i) => i.id);
    if (toIdx < 0 || toIdx >= currIds.length) return;
    soundFX.playClick();
    const [moved] = currIds.splice(fromIdx, 1);
    currIds.splice(toIdx, 0, moved);
    setAnswers((prev) => ({ ...prev, [currentQ.id]: currIds }));
  };

  const handleAssignToGroup = (itemText: string, groupId: string) => {
    if (isLockedBy123) return;
    soundFX.playSelect();
    setAnswers((prev) => {
      const curr =
        typeof prev[currentQ.id] === 'object' && !Array.isArray(prev[currentQ.id])
          ? { ...(prev[currentQ.id] as Record<string, string>) }
          : {};
      curr[itemText] = groupId;
      return { ...prev, [currentQ.id]: curr };
    });
    setSelectedGroupItem(null);
  };

  const handleUnassignFromGroup = (itemText: string) => {
    if (isLockedBy123) return;
    soundFX.playClick();
    setAnswers((prev) => {
      const curr =
        typeof prev[currentQ.id] === 'object' && !Array.isArray(prev[currentQ.id])
          ? { ...(prev[currentQ.id] as Record<string, string>) }
          : {};
      delete curr[itemText];
      return { ...prev, [currentQ.id]: curr };
    });
  };

  return (
    <div className="min-h-screen w-full max-w-[1600px] mx-auto px-4 sm:px-8 py-4 sm:py-6 space-y-5">
      {/* Top Game HUD & Psychological Support Toolbar */}
      <div className="bg-white rounded-3xl border-2 border-emerald-200/90 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Exam Title & Progress */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setConfirmExitOpen(true)}
              className="btn-3d-white px-3 py-2 rounded-2xl font-display font-bold text-xs text-slate-700 flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Thoát</span>
            </button>
            <div>
              <h2 className="font-display font-extrabold text-lg sm:text-xl text-emerald-950 truncate max-w-xs sm:max-w-md">
                {exam.title}
              </h2>
              <div className="flex items-center gap-2 text-xs font-bold text-slate-500 tabular-nums">
                <span>{exam.grade}</span>
                <span>·</span>
                <span>
                  Đã làm {answeredCount}/{activeQuestions.length} câu
                </span>
              </div>
            </div>
          </div>

          {/* Psychological Support Controls for Grade 1 */}
          <div className="flex flex-wrap items-center gap-2">
            {/* 1. Toggle Mật mã 1-2-3 */}
            <button
              onClick={() => setCode123Enabled((v) => !v)}
              className={`px-3.5 py-2 rounded-2xl font-display font-bold text-xs flex items-center gap-1.5 transition-all whitespace-nowrap border-2 ${
                code123Enabled
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-500 shadow-xs'
                  : 'bg-slate-100 text-slate-600 border-slate-300'
              }`}
              title="Bật/tắt chế độ chống bấm vội 3 giây khi chuyển câu"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Mật mã 1-2-3: {code123Enabled ? 'BẬT' : 'TẮT'}</span>
            </button>

            {/* 2. Nút Nghỉ 10 giây — Thổi nến */}
            <button
              onClick={openCandleFocusReset}
              className="btn-3d-amber px-3.5 py-2 rounded-2xl font-display font-bold text-xs text-amber-950 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Flame className="w-4 h-4 text-rose-600 fill-amber-500" />
              <span>Nghỉ 10 giây — Thổi nến</span>
            </button>

            {/* 3. Nút Ẩn/Hiện đồng hồ đếm ngược */}
            <div className="flex items-center bg-slate-100 border border-slate-200 rounded-2xl p-1 gap-1">
              {showTimer && (
                <div className="flex items-center gap-1.5 px-2.5 py-1 bg-white rounded-xl font-display font-extrabold text-sm text-emerald-900 tabular-nums shadow-2xs">
                  <Clock className="w-4 h-4 text-amber-500" />
                  <span>{formatTime(remainingSeconds)}</span>
                </div>
              )}
              <button
                onClick={() => setShowTimer((v) => !v)}
                className="px-2.5 py-1 rounded-xl text-xs font-bold text-slate-700 hover:bg-white transition-colors flex items-center gap-1 whitespace-nowrap"
                title="Ẩn đồng hồ khi luyện tập ở nhà để bé không bị áp lực thời gian"
              >
                {showTimer ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showTimer ? 'Ẩn giờ' : 'Hiện giờ'}</span>
              </button>
            </div>

            {/* 4. Sound On/Off */}
            <button
              onClick={toggleSound}
              className="p-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
              title={soundEnabled ? 'Tắt âm thanh tương tác' : 'Bật âm thanh tương tác'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-emerald-700" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            </button>

            {/* 5. Toàn màn hình */}
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className={`px-3 py-2 rounded-2xl font-display font-bold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap border-2 ${
                isFullscreen
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-500'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
              }`}
              title={isFullscreen ? 'Thoát chế độ toàn màn hình' : 'Hiển thị trò chơi toàn màn hình'}
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4 text-emerald-700" />
              ) : (
                <Maximize2 className="w-4 h-4 text-emerald-700" />
              )}
              <span>{isFullscreen ? 'Thu nhỏ' : 'Toàn màn hình'}</span>
            </button>
          </div>
        </div>

        {/* Vibrant Progress Bar */}
        <div className="w-full h-3 bg-emerald-100 rounded-full overflow-hidden p-0.5">
          <div
            style={{ width: `${progressPercent}%` }}
            className="h-full bg-gradient-to-r from-emerald-600 via-emerald-500 to-amber-400 rounded-full transition-all duration-300"
          />
        </div>
      </div>

      {/* Main 2-Column Exam Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column (8 cols): Active Question Card */}
        {currentQ && (
          <div
            key={currentQ.id}
            className="lg:col-span-8 bg-white rounded-3xl border-2 border-emerald-200/90 shadow-md p-5 sm:p-7 space-y-6 animate-pop"
          >
            {/* Visual Reminder Bar: Chế độ "Mật mã 1-2-3" (Chống bấm vội) */}
            {code123Enabled && (
              <div className="bg-gradient-to-r from-emerald-800 via-emerald-700 to-teal-700 text-white rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 shadow-xs">
                <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-display font-bold">
                  <span className="bg-amber-400 text-amber-950 px-2.5 py-0.5 rounded-lg font-extrabold">
                    Mật mã 1-2-3
                  </span>
                  <span>1. Đề cho gì?</span>
                  <span className="text-amber-300">➔</span>
                  <span>2. Đề hỏi gì?</span>
                  <span className="text-amber-300">➔</span>
                  <span className="underline decoration-amber-300 decoration-2 underline-offset-4">
                    3. Khớp rồi mới bấm!
                  </span>
                </div>

                {lockCountdown > 0 ? (
                  <div className="bg-amber-400 text-amber-950 px-3 py-1 rounded-xl font-display font-extrabold text-xs flex items-center gap-1.5 shrink-0 animate-pulse tabular-nums">
                    <span>Đọc kỹ đề nhé: {lockCountdown}s</span>
                  </div>
                ) : (
                  <div className="bg-emerald-950/40 text-emerald-100 px-3 py-1 rounded-xl font-display font-bold text-xs shrink-0">
                    Sẵn sàng chọn đáp án!
                  </div>
                )}
              </div>
            )}

            {/* Question Header + Vietnamese Text-to-Speech Button */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="bg-emerald-700 text-white font-display font-extrabold text-lg px-4 py-1.5 rounded-2xl shadow-xs tabular-nums">
                  Câu {currentIdx + 1} / {activeQuestions.length}
                </span>
                <span className="text-xs font-bold text-slate-500">
                  +10 điểm
                </span>
              </div>

              <button
                type="button"
                onClick={handleSpeakQuestion}
                className={`btn-3d-amber px-4 py-2 rounded-2xl font-display font-bold text-xs sm:text-sm text-amber-950 flex items-center gap-2 whitespace-nowrap ${
                  isSpeaking ? 'ring-2 ring-rose-500' : ''
                }`}
              >
                <Volume2 className={`w-4 h-4 ${isSpeaking ? 'animate-bounce text-rose-700' : ''}`} />
                <span>{isSpeaking ? 'Đang đọc đề (Bấm để dừng)' : 'Nghe đọc to đề bài'}</span>
              </button>
            </div>

            {/* Primary Prompt */}
            <div className="space-y-3">
              <h3 className="font-body font-extrabold text-xl sm:text-2xl text-slate-900 leading-relaxed">
                {currentQ.prompt}
              </h3>

              {/* ANTI-ERROR RULE 1: Prominent SubPrompt Box (Nền vàng kem, viền cam, chữ đậm lớn) */}
              {currentQ.subPrompt && currentQ.subPrompt.trim().length > 0 && (
                <div className="bg-[#FFF9DB] border-2 border-[#F59E0B] rounded-2xl p-4 shadow-xs">
                  <div className="text-xs font-extrabold text-amber-800 mb-1 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-amber-600" />
                    <span>DỮ KIỆN QUAN TRỌNG CỦA ĐỀ BÀI:</span>
                  </div>
                  <p className="font-body font-extrabold text-lg sm:text-xl text-amber-950 leading-relaxed">
                    {currentQ.subPrompt}
                  </p>
                </div>
              )}
            </div>

            {/* Main Question Illustration (Crisp HD - Click to Zoom) */}
            {currentQ.mainImage && (
              <div className="bg-[#FFFDF7] border-2 border-emerald-100 rounded-3xl p-4 sm:p-5 flex flex-col items-center gap-2">
                <div
                  onClick={() => onZoomImage(currentQ.mainImage!, `Hình minh họa Câu ${currentIdx + 1} (Chất lượng HD)`)}
                  className="relative group cursor-zoom-in w-full flex justify-center"
                >
                  <img
                    src={currentQ.mainImage}
                    alt={`Minh họa câu ${currentIdx + 1}`}
                    referrerPolicy="no-referrer"
                    className="max-h-[380px] sm:max-h-[460px] w-auto max-w-full object-contain rounded-2xl shadow-sm bg-white p-1.5 border border-slate-100 transition-transform group-hover:scale-[1.01]"
                  />
                  <span className="absolute bottom-3 right-3 bg-slate-900/80 text-white text-xs font-bold px-3 py-1.5 rounded-xl flex items-center gap-1.5 opacity-90 group-hover:opacity-100 shadow-sm">
                    <ZoomIn className="w-3.5 h-3.5" />
                    <span>Phóng to HD</span>
                  </span>
                </div>
              </div>
            )}

            {/* 8 STANDARDIZED QUESTION INTERACTION ZONES */}

            {/* 1 & 2: SINGLE & MULTI CHOICE */}
            {(currentQ.type === 'single' || currentQ.type === 'multi') && (
              <div className="space-y-2.5">
                {currentQ.type === 'multi' && (
                  <p className="text-xs font-bold text-emerald-800">
                    * Câu hỏi chọn nhiều đáp án: Con có thể bấm chọn nhiều thẻ đúng nhé!
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(currentQ.options || []).map((opt) => {
                    const isSelected =
                      currentQ.type === 'single'
                        ? answers[currentQ.id] === opt.id
                        : Array.isArray(answers[currentQ.id]) &&
                          (answers[currentQ.id] as string[]).includes(opt.id);

                    return (
                      <div
                        key={opt.id}
                        onClick={() =>
                          currentQ.type === 'single'
                            ? handleSelectSingle(opt.id)
                            : handleToggleMulti(opt.id)
                        }
                        role="button"
                        tabIndex={0}
                        className={`group relative rounded-3xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between gap-3 select-none ${
                          isLockedBy123 ? 'opacity-65 cursor-not-allowed' : ''
                        } ${
                          isSelected
                            ? 'bg-emerald-50 border-emerald-600 shadow-[0_5px_0_#047857]'
                            : 'bg-white border-slate-200 hover:border-amber-400 hover:bg-amber-50/30 shadow-[0_4px_0_#cbd5e1]'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className={`w-10 h-10 rounded-2xl font-display font-extrabold text-lg flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? 'bg-emerald-600 text-white'
                                : 'bg-amber-100 text-amber-950 group-hover:bg-amber-300'
                            }`}
                          >
                            {opt.id}
                          </span>
                          {/* ANTI-ERROR RULE 3: Never display opt.label if opt.text is empty! */}
                          {opt.text && (
                            <span className="font-body font-bold text-lg sm:text-xl text-slate-900">
                              {opt.text}
                            </span>
                          )}
                        </div>

                        {opt.image && (
                          <div className="relative bg-white rounded-2xl border border-slate-100 p-2 flex justify-center">
                            <img
                              src={opt.image}
                              alt={`Phương án ${opt.id}`}
                              referrerPolicy="no-referrer"
                              className="max-h-44 sm:max-h-48 object-contain rounded-xl"
                            />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onZoomImage(opt.image!, `Phương án ${opt.id}`);
                              }}
                              className="absolute bottom-1.5 right-1.5 bg-slate-900/70 text-white p-1.5 rounded-lg hover:bg-slate-900"
                              title="Phóng to hình"
                            >
                              <ZoomIn className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3: FILL IN THE BLANK ([BLANK]) */}
            {currentQ.type === 'fill' && (
              <div className="bg-emerald-50/60 border-2 border-emerald-200 rounded-3xl p-5 space-y-4">
                <div className="font-body font-bold text-xl sm:text-2xl text-slate-900 leading-loose flex flex-wrap items-center gap-2">
                  {(() => {
                    const rawSentence = currentQ.sentence || '';
                    const parts = rawSentence.split('[BLANK]');
                    const currAns = Array.isArray(answers[currentQ.id])
                      ? (answers[currentQ.id] as string[])
                      : [];

                    if (parts.length <= 1) {
                      return (
                        <div className="w-full space-y-2">
                          <p>{rawSentence}</p>
                          <input
                            type="text"
                            disabled={isLockedBy123}
                            value={currAns[0] || ''}
                            onChange={(e) => handleUpdateBlankAt(0, e.target.value)}
                            placeholder="Nhập câu trả lời của con..."
                            className="w-full sm:w-80 bg-white border-2 border-amber-400 focus:border-emerald-600 rounded-2xl px-4 py-2 font-body font-extrabold text-xl text-emerald-950 focus:outline-none shadow-inner"
                          />
                        </div>
                      );
                    }

                    return parts.map((segment, idx) => (
                      <React.Fragment key={idx}>
                        <span>{segment}</span>
                        {idx < parts.length - 1 && (
                          <input
                            type="text"
                            disabled={isLockedBy123}
                            value={currAns[idx] || ''}
                            onChange={(e) => handleUpdateBlankAt(idx, e.target.value)}
                            placeholder={`Ô trống ${idx + 1}...`}
                            className="inline-block w-44 sm:w-52 bg-white border-2 border-amber-400 focus:border-emerald-600 rounded-2xl px-3.5 py-1.5 font-body font-extrabold text-xl text-center text-emerald-950 focus:outline-none shadow-inner"
                          />
                        )}
                      </React.Fragment>
                    ));
                  })()}
                </div>
              </div>
            )}

            {/* 4: DROPDOWN IN SENTENCE ([DROPDOWN_0], [DROPDOWN_1]...) */}
            {currentQ.type === 'dropdown' && (
              <div className="bg-emerald-50/60 border-2 border-emerald-200 rounded-3xl p-5 space-y-3">
                <div className="font-body font-bold text-xl sm:text-2xl text-slate-900 leading-loose flex flex-wrap items-center gap-2">
                  {(() => {
                    const rawSentence = currentQ.sentence || '';
                    const tokens = rawSentence.split(/(\[DROPDOWN_\d+\])/g);
                    const currAns = Array.isArray(answers[currentQ.id])
                      ? (answers[currentQ.id] as string[])
                      : [];

                    return tokens.map((tok, i) => {
                      const match = tok.match(/^\[DROPDOWN_(\d+)\]$/);
                      if (!match) {
                        return <span key={i}>{tok}</span>;
                      }
                      const dIdx = Number(match[1]);
                      const ddConfig =
                        (currentQ.dropdowns || []).find((d) => d.index === dIdx) ||
                        (currentQ.dropdowns || [])[dIdx];
                      const optionsList = ddConfig?.options || [];

                      return (
                        <select
                          key={i}
                          disabled={isLockedBy123}
                          value={currAns[dIdx] || ''}
                          onChange={(e) => {
                            soundFX.playSelect();
                            handleUpdateBlankAt(dIdx, e.target.value);
                          }}
                          className={`inline-block rounded-2xl border-2 px-4 py-1.5 font-body font-extrabold text-xl transition-colors cursor-pointer focus:outline-none ${
                            currAns[dIdx]
                              ? 'bg-emerald-600 text-white border-emerald-800 shadow-xs'
                              : 'bg-amber-100 text-amber-950 border-amber-400'
                          }`}
                        >
                          <option value="">-- Chọn từ --</option>
                          {optionsList.map((optStr, oIdx) => (
                            <option key={oIdx} value={optStr} className="bg-white text-slate-900 font-bold">
                              {optStr}
                            </option>
                          ))}
                        </select>
                      );
                    });
                  })()}
                </div>
              </div>
            )}

            {/* 5: MATCH 2 COLUMNS (GHÉP CẶP 2 CỘT) */}
            {currentQ.type === 'match' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-4 py-2.5 rounded-2xl border border-slate-200">
                  <span className="text-xs sm:text-sm font-bold text-slate-700">
                    Bấm 1 thẻ ở Cột Trái rồi bấm thẻ tương ứng ở Cột Phải để nối cặp:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.playClick();
                      setSelectedLeftPairId(null);
                      setAnswers((prev) => ({ ...prev, [currentQ.id]: {} }));
                    }}
                    className="text-xs font-bold text-rose-600 hover:bg-rose-50 px-3 py-1 rounded-xl flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Ghép lại từ đầu</span>
                  </button>
                </div>

                {(() => {
                  const pairs = currentQ.pairs || [];
                  const matchMap: Record<string, string> =
                    typeof answers[currentQ.id] === 'object' && !Array.isArray(answers[currentQ.id])
                      ? (answers[currentQ.id] as Record<string, string>)
                      : {};

                  return (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {/* Left Column */}
                      <div className="space-y-3">
                        <div className="text-xs font-display font-bold text-emerald-800 text-center">
                          CỘT TRÁI
                        </div>
                        {pairs.map((p, idx) => {
                          const isSelectedLeft = selectedLeftPairId === p.id;
                          const matchedRightId = matchMap[p.id];
                          const badgeColor = PAIR_BADGE_COLORS[idx % PAIR_BADGE_COLORS.length];

                          return (
                            <div
                              key={p.id}
                              onClick={() => {
                                if (isLockedBy123) return;
                                soundFX.playClick();
                                setSelectedLeftPairId(isSelectedLeft ? null : p.id);
                              }}
                              className={`rounded-2xl border-2 p-3.5 cursor-pointer transition-all flex items-center justify-between gap-3 ${
                                isSelectedLeft
                                  ? 'bg-amber-50 border-amber-500 ring-2 ring-amber-400 scale-[1.01]'
                                  : matchedRightId
                                  ? 'bg-emerald-50/60 border-emerald-500'
                                  : 'bg-white border-slate-200 hover:border-emerald-400'
                              }`}
                            >
                              <div className="flex items-center gap-3">
                                <span
                                  className={`px-2.5 py-1 rounded-xl font-display font-extrabold text-xs border ${badgeColor}`}
                                >
                                  #{idx + 1}
                                </span>
                                {p.leftImage && (
                                  <img
                                    src={p.leftImage}
                                    alt={`Thẻ trái ${idx + 1}`}
                                    referrerPolicy="no-referrer"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onZoomImage(p.leftImage!, `Cột trái #${idx + 1}`);
                                    }}
                                    className="h-24 w-28 sm:h-28 sm:w-32 object-contain rounded-xl bg-white border border-slate-100 p-1"
                                  />
                                )}
                                {/* Rule 3: Never show leftLabel if leftText is empty */}
                                {p.leftText && (
                                  <span className="font-body font-bold text-base sm:text-lg text-slate-900">
                                    {p.leftText}
                                  </span>
                                )}
                              </div>

                              {matchedRightId && (
                                <span className="text-xs font-bold text-emerald-700 bg-emerald-100 px-2.5 py-1 rounded-xl shrink-0">
                                  Đã nối
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Right Column */}
                      <div className="space-y-3">
                        <div className="text-xs font-display font-bold text-amber-800 text-center">
                          CỘT PHẢI
                        </div>
                        {shuffledMatchRights.map((rightP) => {
                          // Find which left pair (if any) is currently matched to this rightP.id
                          const matchedLeftIdx = pairs.findIndex((lp) => matchMap[lp.id] === rightP.id);
                          const matchedBadgeColor =
                            matchedLeftIdx >= 0
                              ? PAIR_BADGE_COLORS[matchedLeftIdx % PAIR_BADGE_COLORS.length]
                              : '';

                          return (
                            <div
                              key={rightP.id}
                              onClick={() => handleMatchClickRight(rightP.id)}
                              className={`rounded-2xl border-2 p-3.5 cursor-pointer transition-all flex items-center justify-between gap-3 ${
                                matchedLeftIdx >= 0
                                  ? 'bg-emerald-50/70 border-emerald-500'
                                  : selectedLeftPairId
                                  ? 'bg-amber-50/40 border-amber-300 hover:border-amber-500'
                                  : 'bg-white border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              <div className="flex items-center gap-3">
                                {rightP.rightImage && (
                                  <img
                                    src={rightP.rightImage}
                                    alt="Thẻ phải"
                                    referrerPolicy="no-referrer"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onZoomImage(rightP.rightImage!, 'Hình cột phải');
                                    }}
                                    className="h-24 w-28 sm:h-28 sm:w-32 object-contain rounded-xl bg-white border border-slate-100 p-1"
                                  />
                                )}
                                {rightP.rightText && (
                                  <span className="font-body font-bold text-base sm:text-lg text-slate-900">
                                    {rightP.rightText}
                                  </span>
                                )}
                              </div>

                              {matchedLeftIdx >= 0 && (
                                <span
                                  className={`px-3 py-1 rounded-xl font-display font-extrabold text-xs border shrink-0 ${matchedBadgeColor}`}
                                >
                                  Ghép với #{matchedLeftIdx + 1}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* 6: ORDER (SẮP XẾP THỨ TỰ — HỖ TRỢ CẢ KÉO THẢ LẪN BẤM NÚT LÊN/XUỐNG) */}
            {currentQ.type === 'order' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-4 py-2.5 rounded-2xl border border-slate-200">
                  <span className="text-xs sm:text-sm font-bold text-slate-700">
                    Kéo thả thẻ hoặc bấm nút Mũi tên Lên / Xuống để sắp xếp đúng thứ tự:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (!currentQ.orderItems) return;
                      soundFX.playClick();
                      const ids = currentQ.orderItems.map((i) => i.id).reverse();
                      setAnswers((prev) => ({ ...prev, [currentQ.id]: ids }));
                    }}
                    className="text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 px-3 py-1 rounded-xl flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Xếp lại</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(() => {
                    const items = currentQ.orderItems || [];
                    const currentOrderIds = Array.isArray(answers[currentQ.id])
                      ? (answers[currentQ.id] as string[])
                      : items.map((i) => i.id);

                    const orderedList: OrderItem[] = currentOrderIds
                      .map((id) => items.find((it) => it.id === id))
                      .filter((it): it is OrderItem => Boolean(it));

                    return orderedList.map((item, idx) => (
                      <div
                        key={item.id}
                        draggable={!isLockedBy123}
                        onDragStart={() => setDraggedOrderIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (draggedOrderIdx !== null && draggedOrderIdx !== idx) {
                            handleMoveOrderItem(draggedOrderIdx, idx);
                          }
                          setDraggedOrderIdx(null);
                        }}
                        className="bg-white rounded-3xl border-2 border-emerald-300 shadow-xs p-4 flex items-center justify-between gap-3 cursor-grab active:cursor-grabbing hover:border-emerald-500 transition-all"
                      >
                        <div className="flex items-center gap-3.5">
                          <span className="w-10 h-10 rounded-2xl bg-emerald-700 text-white font-display font-extrabold text-lg flex items-center justify-center shrink-0 tabular-nums">
                            {idx + 1}
                          </span>

                          {item.image && (
                            <img
                              src={item.image}
                              alt={`Thẻ thứ ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              onClick={() => onZoomImage(item.image!, `Thẻ vị trí ${idx + 1}`)}
                              className="h-28 w-32 object-contain rounded-2xl bg-amber-50/40 border border-amber-200/80 p-1.5 cursor-zoom-in"
                            />
                          )}

                          {/* ANTI-ERROR RULE 3: Never render item.label during the exam if item.text is empty! */}
                          {item.text && (
                            <span className="font-body font-extrabold text-lg sm:text-xl text-slate-900">
                              {item.text}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-col gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0 || isLockedBy123}
                            onClick={() => handleMoveOrderItem(idx, idx - 1)}
                            className="p-2 rounded-xl bg-slate-100 hover:bg-emerald-100 text-slate-700 disabled:opacity-35"
                            title="Đưa lên trước"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedList.length - 1 || isLockedBy123}
                            onClick={() => handleMoveOrderItem(idx, idx + 1)}
                            className="p-2 rounded-xl bg-slate-100 hover:bg-emerald-100 text-slate-700 disabled:opacity-35"
                            title="Hạ xuống sau"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ));
                  })()}
                </div>
              </div>
            )}

            {/* 7: GROUP (PHÂN LOẠI VÀO RỔ / NHÓM) */}
            {currentQ.type === 'group' && (
              <div className="space-y-5">
                {(() => {
                  const groups = currentQ.groups || [];
                  const allItems = groups.flatMap((g) => g.items);
                  const groupMap: Record<string, string> =
                    typeof answers[currentQ.id] === 'object' && !Array.isArray(answers[currentQ.id])
                      ? (answers[currentQ.id] as Record<string, string>)
                      : {};
                  const unassignedItems = allItems.filter((item) => !groupMap[item]);

                  return (
                    <>
                      {/* Unassigned word cards pool */}
                      <div className="bg-amber-50/70 border-2 border-amber-300 rounded-3xl p-4 space-y-3">
                        <div className="text-xs font-extrabold text-amber-900">
                          KHO THẺ TỪ CẦN PHÂN LOẠI (Kéo thả thẻ vào rổ hoặc Bấm chọn thẻ rồi bấm vào rổ):
                        </div>
                        {unassignedItems.length === 0 ? (
                          <p className="text-sm font-bold text-emerald-700">
                            Tuyệt vời! Con đã xếp hết các thẻ vào rổ. (Bấm vào thẻ trong rổ nếu muốn xếp lại)
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-2.5">
                            {unassignedItems.map((itemText) => {
                              const isPicked = selectedGroupItem === itemText;
                              return (
                                <button
                                  key={itemText}
                                  type="button"
                                  draggable={!isLockedBy123}
                                  onDragStart={(e) => e.dataTransfer.setData('text/plain', itemText)}
                                  onClick={() => {
                                    if (isLockedBy123) return;
                                    soundFX.playClick();
                                    setSelectedGroupItem(isPicked ? null : itemText);
                                  }}
                                  className={`px-4 py-2 rounded-2xl font-body font-extrabold text-base sm:text-lg border-2 transition-all cursor-pointer ${
                                    isPicked
                                      ? 'bg-amber-400 text-amber-950 border-amber-700 scale-105 shadow-md'
                                      : 'bg-white text-slate-900 border-amber-400 hover:bg-amber-100 shadow-xs'
                                  }`}
                                >
                                  {itemText}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Target Group Baskets */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {groups.map((grp) => {
                          const assignedHere = allItems.filter((it) => groupMap[it] === grp.id);
                          return (
                            <div
                              key={grp.id}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={(e) => {
                                e.preventDefault();
                                const itemText = e.dataTransfer.getData('text/plain');
                                if (itemText) handleAssignToGroup(itemText, grp.id);
                              }}
                              onClick={() => {
                                if (selectedGroupItem) {
                                  handleAssignToGroup(selectedGroupItem, grp.id);
                                }
                              }}
                              className={`rounded-3xl border-2 p-4 min-h-40 transition-all flex flex-col justify-between ${
                                selectedGroupItem
                                  ? 'bg-emerald-50/70 border-emerald-500 border-dashed cursor-pointer'
                                  : 'bg-slate-50 border-emerald-300'
                              }`}
                            >
                              <div className="space-y-3">
                                <div className="flex items-center justify-between border-b border-emerald-200 pb-2">
                                  <h4 className="font-display font-extrabold text-lg text-emerald-900">
                                    🧺 {grp.name}
                                  </h4>
                                  <span className="text-xs font-bold text-emerald-700 tabular-nums">
                                    {assignedHere.length} thẻ
                                  </span>
                                </div>

                                <div className="flex flex-wrap gap-2">
                                  {assignedHere.map((itemText) => (
                                    <button
                                      key={itemText}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleUnassignFromGroup(itemText);
                                      }}
                                      className="px-3.5 py-1.5 rounded-xl bg-emerald-700 text-white font-body font-bold text-base flex items-center gap-1.5 hover:bg-rose-600 transition-colors"
                                      title="Bấm để bỏ thẻ ra khỏi rổ"
                                    >
                                      <span>{itemText}</span>
                                      <span className="text-xs opacity-75">✕</span>
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {selectedGroupItem && (
                                <div className="text-xs font-bold text-emerald-700 text-center pt-2">
                                  + Bấm vào rổ này để thả thẻ "{selectedGroupItem}"
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

            {/* 8: DRAG_FILL (KÉO THẢ HOẶC BẤM CHỌN THẺ TỪ KHO TỪ VÀO Ô TRỐNG [DROP_0], [DROP_1]) */}
            {currentQ.type === 'drag_fill' && (
              <div className="space-y-5">
                {(() => {
                  const bankWords = currentQ.bank || currentQ.blanks || [];
                  const currAns = Array.isArray(answers[currentQ.id])
                    ? (answers[currentQ.id] as string[])
                    : [];

                  return (
                    <>
                      {/* Word Bank */}
                      <div className="bg-amber-50/80 border-2 border-amber-300 rounded-3xl p-4 space-y-2.5">
                        <div className="text-xs font-extrabold text-amber-900">
                          KHO TỪ GỢI Ý (Kéo thả từ xuống ô trống hoặc Bấm chọn 1 từ rồi bấm vào ô trống):
                        </div>
                        <div className="flex flex-wrap gap-2.5">
                          {bankWords.map((word, wIdx) => {
                            const isUsed = currAns.includes(word);
                            const isPicked = selectedBankWord === word;
                            return (
                              <button
                                key={`${word}_${wIdx}`}
                                type="button"
                                draggable={!isLockedBy123}
                                onDragStart={(e) => e.dataTransfer.setData('text/plain', word)}
                                onClick={() => {
                                  if (isLockedBy123) return;
                                  soundFX.playClick();
                                  setSelectedBankWord(isPicked ? null : word);
                                }}
                                className={`px-4 py-2 rounded-2xl font-body font-extrabold text-base sm:text-lg border-2 transition-all cursor-pointer ${
                                  isPicked
                                    ? 'bg-amber-400 text-amber-950 border-amber-700 scale-105 shadow-md'
                                    : isUsed
                                    ? 'bg-emerald-100 text-emerald-900 border-emerald-400'
                                    : 'bg-white text-slate-900 border-amber-400 hover:bg-amber-100 shadow-xs'
                                }`}
                              >
                                {word}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Sentence with Drop Zones */}
                      <div className="bg-emerald-50/60 border-2 border-emerald-200 rounded-3xl p-5">
                        <div className="font-body font-bold text-xl sm:text-2xl text-slate-900 leading-loose flex flex-wrap items-center gap-2">
                          {(() => {
                            const rawSentence = currentQ.sentence || '';
                            const tokens = rawSentence.split(/(\[DROP_\d+\])/g);

                            return tokens.map((tok, i) => {
                              const match = tok.match(/^\[DROP_(\d+)\]$/);
                              if (!match) {
                                return <span key={i}>{tok}</span>;
                              }
                              const dropIdx = Number(match[1]);
                              const filledWord = currAns[dropIdx] || '';

                              return (
                                <button
                                  key={i}
                                  type="button"
                                  onDragOver={(e) => e.preventDefault()}
                                  onDrop={(e) => {
                                    e.preventDefault();
                                    if (isLockedBy123) return;
                                    const word = e.dataTransfer.getData('text/plain');
                                    if (word) {
                                      soundFX.playSelect();
                                      handleUpdateBlankAt(dropIdx, word);
                                      setSelectedBankWord(null);
                                    }
                                  }}
                                  onClick={() => {
                                    if (isLockedBy123) return;
                                    if (selectedBankWord) {
                                      soundFX.playSelect();
                                      handleUpdateBlankAt(dropIdx, selectedBankWord);
                                      setSelectedBankWord(null);
                                    } else if (filledWord) {
                                      soundFX.playClick();
                                      handleUpdateBlankAt(dropIdx, '');
                                    }
                                  }}
                                  className={`inline-flex items-center justify-center min-w-36 px-4 py-1.5 rounded-2xl border-2 font-body font-extrabold text-xl transition-all ${
                                    filledWord
                                      ? 'bg-emerald-600 text-white border-emerald-800 shadow-xs'
                                      : selectedBankWord
                                      ? 'bg-amber-100 text-amber-900 border-amber-500 border-dashed animate-pulse'
                                      : 'bg-white text-slate-400 border-emerald-400 border-dashed'
                                  }`}
                                >
                                  {filledWord || `Ô trống ${dropIdx + 1}`}
                                </button>
                              );
                            });
                          })()}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

            {/* Bottom Prev / Next Question Navigation Buttons */}
            <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-4">
              <button
                type="button"
                disabled={currentIdx === 0}
                onClick={() => {
                  soundFX.playClick();
                  setCurrentIdx((i) => Math.max(0, i - 1));
                }}
                className="btn-3d-white px-5 py-3 rounded-2xl font-display font-bold text-sm sm:text-base text-slate-700 flex items-center gap-2 disabled:opacity-40 whitespace-nowrap"
              >
                <ArrowLeft className="w-5 h-5" />
                <span>Câu trước</span>
              </button>

              {currentIdx < activeQuestions.length - 1 ? (
                <button
                  type="button"
                  disabled={isLockedBy123}
                  onClick={() => {
                    soundFX.playClick();
                    setCurrentIdx((i) => Math.min(activeQuestions.length - 1, i + 1));
                  }}
                  className="btn-3d-emerald px-6 py-3 rounded-2xl font-display font-bold text-sm sm:text-base text-white flex items-center gap-2 disabled:opacity-50 whitespace-nowrap"
                >
                  <span>{isLockedBy123 ? `Đợi ${lockCountdown}s đọc đề...` : 'Câu tiếp theo'}</span>
                  <ArrowRight className="w-5 h-5" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isLockedBy123}
                  onClick={() => {
                    soundFX.playSelect();
                    setConfirmSubmitOpen(true);
                  }}
                  className="btn-3d-amber px-7 py-3 rounded-2xl font-display font-extrabold text-base text-amber-950 flex items-center gap-2 disabled:opacity-50 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  <span>Nộp Bài Thi</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Right Column (4 cols): Question Navigator Map (Bản đồ câu hỏi) */}
        <div className="lg:col-span-4 bg-white rounded-3xl border-2 border-emerald-200/90 shadow-sm p-5 space-y-5">
          <div className="space-y-1">
            <h3 className="font-display font-extrabold text-lg text-emerald-950">
              Bản đồ câu hỏi
            </h3>
            <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-600">
              <span className="flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded-full bg-amber-400 border border-amber-600 inline-block" />
                <span>Đang làm</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded-full bg-emerald-600 inline-block" />
                <span>Đã làm ({answeredCount})</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded-full bg-white border-2 border-slate-300 inline-block" />
                <span>Chưa làm ({activeQuestions.length - answeredCount})</span>
              </span>
            </div>
          </div>

          {/* Circular Grid Map */}
          <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-5 gap-2.5">
            {activeQuestions.map((q, idx) => {
              const isCurrent = idx === currentIdx;
              const isDone = isQuestionAnswered(q, answers[q.id]);
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    soundFX.playClick();
                    setCurrentIdx(idx);
                  }}
                  className={`w-11 h-11 rounded-full font-display font-extrabold text-sm flex items-center justify-center transition-all tabular-nums ${
                    isCurrent
                      ? 'bg-amber-400 text-amber-950 border-2 border-amber-700 shadow-md scale-110'
                      : isDone
                      ? 'bg-emerald-600 text-white border-2 border-emerald-800 shadow-xs'
                      : 'bg-white text-slate-700 border-2 border-slate-300 hover:border-emerald-500'
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-slate-200 space-y-3">
            <button
              type="button"
              onClick={() => {
                soundFX.playSelect();
                setConfirmSubmitOpen(true);
              }}
              className="w-full btn-3d-emerald py-3.5 rounded-2xl font-display font-extrabold text-base text-white flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-5 h-5" />
              <span>Nộp Bài & Xem Điểm</span>
            </button>
          </div>
        </div>
      </div>

      {/* MODAL 1: "NGHỈ 10 GIÂY — THỔI NẾN" (RESET SỰ TẬP TRUNG) */}
      {candleModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFDF5] rounded-3xl max-w-md w-full p-6 text-center space-y-5 border-2 border-amber-300 shadow-2xl animate-pop">
            <div className="space-y-1">
              <span className="text-xs font-extrabold text-emerald-700">
                GÓC THƯ GIÃN TRẠNG NGUYÊN NHÍ (ĐỒNG HỒ ĐÃ TẠM DỪNG)
              </span>
              <h3 className="font-display font-extrabold text-2xl text-slate-900">
                Nghỉ 10 Giây — Thổi Nến Tỉnh Táo
              </h3>
              <p className="text-xs font-semibold text-slate-600">
                Nhịp {candleCycle} / 2: Hít sâu 3 giây rồi thổi nến thật chậm 4 giây nhé!
              </p>
            </div>

            {/* Cute Animated Candle SVG */}
            <div className="py-4 flex flex-col items-center justify-center">
              <div className="w-40 h-44 bg-amber-50 rounded-full border-2 border-amber-200 flex items-center justify-center relative shadow-inner">
                <svg viewBox="0 0 120 150" className="w-32 h-36">
                  {/* Candle Flame */}
                  {candlePhase !== 'done' ? (
                    <g
                      className={
                        candlePhase === 'blow' ? 'animate-flame-blow' : 'animate-flame'
                      }
                    >
                      <path
                        d="M60,15 C72,32 74,48 60,55 C46,48 48,32 60,15 Z"
                        fill="#F59E0B"
                      />
                      <path
                        d="M60,25 C67,36 68,46 60,52 C52,46 53,36 60,25 Z"
                        fill="#FEF08A"
                      />
                    </g>
                  ) : (
                    <path
                      d="M60,50 Q55,35 63,25 Q68,15 58,8"
                      fill="none"
                      stroke="#94A3B8"
                      strokeWidth="3"
                      strokeLinecap="round"
                    />
                  )}
                  {/* Wick */}
                  <line x1="60" y1="53" x2="60" y2="62" stroke="#334155" strokeWidth="3" />
                  {/* Candle Body */}
                  <rect
                    x="38"
                    y="62"
                    width="44"
                    height="72"
                    rx="10"
                    fill="#FB7185"
                    stroke="#E11D48"
                    strokeWidth="3"
                  />
                  {/* Cute Face on Candle */}
                  <circle cx="51" cy="90" r="3" fill="#1E293B" />
                  <circle cx="69" cy="90" r="3" fill="#1E293B" />
                  <path
                    d="M54,99 Q60,105 66,99"
                    fill="none"
                    stroke="#1E293B"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  {/* Candle Holder */}
                  <rect x="26" y="132" width="68" height="10" rx="5" fill="#FBBF24" />
                </svg>
              </div>

              <div className="mt-4">
                {candlePhase === 'inhale' && (
                  <div className="bg-emerald-100 text-emerald-950 px-5 py-2.5 rounded-2xl font-display font-extrabold text-lg">
                    🌿 Hít vào thật sâu... ({candleTimer}s)
                  </div>
                )}
                {candlePhase === 'blow' && (
                  <div className="bg-amber-100 text-amber-950 px-5 py-2.5 rounded-2xl font-display font-extrabold text-lg">
                    💨 Thổi nến thật chậm... ({candleTimer}s)
                  </div>
                )}
                {candlePhase === 'done' && (
                  <div className="bg-emerald-600 text-white px-5 py-2.5 rounded-2xl font-display font-extrabold text-lg">
                    ✨ Tuyệt vời! Não bộ đã tỉnh táo 100%!
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setCandleModalOpen(false)}
              className="w-full btn-3d-emerald py-3 rounded-2xl font-display font-extrabold text-base text-white"
            >
              Tiếp Tục Làm Bài Thi
            </button>
          </div>
        </div>
      )}

      {/* MODAL 2: CONFIRM SUBMIT EXAM */}
      {confirmSubmitOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-5 border-2 border-emerald-200 shadow-2xl animate-pop">
            <h3 className="font-display font-extrabold text-2xl text-emerald-950">
              Xác nhận nộp bài thi?
            </h3>
            <p className="text-sm font-semibold text-slate-700 leading-relaxed">
              Con đã hoàn thành{' '}
              <span className="font-extrabold text-emerald-700">
                {answeredCount} / {activeQuestions.length}
              </span>{' '}
              câu hỏi.
              {answeredCount < activeQuestions.length
                ? ` Còn ${activeQuestions.length - answeredCount} câu chưa làm, con có muốn kiểm tra lại trước khi nộp không?`
                : ' Con đã làm đầy đủ tất cả các câu hỏi!'}
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(false)}
                className="btn-3d-white px-4 py-2.5 rounded-2xl font-display font-bold text-sm text-slate-700"
              >
                Kiểm tra lại bài
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmSubmitOpen(false);
                  stopSpeakingVietnamese();
                  onFinishExam(answers, elapsedSeconds);
                }}
                className="btn-3d-emerald px-5 py-2.5 rounded-2xl font-display font-extrabold text-sm text-white"
              >
                Nộp Bài Ngay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: CONFIRM EXIT EXAM */}
      {confirmExitOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-5 border-2 border-rose-200 shadow-2xl animate-pop">
            <h3 className="font-display font-extrabold text-2xl text-slate-900">
              Tạm dừng và thoát phòng thi?
            </h3>
            <p className="text-sm font-semibold text-slate-600">
              Nếu thoát bây giờ, kết quả đang làm dở sẽ chưa được chấm điểm. Bạn có chắc muốn quay về Kho Đề Thi?
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmExitOpen(false)}
                className="btn-3d-white px-4 py-2.5 rounded-2xl font-display font-bold text-sm text-slate-700"
              >
                Ở lại làm tiếp
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmExitOpen(false);
                  stopSpeakingVietnamese();
                  onExitExam();
                }}
                className="btn-3d-rose px-5 py-2.5 rounded-2xl font-display font-extrabold text-sm text-white"
              >
                Thoát phòng thi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
