import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  Edit3,
  Home,
  Lightbulb,
  RotateCcw,
  Sparkles,
  Target,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { ExamSet, Question, UserAnswersMap } from '../types';
import { evaluateQuestionAnswer } from '../utils/dbAndSampleExam';
import { soundFX } from '../utils/soundAndSpeech';

interface ResultReviewViewProps {
  exam: ExamSet;
  testedQuestionIds?: string[] | null;
  answers: UserAnswersMap;
  elapsedSeconds: number;
  onRetryAll: () => void;
  onRetryWrongOnly: (wrongAndUnansweredIds: string[]) => void;
  onOpenStudio: () => void;
  onBackToDashboard: () => void;
  onZoomImage: (src: string, title?: string) => void;
}

type ReviewFilter = 'all' | 'correct' | 'incorrect' | 'unanswered';

export const ResultReviewView: React.FC<ResultReviewViewProps> = ({
  exam,
  testedQuestionIds,
  answers,
  elapsedSeconds,
  onRetryAll,
  onRetryWrongOnly,
  onOpenStudio,
  onBackToDashboard,
  onZoomImage,
}) => {
  const [filter, setFilter] = useState<ReviewFilter>('all');

  useEffect(() => {
    soundFX.playFanfare();
  }, []);

  const questionsToReview = useMemo(() => {
    if (testedQuestionIds && testedQuestionIds.length > 0) {
      const subset = exam.questions.filter((q) => testedQuestionIds.includes(q.id));
      return subset.length > 0 ? subset : exam.questions;
    }
    return exam.questions;
  }, [exam.questions, testedQuestionIds]);

  const evaluatedList = useMemo(() => {
    return questionsToReview.map((q, idx) => {
      const status = evaluateQuestionAnswer(q, answers[q.id]);
      return {
        question: q,
        displayNumber: idx + 1,
        status,
        userAnswer: answers[q.id],
      };
    });
  }, [questionsToReview, answers]);

  const stats = useMemo(() => {
    const total = evaluatedList.length;
    const correctCount = evaluatedList.filter((x) => x.status === 'correct').length;
    const incorrectCount = evaluatedList.filter((x) => x.status === 'incorrect').length;
    const unansweredCount = evaluatedList.filter((x) => x.status === 'unanswered').length;
    const totalScore = correctCount * 10;
    const maxScore = total * 10;
    const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    let titleBadge = 'Sĩ Tử Triển Vọng';
    let subtitle = 'Con hãy đọc kỹ khung dữ kiện màu vàng và thử sức lại nhé!';
    if (accuracy >= 90) {
      titleBadge = 'Trạng Nguyên Nhí Xuất Sắc';
      subtitle = 'Con đọc đề rất cẩn thận và chính xác! Xứng đáng danh hiệu Trạng Nguyên!';
    } else if (accuracy >= 75) {
      titleBadge = 'Bảng Nhãn Tài Ba';
      subtitle = 'Kết quả rất đáng khen! Chỉ cần lưu ý thêm vài câu nhỏ là đạt điểm tuyệt đối!';
    } else if (accuracy >= 50) {
      titleBadge = 'Thám Hoa Chăm Chỉ';
      subtitle = 'Con đã cố gắng rất tốt! Hãy cùng bố mẹ xem kỹ phần giải thích bên dưới nhé!';
    }

    return {
      total,
      correctCount,
      incorrectCount,
      unansweredCount,
      totalScore,
      maxScore,
      accuracy,
      titleBadge,
      subtitle,
    };
  }, [evaluatedList]);

  const wrongOrUnansweredIds = useMemo(() => {
    return evaluatedList
      .filter((x) => x.status !== 'correct')
      .map((x) => x.question.id);
  }, [evaluatedList]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return evaluatedList;
    return evaluatedList.filter((x) => x.status === filter);
  }, [evaluatedList, filter]);

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m} phút ${s} giây`;
  };

  const norm = (s?: string) => (s || '').trim().replace(/\s+/g, ' ').toLowerCase();

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-8">
      {/* 1. BẢNG TỔNG KẾT VINH DANH */}
      <div className="relative overflow-hidden bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-900 text-white rounded-3xl p-6 sm:p-8 shadow-xl border-2 border-amber-400 animate-pop">
        {/* Decorative celebratory sparkles */}
        <div className="flex flex-col lg:flex-row items-center justify-between gap-6">
          <div className="space-y-3 text-center lg:text-left">
            <div className="inline-flex items-center gap-2 bg-amber-400 text-amber-950 px-4 py-1.5 rounded-2xl font-display font-extrabold text-sm shadow-sm">
              <Award className="w-4 h-4" />
              <span>BẢNG VÀNG VINH DANH TRẠNG NGUYÊN TIẾNG VIỆT</span>
            </div>
            <h1 className="font-display font-extrabold text-3xl sm:text-4xl text-amber-300">
              🏆 {stats.titleBadge}
            </h1>
            <p className="text-emerald-100 font-semibold text-base max-w-xl">
              {stats.subtitle}
            </p>
            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-3 text-xs font-bold text-emerald-200 pt-1">
              <span>Đề thi: {exam.title}</span>
              <span>·</span>
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-amber-300" />
                <span>Thời gian hoàn thành: {formatTime(elapsedSeconds)}</span>
              </span>
            </div>
          </div>

          {/* Score & Metrics Box */}
          <div className="bg-white/10 backdrop-blur-xs border border-white/20 rounded-3xl p-5 flex flex-col sm:flex-row items-center gap-6 shrink-0">
            <div className="text-center px-4">
              <div className="text-xs font-bold text-amber-200 uppercase">Tổng điểm đạt được</div>
              <div className="font-display font-extrabold text-4xl sm:text-5xl text-amber-300 tabular-nums mt-1">
                {stats.totalScore}
                <span className="text-2xl text-emerald-200">/{stats.maxScore}đ</span>
              </div>
              <div className="text-xs font-bold text-emerald-100 mt-1 tabular-nums">
                Chính xác: {stats.accuracy}%
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="bg-emerald-950/60 border border-emerald-500/40 rounded-2xl px-3.5 py-2.5">
                <div className="font-display font-extrabold text-2xl text-emerald-300 tabular-nums">
                  {stats.correctCount}
                </div>
                <div className="text-xs font-bold text-emerald-100">✅ Câu đúng</div>
              </div>
              <div className="bg-rose-950/60 border border-rose-400/40 rounded-2xl px-3.5 py-2.5">
                <div className="font-display font-extrabold text-2xl text-rose-300 tabular-nums">
                  {stats.incorrectCount}
                </div>
                <div className="text-xs font-bold text-rose-100">❌ Câu sai</div>
              </div>
              <div className="bg-slate-900/60 border border-slate-400/40 rounded-2xl px-3.5 py-2.5">
                <div className="font-display font-extrabold text-2xl text-slate-200 tabular-nums">
                  {stats.unansweredCount}
                </div>
                <div className="text-xs font-bold text-slate-200">⚪ Chưa làm</div>
              </div>
            </div>
          </div>
        </div>

        {/* 4 Action Buttons */}
        <div className="mt-7 pt-5 border-t border-emerald-700/80 flex flex-wrap items-center justify-center lg:justify-start gap-3">
          <button
            type="button"
            onClick={onRetryAll}
            className="btn-3d-amber px-5 py-2.5 rounded-2xl font-display font-extrabold text-sm text-amber-950 flex items-center gap-2 whitespace-nowrap"
          >
            <RotateCcw className="w-4 h-4" />
            <span>🔄 Thi lại toàn bộ</span>
          </button>

          {wrongOrUnansweredIds.length > 0 && (
            <button
              type="button"
              onClick={() => onRetryWrongOnly(wrongOrUnansweredIds)}
              className="btn-3d-rose px-5 py-2.5 rounded-2xl font-display font-extrabold text-sm text-white flex items-center gap-2 whitespace-nowrap"
            >
              <Target className="w-4 h-4" />
              <span>🎯 Chỉ làm lại các câu sai ({wrongOrUnansweredIds.length} câu)</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenStudio}
            className="btn-3d-white px-5 py-2.5 rounded-2xl font-display font-bold text-sm text-slate-800 flex items-center gap-2 whitespace-nowrap"
          >
            <Edit3 className="w-4 h-4 text-emerald-700" />
            <span>✏️ Sửa đề trong Studio</span>
          </button>

          <button
            type="button"
            onClick={onBackToDashboard}
            className="btn-3d-white px-5 py-2.5 rounded-2xl font-display font-bold text-sm text-slate-800 flex items-center gap-2 whitespace-nowrap"
          >
            <Home className="w-4 h-4 text-emerald-700" />
            <span>🏠 Về Kho Đề</span>
          </button>
        </div>
      </div>

      {/* 2. BỘ LỌC XEM LẠI BÀI THI CHI TIẾT */}
      <div className="bg-white rounded-3xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
        <div>
          <h2 className="font-display font-extrabold text-xl text-slate-900">
            Đối Chiếu Chi Tiết Từng Câu Hỏi (100% Đáp Án & Giải Thích)
          </h2>
          <p className="text-xs font-semibold text-slate-500">
            Phụ huynh cùng bé xem lại từng phương án đã chọn so với đáp án chuẩn của đề thi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1.5 rounded-2xl">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3.5 py-1.5 rounded-xl font-display font-bold text-xs transition-colors whitespace-nowrap tabular-nums ${
              filter === 'all' ? 'bg-emerald-700 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
            }`}
          >
            Tất cả ({stats.total})
          </button>
          <button
            type="button"
            onClick={() => setFilter('correct')}
            className={`px-3.5 py-1.5 rounded-xl font-display font-bold text-xs transition-colors whitespace-nowrap tabular-nums ${
              filter === 'correct' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
            }`}
          >
            Câu làm đúng ({stats.correctCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('incorrect')}
            className={`px-3.5 py-1.5 rounded-xl font-display font-bold text-xs transition-colors whitespace-nowrap tabular-nums ${
              filter === 'incorrect' ? 'bg-rose-600 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
            }`}
          >
            Câu làm sai ({stats.incorrectCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('unanswered')}
            className={`px-3.5 py-1.5 rounded-xl font-display font-bold text-xs transition-colors whitespace-nowrap tabular-nums ${
              filter === 'unanswered' ? 'bg-slate-700 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
            }`}
          >
            Câu chưa làm ({stats.unansweredCount})
          </button>
        </div>
      </div>

      {/* 3. DANH SÁCH ĐỐI CHIẾU CHI TIẾT TẤT CẢ CÁC CÂU HỎI (ĐỦ 8 DẠNG BÀI) */}
      <div className="space-y-6">
        {filteredItems.length === 0 ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center space-y-2">
            <p className="font-display font-bold text-lg text-slate-700">
              Không có câu hỏi nào thuộc bộ lọc này.
            </p>
          </div>
        ) : (
          filteredItems.map(({ question: q, displayNumber, status, userAnswer }) => {
            return (
              <div
                key={q.id}
                className={`bg-white rounded-3xl border-2 p-5 sm:p-6 space-y-5 shadow-xs ${
                  status === 'correct'
                    ? 'border-emerald-300'
                    : status === 'incorrect'
                    ? 'border-rose-300'
                    : 'border-slate-300'
                }`}
              >
                {/* Question Header & Status Badge */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <span className="font-display font-extrabold text-xl text-slate-900 tabular-nums">
                      Câu {displayNumber}
                    </span>
                    <span className="text-xs font-bold text-slate-500">
                      (Dạng bài: {q.type})
                    </span>
                  </div>

                  <div>
                    {status === 'correct' && (
                      <span className="inline-flex items-center gap-1.5 bg-emerald-100 text-emerald-900 border border-emerald-400 px-3.5 py-1 rounded-xl font-display font-extrabold text-sm">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                        <span>✅ Chính xác (+10đ)</span>
                      </span>
                    )}
                    {status === 'incorrect' && (
                      <span className="inline-flex items-center gap-1.5 bg-rose-100 text-rose-900 border border-rose-400 px-3.5 py-1 rounded-xl font-display font-extrabold text-sm">
                        <XCircle className="w-4 h-4 text-rose-700" />
                        <span>❌ Chưa đúng (0đ)</span>
                      </span>
                    )}
                    {status === 'unanswered' && (
                      <span className="inline-flex items-center gap-1.5 bg-slate-100 text-slate-800 border border-slate-300 px-3.5 py-1 rounded-xl font-display font-extrabold text-sm">
                        <span>⚪ Chưa làm (0đ)</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Prompt, SubPrompt & Main Illustration */}
                <div className="space-y-3">
                  <h3 className="font-body font-extrabold text-lg sm:text-xl text-slate-900">
                    {q.prompt}
                  </h3>

                  {q.subPrompt && (
                    <div className="bg-[#FFF9DB] border-2 border-[#F59E0B] rounded-2xl p-3.5">
                      <span className="text-xs font-extrabold text-amber-800 block mb-0.5">
                        Dữ kiện phụ (subPrompt):
                      </span>
                      <p className="font-body font-extrabold text-base sm:text-lg text-amber-950">
                        {q.subPrompt}
                      </p>
                    </div>
                  )}

                  {q.mainImage && (
                    <div
                      onClick={() => onZoomImage(q.mainImage!, `Minh họa Câu ${displayNumber} (Chất lượng HD)`)}
                      className="relative group bg-slate-50 rounded-2xl border border-slate-200 p-3 inline-flex justify-center cursor-zoom-in"
                    >
                      <img
                        src={q.mainImage}
                        alt={`Minh họa câu ${displayNumber}`}
                        referrerPolicy="no-referrer"
                        className="max-h-80 sm:max-h-96 max-w-full object-contain rounded-xl bg-white p-1"
                      />
                      <span className="absolute bottom-4 right-4 bg-slate-900/75 text-white text-xs font-bold px-2.5 py-1 rounded-xl flex items-center gap-1 opacity-85 group-hover:opacity-100">
                        <ZoomIn className="w-3.5 h-3.5" />
                        <span>Phóng to HD</span>
                      </span>
                    </div>
                  )}
                </div>

                {/* DETAILED COMPARISON BY QUESTION TYPE (ALL 8 TYPES) */}

                {/* 1 & 2: SINGLE / MULTI CHOICE COMPARISON */}
                {(q.type === 'single' || q.type === 'multi') && (
                  <div className="space-y-3">
                    {status === 'unanswered' && (
                      <div className="bg-slate-100 text-slate-800 border border-slate-300 rounded-xl px-4 py-2 text-sm font-bold inline-block">
                        ⚪ Bé chưa chọn câu này
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      {(q.options || []).map((opt) => {
                        const isCorrectOpt =
                          q.type === 'single'
                            ? norm(String(q.correctAnswer || '')) === norm(opt.id)
                            : Array.isArray(q.correctAnswer) &&
                              q.correctAnswer.map(norm).includes(norm(opt.id));

                        const isUserChosen =
                          q.type === 'single'
                            ? norm(String(userAnswer || '')) === norm(opt.id)
                            : Array.isArray(userAnswer) &&
                              (userAnswer as string[]).map(norm).includes(norm(opt.id));

                        return (
                          <div
                            key={opt.id}
                            className={`rounded-2xl border-2 p-3.5 flex flex-col justify-between gap-2.5 ${
                              isUserChosen && isCorrectOpt
                                ? 'bg-emerald-50 border-emerald-600'
                                : isUserChosen && !isCorrectOpt
                                ? 'bg-rose-50 border-rose-500'
                                : isCorrectOpt
                                ? 'bg-emerald-50/50 border-emerald-500'
                                : 'bg-slate-50/60 border-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5">
                                <span
                                  className={`w-8 h-8 rounded-xl font-display font-extrabold text-sm flex items-center justify-center ${
                                    isCorrectOpt
                                      ? 'bg-emerald-600 text-white'
                                      : isUserChosen
                                      ? 'bg-rose-600 text-white'
                                      : 'bg-slate-200 text-slate-700'
                                  }`}
                                >
                                  {opt.id}
                                </span>
                                <span className="font-body font-bold text-base text-slate-900">
                                  {opt.text || opt.label || `Phương án ${opt.id}`}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-1 shrink-0">
                                {isUserChosen && isCorrectOpt && (
                                  <span className="text-xs font-extrabold bg-emerald-600 text-white px-2.5 py-1 rounded-lg">
                                    ✅ Bé chọn (Đúng)
                                  </span>
                                )}
                                {isUserChosen && !isCorrectOpt && (
                                  <span className="text-xs font-extrabold bg-rose-600 text-white px-2.5 py-1 rounded-lg">
                                    ❌ Bé chọn (Sai)
                                  </span>
                                )}
                                {!isUserChosen && isCorrectOpt && (
                                  <span className="text-xs font-extrabold bg-emerald-100 text-emerald-900 border border-emerald-500 px-2.5 py-1 rounded-lg">
                                    ✅ Đáp án đúng
                                  </span>
                                )}
                              </div>
                            </div>

                            {opt.image && (
                              <img
                                src={opt.image}
                                alt={opt.label || opt.id}
                                referrerPolicy="no-referrer"
                                onClick={() => onZoomImage(opt.image!, `Đáp án ${opt.id} (HD)`)}
                                className="h-36 sm:h-40 object-contain mx-auto rounded-xl bg-white p-1.5 border border-slate-200 cursor-zoom-in"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 3, 4, 8: FILL / DROPDOWN / DRAG_FILL COMPARISON */}
                {(q.type === 'fill' || q.type === 'dropdown' || q.type === 'drag_fill') && (
                  <div className="space-y-4 bg-slate-50 rounded-2xl border border-slate-200 p-4">
                    <div className="text-sm font-bold text-slate-700">
                      <span className="text-slate-500">Câu gốc: </span>
                      <span>{q.sentence}</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(() => {
                        const userArr = Array.isArray(userAnswer) ? (userAnswer as string[]) : [];
                        const count =
                          q.type === 'dropdown'
                            ? (q.dropdowns || []).length
                            : (q.blanks || []).length;

                        return Array.from({ length: count }).map((_, bIdx) => {
                          const expected =
                            q.type === 'dropdown'
                              ? q.dropdowns?.[bIdx]?.correct || ''
                              : q.blanks?.[bIdx] || '';
                          const actual = userArr[bIdx] || '';
                          const isBlankCorrect = norm(actual) === norm(expected);
                          const dropdownChoices =
                            q.type === 'dropdown' ? q.dropdowns?.[bIdx]?.options || [] : [];

                          return (
                            <div
                              key={bIdx}
                              className={`rounded-2xl border-2 p-3.5 space-y-1.5 ${
                                isBlankCorrect
                                  ? 'bg-emerald-50/70 border-emerald-400'
                                  : 'bg-rose-50/70 border-rose-400'
                              }`}
                            >
                              <div className="font-display font-bold text-xs text-slate-600">
                                Vị trí chỗ trống #{bIdx + 1}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="font-bold text-slate-700">Bé điền/chọn:</span>
                                {actual ? (
                                  <span
                                    className={`px-2.5 py-0.5 rounded-lg font-extrabold ${
                                      isBlankCorrect
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-rose-600 text-white'
                                    }`}
                                  >
                                    {isBlankCorrect ? `✅ ${actual}` : `❌ ${actual}`}
                                  </span>
                                ) : (
                                  <span className="px-2.5 py-0.5 rounded-lg bg-slate-200 text-slate-700 font-bold">
                                    ⚪ Bỏ trống
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="font-bold text-emerald-800">Đáp án chuẩn:</span>
                                <span className="px-2.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-950 border border-emerald-400 font-extrabold">
                                  ✅ {expected}
                                </span>
                              </div>
                              {dropdownChoices.length > 0 && (
                                <div className="text-xs text-slate-600 pt-1">
                                  <span className="font-bold">Các lựa chọn trong menu: </span>
                                  <span>{dropdownChoices.join(' · ')}</span>
                                </div>
                              )}
                            </div>
                          );
                        });
                      })()}
                    </div>

                    {q.type === 'drag_fill' && q.bank && q.bank.length > 0 && (
                      <div className="text-xs text-slate-700 bg-white rounded-xl border border-slate-200 px-3 py-2">
                        <span className="font-bold">Toàn bộ các thẻ từ trong kho từ (bank): </span>
                        <span>{q.bank.join(' · ')}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* 5: MATCH (GHÉP CẶP 2 CỘT) COMPARISON */}
                {q.type === 'match' && (
                  <div className="space-y-3">
                    {(() => {
                      const pairs = q.pairs || [];
                      const userMap: Record<string, string> =
                        typeof userAnswer === 'object' && !Array.isArray(userAnswer)
                          ? (userAnswer as Record<string, string>)
                          : {};

                      return pairs.map((pair, pIdx) => {
                        const chosenRightId = userMap[pair.id];
                        const chosenRightPair = pairs.find((p) => p.id === chosenRightId);
                        const isPairCorrect = chosenRightId === pair.id;

                        return (
                          <div
                            key={pair.id}
                            className={`rounded-2xl border-2 p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-center ${
                              isPairCorrect
                                ? 'bg-emerald-50/70 border-emerald-400'
                                : 'bg-rose-50/70 border-rose-400'
                            }`}
                          >
                            {/* Left Side */}
                            <div className="md:col-span-4 flex items-center gap-3 bg-white rounded-xl p-2.5 border border-slate-200">
                              <span className="font-display font-bold text-xs bg-emerald-700 text-white px-2 py-1 rounded-lg">
                                Cặp #{pIdx + 1}
                              </span>
                              {pair.leftImage && (
                                <img
                                  src={pair.leftImage}
                                  alt={pair.leftLabel || 'Trái'}
                                  referrerPolicy="no-referrer"
                                  className="h-14 w-16 object-contain rounded-lg"
                                />
                              )}
                              <span className="font-bold text-sm text-slate-900">
                                {pair.leftText || pair.leftLabel || `Vế trái #${pIdx + 1}`}
                              </span>
                            </div>

                            {/* User's Chosen Right Side */}
                            <div className="md:col-span-4 bg-white rounded-xl p-2.5 border border-slate-200 space-y-1">
                              <span className="text-[11px] font-bold text-slate-500 block">
                                Bé đã ghép với:
                              </span>
                              {chosenRightPair ? (
                                <div className="flex items-center gap-2">
                                  {chosenRightPair.rightImage && (
                                    <img
                                      src={chosenRightPair.rightImage}
                                      alt="Bé chọn"
                                      referrerPolicy="no-referrer"
                                      className="h-12 w-14 object-contain rounded-lg"
                                    />
                                  )}
                                  <span
                                    className={`font-bold text-sm ${
                                      isPairCorrect ? 'text-emerald-800' : 'text-rose-700'
                                    }`}
                                  >
                                    {isPairCorrect ? '✅ ' : '❌ '}
                                    {chosenRightPair.rightText || chosenRightPair.rightLabel}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-xs font-bold text-slate-500">
                                  ⚪ Bé chưa ghép cặp này
                                </span>
                              )}
                            </div>

                            {/* Standard Correct Right Side */}
                            <div className="md:col-span-4 bg-emerald-100/70 rounded-xl p-2.5 border border-emerald-400 space-y-1">
                              <span className="text-[11px] font-bold text-emerald-800 block">
                                ✅ Đáp án ghép đúng:
                              </span>
                              <div className="flex items-center gap-2">
                                {pair.rightImage && (
                                  <img
                                    src={pair.rightImage}
                                    alt="Chuẩn"
                                    referrerPolicy="no-referrer"
                                    className="h-12 w-14 object-contain rounded-lg"
                                  />
                                )}
                                <span className="font-extrabold text-sm text-emerald-950">
                                  {pair.rightText || pair.rightLabel}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}

                {/* 6: ORDER (SẮP XẾP THỨ TỰ — HIỂN THỊ SONG SONG 2 HÀNG: BÉ ĐÃ XẾP vs ĐÁP ÁN CHUẨN) */}
                {q.type === 'order' && (
                  <div className="space-y-4">
                    {(() => {
                      const canonicalItems = q.orderItems || [];
                      const userOrderIds = Array.isArray(userAnswer)
                        ? (userAnswer as string[])
                        : [];
                      const userOrderedItems = userOrderIds
                        .map((id) => canonicalItems.find((it) => it.id === id))
                        .filter(Boolean);

                      return (
                        <div className="space-y-4">
                          {/* Row 1: Child's arranged order */}
                          <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-2.5">
                            <div className="text-xs font-extrabold text-slate-700">
                              HÀNG 1 — THỨ TỰ BÉ ĐÃ XẾP:
                            </div>
                            {userOrderedItems.length === 0 ? (
                              <div className="text-sm font-bold text-slate-500">
                                ⚪ Bé chưa sắp xếp câu này
                              </div>
                            ) : (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                {userOrderedItems.map((it, idx) => {
                                  const isPosCorrect = canonicalItems[idx]?.id === it!.id;
                                  return (
                                    <div
                                      key={`${it!.id}_user_${idx}`}
                                      className={`rounded-2xl border-2 p-3 flex flex-col items-center text-center gap-2 ${
                                        isPosCorrect
                                          ? 'bg-emerald-50 border-emerald-500'
                                          : 'bg-rose-50 border-rose-500'
                                      }`}
                                    >
                                      <span
                                        className={`px-2.5 py-0.5 rounded-lg font-display font-extrabold text-xs ${
                                          isPosCorrect
                                            ? 'bg-emerald-600 text-white'
                                            : 'bg-rose-600 text-white'
                                        }`}
                                      >
                                        {isPosCorrect ? `✅ Vị trí ${idx + 1}` : `❌ Vị trí ${idx + 1}`}
                                      </span>
                                      {it!.image && (
                                        <img
                                          src={it!.image}
                                          alt={it!.label || it!.text}
                                          referrerPolicy="no-referrer"
                                          className="h-20 object-contain rounded-xl bg-white p-1 border border-slate-200"
                                        />
                                      )}
                                      {/* Reveal hidden label in Review screen so child & parent see the exact object name! */}
                                      <span className="font-body font-extrabold text-sm text-slate-900">
                                        {it!.text || it!.label}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          {/* Row 2: Canonical correct order */}
                          <div className="bg-emerald-50/70 rounded-2xl border-2 border-emerald-400 p-4 space-y-2.5">
                            <div className="text-xs font-extrabold text-emerald-900">
                              HÀNG 2 — THỨ TỰ ĐÁP ÁN CHUẨN:
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                              {canonicalItems.map((it, idx) => (
                                <div
                                  key={`${it.id}_canon_${idx}`}
                                  className="bg-white rounded-2xl border border-emerald-400 p-3 flex flex-col items-center text-center gap-2 shadow-2xs"
                                >
                                  <span className="px-2.5 py-0.5 rounded-lg bg-emerald-700 text-white font-display font-extrabold text-xs">
                                    Vị trí chuẩn #{idx + 1}
                                  </span>
                                  {it.image && (
                                    <img
                                      src={it.image}
                                      alt={it.label || it.text}
                                      referrerPolicy="no-referrer"
                                      className="h-20 object-contain rounded-xl bg-amber-50/30 p-1 border border-slate-100"
                                    />
                                  )}
                                  <span className="font-body font-extrabold text-sm text-emerald-950">
                                    {it.text || it.label}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* 7: GROUP (PHÂN LOẠI VÀO RỔ / NHÓM) COMPARISON */}
                {q.type === 'group' && (
                  <div className="space-y-4">
                    {(() => {
                      const groups = q.groups || [];
                      const allItems = groups.flatMap((g) => g.items);
                      const userMap: Record<string, string> =
                        typeof userAnswer === 'object' && !Array.isArray(userAnswer)
                          ? (userAnswer as Record<string, string>)
                          : {};

                      const findCorrectGroup = (itemText: string) =>
                        groups.find((g) => g.items.includes(itemText));

                      const unplaced = allItems.filter((it) => !userMap[it]);

                      return (
                        <div className="space-y-3">
                          {unplaced.length > 0 && (
                            <div className="bg-slate-100 border border-slate-300 rounded-2xl p-3 text-xs font-bold text-slate-700">
                              <span>⚪ Các thẻ bé chưa xếp vào rổ: </span>
                              {unplaced.map((it) => {
                                const cg = findCorrectGroup(it);
                                return (
                                  <span
                                    key={it}
                                    className="inline-block bg-white border border-slate-300 rounded-lg px-2.5 py-1 mr-2 my-1"
                                  >
                                    {it} (Đúng ra thuộc nhóm: <strong className="text-emerald-700">{cg?.name}</strong>)
                                  </span>
                                );
                              })}
                            </div>
                          )}

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {groups.map((grp) => {
                              const userPlacedHere = allItems.filter((it) => userMap[it] === grp.id);
                              return (
                                <div
                                  key={grp.id}
                                  className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-3"
                                >
                                  <div className="font-display font-extrabold text-base text-emerald-900 border-b border-slate-200 pb-1.5">
                                    🧺 Nhóm: {grp.name}
                                  </div>

                                  <div className="space-y-2">
                                    <div className="text-xs font-bold text-slate-600">
                                      Các thẻ bé đã xếp vào nhóm này:
                                    </div>
                                    {userPlacedHere.length === 0 ? (
                                      <div className="text-xs italic text-slate-400">
                                        (Không có thẻ nào)
                                      </div>
                                    ) : (
                                      <div className="flex flex-wrap gap-2">
                                        {userPlacedHere.map((it) => {
                                          const correctGrp = findCorrectGroup(it);
                                          const isCorrectlyPlaced = correctGrp?.id === grp.id;
                                          return (
                                            <div
                                              key={it}
                                              className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                                                isCorrectlyPlaced
                                                  ? 'bg-emerald-100 text-emerald-950 border-emerald-400'
                                                  : 'bg-rose-100 text-rose-950 border-rose-400'
                                              }`}
                                            >
                                              <span>
                                                {isCorrectlyPlaced ? `✅ ${it}` : `❌ ${it}`}
                                              </span>
                                              {!isCorrectlyPlaced && correctGrp && (
                                                <span className="block text-[11px] text-rose-700 mt-0.5">
                                                  ➔ Đúng ra thuộc nhóm "{correctGrp.name}"
                                                </span>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>

                                  <div className="pt-2 border-t border-slate-200 text-xs text-emerald-900">
                                    <span className="font-bold">✅ Đáp án chuẩn của nhóm "{grp.name}": </span>
                                    <span className="font-semibold">{grp.items.join(', ')}</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* 4. KHUNG GIẢI THÍCH LÝ DO ĐÚNG / SAI */}
                <div className="bg-emerald-50/80 border border-emerald-300 rounded-2xl p-4 flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-emerald-600 text-white shrink-0 mt-0.5">
                    <Lightbulb className="w-4 h-4" />
                  </div>
                  <div className="space-y-0.5">
                    <div className="font-display font-extrabold text-xs text-emerald-900 uppercase">
                      Giải thích chi tiết cho Trạng Nguyên Nhí:
                    </div>
                    <p className="font-body font-bold text-sm sm:text-base text-slate-800 leading-relaxed">
                      {q.explanation || 'Hãy đối chiếu kỹ dữ kiện đề bài và các phương án chuẩn ở trên nhé!'}
                    </p>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
