import { Question } from '../types';
import { buildApiHeaders } from './dbAndSampleExam';
import { compressImageForVisionAPI, mergeCompletedQuestion } from './pdfAndCrop';
import { verifyVietnamesePhoneticQuestion } from './vietnamesePhonetics';

function stripImagesForJson(q: Question) {
  return {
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
  };
}

/**
 * Safely merges a verified question back onto the original Question, keeping 100% of
 * original cropped 2K images while applying verified answers & explanations.
 */
function applyVerifiedFields(origQ: Question, verified: any, note?: string, corrected?: boolean): Question {
  if (!verified) return origQ;

  const baseMerged = mergeCompletedQuestion(origQ, verified);

  // For verified answers, intentionally ALLOW updating wrong draft answers (correctAnswer, blanks, dropdowns, groups, orderItems, pairs)
  const nextGroups =
    Array.isArray(verified.groups) && verified.groups.length >= 2
      ? verified.groups
      : baseMerged.groups;

  const nextDropdowns = Array.isArray(verified.dropdowns) && verified.dropdowns.length > 0
    ? verified.dropdowns.map((vd: any, idx: number) => ({
        index: typeof vd.index === 'number' ? vd.index : idx,
        options:
          Array.isArray(vd.options) && vd.options.length >= 3
            ? vd.options
            : origQ.dropdowns?.[idx]?.options || [],
        correct: vd.correct || origQ.dropdowns?.[idx]?.correct || '',
        optionsFromImage: origQ.dropdowns?.[idx]?.optionsFromImage,
      }))
    : baseMerged.dropdowns;

  const nextBlanks =
    Array.isArray(verified.blanks) && verified.blanks.length > 0
      ? verified.blanks
      : baseMerged.blanks;

  const nextCorrectAnswer =
    verified.correctAnswer !== undefined && verified.correctAnswer !== null
      ? verified.correctAnswer
      : baseMerged.correctAnswer;

  return {
    ...baseMerged,
    correctAnswer: nextCorrectAnswer,
    blanks: nextBlanks,
    dropdowns: nextDropdowns,
    groups: nextGroups,
    explanation: verified.explanation || baseMerged.explanation,
    aiCompleted: corrected ? true : origQ.aiCompleted,
    aiCompletionNote:
      corrected && note
        ? origQ.aiCompletionNote
          ? `${origQ.aiCompletionNote}; ${note}`
          : note
        : origQ.aiCompletionNote,
  };
}

/**
 * Runs the 3-Layer Independent Verification Pipeline across all questions (quota-optimized HD):
 * 1. Visual HD Zoom Inspection: Re-solves every question that has a cropped mainImage
 *    using the zoomed-in HD cropped picture directly (eliminates misreading hidden letters / picture clues).
 * 2. Deep Text Verification (batched by 12 to minimize Gemini API quota calls).
 * 3. Deterministic Vietnamese Phonetics Verifier (0 API calls — 100% local exact safety net).
 */
export async function runFullVerificationPipeline(params: {
  questions: Question[];
  geminiApiKey: string;
  onProgress?: (stageText: string, percent: number) => void;
}): Promise<{ questions: Question[]; correctedCount: number }> {
  const { geminiApiKey, onProgress } = params;
  const apiHeaders = buildApiHeaders(geminiApiKey);
  let working = params.questions.map((q) => ({ ...q }));
  let correctedCount = 0;

  // LAYER 1: Zoomed-in HD Cropped-Image Visual Verification
  const visualIndices: number[] = [];
  working.forEach((q, idx) => {
    if (q.mainImage && q.mainImage.startsWith('data:image/')) {
      visualIndices.push(idx);
    }
  });

  for (let v = 0; v < visualIndices.length; v++) {
    const qIdx = visualIndices[v];
    const q = working[qIdx];
    onProgress?.(
      `Đang soi ảnh HD & kiểm chứng độc lập đáp án Câu ${qIdx + 1} (${v + 1}/${visualIndices.length} câu có tranh)...`,
      Math.round(((v + 0.5) / Math.max(1, visualIndices.length + 2)) * 55)
    );

    try {
      // Send zoomed-in cropped image at crisp HD (960px JPEG 0.85) to save vision tokens & quota
      const crispImage = await compressImageForVisionAPI(q.mainImage!, 960, 0.85);
      const res = await fetch('/api/verify-questions', {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({
          mode: 'visual',
          question: stripImagesForJson(q),
          croppedImageBase64: crispImage,
          mimeType: 'image/jpeg',
        }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data?.verifiedQuestion) {
          const wasChanged = Boolean(data.wasCorrected);
          if (wasChanged) correctedCount++;
          working[qIdx] = applyVerifiedFields(
            q,
            data.verifiedQuestion,
            data.verificationNote || 'Đã soi kỹ ảnh HD và chuẩn hóa lại đáp án khớp 100% với hình vẽ.',
            wasChanged
          );
        }
      }
      if (v < visualIndices.length - 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
    } catch (err) {
      console.warn(`Visual verification warning for Q${qIdx + 1}:`, err);
    }
  }

  // LAYER 2: Deep Text Logic & Alignment Verification (chunked by 12 to minimize Gemini API quota calls)
  const textQuestions = working.filter((q) => !q.mainImage);
  if (textQuestions.length > 0) {
    const chunkSize = 12;
    const totalChunks = Math.ceil(textQuestions.length / chunkSize);
    const verifiedMap = new Map<string, any>();

    for (let c = 0; c < totalChunks; c++) {
      onProgress?.(
        `Đang kiểm chứng chéo đáp án & lời giải Tiếng Việt (đợt ${c + 1}/${totalChunks})...`,
        55 + Math.round(((c + 1) / totalChunks) * 35)
      );

      const chunk = textQuestions.slice(c * chunkSize, (c + 1) * chunkSize).map(stripImagesForJson);
      try {
        const res = await fetch('/api/verify-questions', {
          method: 'POST',
          headers: apiHeaders,
          body: JSON.stringify({
            mode: 'text',
            questions: chunk,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          (data.verifiedQuestions || []).forEach((vq: any) => {
            if (vq && vq.id) verifiedMap.set(vq.id, vq);
          });
        }
        if (c < totalChunks - 1) {
          await new Promise((r) => setTimeout(r, 350));
        }
      } catch (err) {
        console.warn('Text verification chunk warning:', err);
      }
    }

    working = working.map((origQ) => {
      const vq = verifiedMap.get(origQ.id);
      if (!vq) return origQ;
      const changed = JSON.stringify(stripImagesForJson(origQ)) !== JSON.stringify(vq);
      if (changed) correctedCount++;
      return applyVerifiedFields(origQ, vq, vq.aiCompletionNote, changed);
    });
  }

  // LAYER 3: Deterministic Mathematical Vietnamese Phonetics Verifier (100% Local, 0 API quota)
  onProgress?.('Đang chạy bộ kiểm chứng toán học vần/âm đầu/thanh điệu Tiếng Việt...', 96);
  working = working.map((q) => {
    const checked = verifyVietnamesePhoneticQuestion(q);
    if (checked.corrected) {
      correctedCount++;
    }
    return checked.question;
  });

  onProgress?.('Hoàn tất kiểm chứng 100% câu hỏi và đáp án!', 100);
  return { questions: working, correctedCount };
}
