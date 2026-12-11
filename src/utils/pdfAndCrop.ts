import { BoundingBox, DropdownConfig, MatchPair, OrderItem, Question, QuestionOption } from '../types';

declare global {
  interface Window {
    pdfjsLib?: any;
  }
}

/**
 * Renders all pages of a PDF file at ultra-sharp 2K+ resolution (scale: 3.5, targeting >= 2560px
 * and safely capped at 4096px max canvas dimension) to preserve every Vietnamese diacritic
 * and tiny visual detail inside illustrations without loss.
 */
export async function renderPdfToHighResPages(
  file: File,
  onProgress?: (current: number, total: number) => void
): Promise<string[]> {
  const pdfjsLib = window.pdfjsLib;
  if (!pdfjsLib) {
    throw new Error('Thư viện PDF.js chưa sẵn sàng. Vui lòng kiểm tra kết nối mạng và tải lại trang.');
  }
  if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const totalPages = pdf.numPages;
  const pageDataUrls: string[] = [];

  for (let i = 1; i <= totalPages; i++) {
    onProgress?.(i, totalPages);
    const page = await pdf.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const maxDim = Math.max(baseViewport.width, baseViewport.height);

    // Ensure at least 2K (2560px) resolution on the long edge, up to 4096px safe canvas cap
    let targetScale = Math.max(3.5, 2560 / maxDim);
    if (maxDim * targetScale > 4096) {
      targetScale = 4096 / maxDim;
    }

    const viewport = page.getViewport({ scale: targetScale });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    pageDataUrls.push(canvas.toDataURL('image/jpeg', 0.96));
  }

  return pageDataUrls;
}

/**
 * Reads an image file (.png, .jpg, .webp) into a data URL.
 */
export function readImageFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Không thể đọc tệp ảnh: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * Smart compression before sending to Gemini Vision API (maxWidth: 1800px, JPEG 0.90).
 * Keeps payload comfortably under Vercel's 4.5MB serverless body limit (< 2.0MB base64)
 * while maintaining ultra-sharp Vietnamese diacritics and illustration clarity.
 */
export function compressImageForVisionAPI(
  dataUrl: string,
  maxWidth = 1800,
  quality = 0.9
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let targetW = img.width;
      let targetH = img.height;
      if (targetW > maxWidth) {
        const ratio = maxWidth / targetW;
        targetW = maxWidth;
        targetH = Math.round(targetH * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      let out = canvas.toDataURL('image/jpeg', quality);
      // Adaptive safety cap for Vercel Serverless 4.5MB payload limit
      if (out.length > 2_000_000) {
        out = canvas.toDataURL('image/jpeg', 0.82);
      }
      if (out.length > 2_600_000) {
        const shrinkCanvas = document.createElement('canvas');
        shrinkCanvas.width = Math.round(targetW * 0.8);
        shrinkCanvas.height = Math.round(targetH * 0.8);
        const sCtx = shrinkCanvas.getContext('2d');
        if (sCtx) {
          sCtx.imageSmoothingEnabled = true;
          sCtx.imageSmoothingQuality = 'high';
          sCtx.fillStyle = '#FFFFFF';
          sCtx.fillRect(0, 0, shrinkCanvas.width, shrinkCanvas.height);
          sCtx.drawImage(canvas, 0, 0, shrinkCanvas.width, shrinkCanvas.height);
          out = shrinkCanvas.toDataURL('image/jpeg', 0.84);
        }
      }
      resolve(out);
    };
    img.onerror = () => reject(new Error('Không thể giải mã hình ảnh để nén.'));
    img.src = dataUrl;
  });
}

/**
 * Applies a subtle, high-precision Unsharp Mask sharpening filter to a 2K upscaled canvas
 * so outlines, strokes, and tiny hidden letters inside illustrations are razor-sharp.
 */
function applyCrispUnsharpMask(canvas: HTMLCanvasElement, amount = 0.32): HTMLCanvasElement {
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const { width, height } = canvas;
  if (width < 32 || height < 32 || width * height > 5_000_000) return canvas;

  const srcData = ctx.getImageData(0, 0, width, height);
  const src = srcData.data;
  const outData = ctx.createImageData(width, height);
  const dst = outData.data;

  // Copy border pixels directly
  dst.set(src);

  // 3x3 sharpening kernel: center = 1 + 4*amount, cardinal neighbors = -amount
  const centerW = 1 + 4 * amount;
  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = (rowOff + x) * 4;
      const top = idx - width * 4;
      const bot = idx + width * 4;
      const lft = idx - 4;
      const rgt = idx + 4;

      for (let c = 0; c < 3; c++) {
        const val =
          src[idx + c] * centerW -
          amount * (src[top + c] + src[bot + c] + src[lft + c] + src[rgt + c]);
        dst[idx + c] = val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
      }
      dst[idx + 3] = src[idx + 3];
    }
  }

  ctx.putImageData(outData, 0, 0);
  return canvas;
}

/**
 * Enhances a cropped illustration canvas up to crisp 2K quality (preserving exact aspect ratio,
 * high-quality bicubic interpolation + subtle Unsharp Mask sharpening).
 */
export function enhanceCroppedCanvasTo2K(
  sourceCanvas: HTMLCanvasElement,
  targetLongEdge = 1920
): HTMLCanvasElement {
  const { width, height } = sourceCanvas;
  const longEdge = Math.max(width, height);
  if (longEdge < 20) return sourceCanvas;

  // Upscale smaller screenshot crops smoothly up to 2K target (max 2.6x to stay crisp & artifact-free)
  const scaleFactor =
    longEdge < targetLongEdge ? Math.min(2.6, targetLongEdge / longEdge) : 1;

  if (scaleFactor <= 1.05) {
    return applyCrispUnsharpMask(sourceCanvas, 0.2);
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.round(width * scaleFactor);
  outCanvas.height = Math.round(height * scaleFactor);
  const ctx = outCanvas.getContext('2d');
  if (!ctx) return sourceCanvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  ctx.drawImage(sourceCanvas, 0, 0, outCanvas.width, outCanvas.height);

  return applyCrispUnsharpMask(outCanvas, 0.32);
}

/**
 * Automatically trims ONLY pure white outer borders around a cropped canvas while leaving
 * a clean 10px breathing margin so no pastel edge detail is ever clipped.
 */
export function trimCanvasWhitespace(sourceCanvas: HTMLCanvasElement, padding = 10): HTMLCanvasElement {
  const ctx = sourceCanvas.getContext('2d');
  if (!ctx) return sourceCanvas;

  const { width, height } = sourceCanvas;
  if (width <= 16 || height <= 16) return sourceCanvas;

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  let top = height;
  let left = width;
  let right = 0;
  let bottom = 0;
  let foundContent = false;

  // Strict pure-white threshold (248) so delicate light pastel details inside illustrations are preserved 100%
  const threshold = 248;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];

      if (a > 24 && (r < threshold || g < threshold || b < threshold)) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
        foundContent = true;
      }
    }
  }

  if (!foundContent || right <= left || bottom <= top) {
    return sourceCanvas;
  }

  const cropX = Math.max(0, left - padding);
  const cropY = Math.max(0, top - padding);
  const cropW = Math.min(width - cropX, right - left + 1 + padding * 2);
  const cropH = Math.min(height - cropY, bottom - top + 1 + padding * 2);

  if (cropW < 12 || cropH < 12) {
    return sourceCanvas;
  }

  const trimmed = document.createElement('canvas');
  trimmed.width = cropW;
  trimmed.height = cropH;
  const tCtx = trimmed.getContext('2d');
  if (!tCtx) return sourceCanvas;

  tCtx.fillStyle = '#FFFFFF';
  tCtx.fillRect(0, 0, cropW, cropH);
  tCtx.drawImage(sourceCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  return trimmed;
}

/**
 * Crops a normalized bounding box [ymin, xmin, ymax, xmax] (0..1000 scale)
 * directly from the 2K+ high-res page image with a protective +10 unit (1%) margin
 * so zero edge details are ever lost, trims pure white margins, and enhances to crisp 2K PNG.
 */
export function cropNormalizedBoxFromPage(
  pageDataUrl: string,
  box?: BoundingBox | null,
  target2KLongEdge = 1600
): Promise<string | undefined> {
  if (!box || !Array.isArray(box) || box.length !== 4) {
    return Promise.resolve(undefined);
  }
  const nums = box.map((v) => Number(v));
  if (nums.some((n) => isNaN(n))) {
    return Promise.resolve(undefined);
  }

  let [ymin, xmin, ymax, xmax] = nums;
  if (ymax <= ymin + 6 || xmax <= xmin + 6) {
    return Promise.resolve(undefined);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      // If AI accidentally returned raw pixel coords (> 1000), normalize them gracefully
      if (ymax > 1005 || xmax > 1005) {
        ymin = (ymin / img.height) * 1000;
        ymax = (ymax / img.height) * 1000;
        xmin = (xmin / img.width) * 1000;
        xmax = (xmax / img.width) * 1000;
      }

      // Sanity check: reject accidental whole-page bounding boxes (> 82% of page area)
      const areaRatio = ((ymax - ymin) / 1000) * ((xmax - xmin) / 1000);
      if (areaRatio > 0.82 || areaRatio < 0.0004) {
        resolve(undefined);
        return;
      }

      // Protective +10 unit (1%) safety margin so border details & hidden letters are NEVER clipped
      const safetyPad = 10;
      const clampedYMin = Math.max(0, Math.min(1000, ymin - safetyPad));
      const clampedXMin = Math.max(0, Math.min(1000, xmin - safetyPad));
      const clampedYMax = Math.max(0, Math.min(1000, ymax + safetyPad));
      const clampedXMax = Math.max(0, Math.min(1000, xmax + safetyPad));

      const sx = Math.floor((clampedXMin / 1000) * img.width);
      const sy = Math.floor((clampedYMin / 1000) * img.height);
      const sw = Math.ceil(((clampedXMax - clampedXMin) / 1000) * img.width);
      const sh = Math.ceil(((clampedYMax - clampedYMin) / 1000) * img.height);

      if (sw < 14 || sh < 14) {
        resolve(undefined);
        return;
      }

      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = sw;
      rawCanvas.height = sh;
      const ctx = rawCanvas.getContext('2d');
      if (!ctx) {
        resolve(undefined);
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, sw, sh);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

      const trimmedCanvas = trimCanvasWhitespace(rawCanvas, 10);
      const enhanced2KCanvas = enhanceCroppedCanvasTo2K(trimmedCanvas, target2KLongEdge);
      // Export as lossless PNG so zero JPEG smudge degrades fine details or hidden letters
      resolve(enhanced2KCanvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(undefined);
    img.src = pageDataUrl;
  });
}

/**
 * Crops all bounding boxes of a question (mainImageBox at 2K 1920px, option/pair/order imageBoxes at 1152px)
 * directly from its corresponding 2K+ high-resolution PDF page.
 */
export async function hydrateQuestionImagesFromPage(
  rawQ: any,
  pageDataUrl: string,
  pageIndex: number,
  fallbackIndex: number
): Promise<Question> {
  const mainBox = rawQ.mainImageBox || rawQ.box_2d || null;
  const mainImage = await cropNormalizedBoxFromPage(pageDataUrl, mainBox, 1920);

  let options: QuestionOption[] | undefined;
  if (Array.isArray(rawQ.options) && rawQ.options.length > 0) {
    options = await Promise.all(
      rawQ.options.map(async (opt: any, idx: number) => {
        const optBox = opt.imageBox || opt.box_2d || null;
        const optImg = await cropNormalizedBoxFromPage(pageDataUrl, optBox, 1152);
        const letter = opt.id || String.fromCharCode(65 + idx);
        return {
          id: letter,
          text: typeof opt.text === 'string' ? opt.text : '',
          label: opt.label || undefined,
          image: optImg,
          imageBox: optBox,
        };
      })
    );
  }

  let pairs: MatchPair[] | undefined;
  if (Array.isArray(rawQ.pairs) && rawQ.pairs.length > 0) {
    pairs = await Promise.all(
      rawQ.pairs.map(async (p: any, idx: number) => {
        const leftImage = await cropNormalizedBoxFromPage(pageDataUrl, p.leftBox, 1152);
        const rightImage = await cropNormalizedBoxFromPage(pageDataUrl, p.rightBox, 1152);
        return {
          id: p.id || `pair_${idx + 1}`,
          leftText: typeof p.leftText === 'string' ? p.leftText : '',
          leftLabel: p.leftLabel || undefined,
          leftImage,
          leftBox: p.leftBox || null,
          rightText: typeof p.rightText === 'string' ? p.rightText : '',
          rightLabel: p.rightLabel || undefined,
          rightImage,
          rightBox: p.rightBox || null,
        };
      })
    );
  }

  let orderItems: OrderItem[] | undefined;
  if (Array.isArray(rawQ.orderItems) && rawQ.orderItems.length > 0) {
    orderItems = await Promise.all(
      rawQ.orderItems.map(async (item: any, idx: number) => {
        const itemBox = item.imageBox || item.box_2d || null;
        const itemImg = await cropNormalizedBoxFromPage(pageDataUrl, itemBox, 1152);
        return {
          id: item.id || `ord_${idx + 1}`,
          text: typeof item.text === 'string' ? item.text : '',
          label: item.label || undefined,
          image: itemImg,
          imageBox: itemBox,
        };
      })
    );
  }

  let dropdowns: DropdownConfig[] | undefined;
  if (Array.isArray(rawQ.dropdowns) && rawQ.dropdowns.length > 0) {
    dropdowns = rawQ.dropdowns.map((d: any, idx: number) => ({
      index: typeof d.index === 'number' ? d.index : idx,
      options: Array.isArray(d.options) ? d.options.map((x: any) => String(x).trim()).filter(Boolean) : [],
      correct: d.correct || (Array.isArray(d.options) && d.options[0]) || '',
      optionsFromImage: Boolean(d.optionsFromImage),
    }));
  }

  return {
    id: `q_${Date.now()}_${pageIndex}_${fallbackIndex}`,
    questionNumber: Number(rawQ.questionNumber) || fallbackIndex,
    pageIndex,
    type: rawQ.type || 'single',
    prompt: String(rawQ.prompt || '').trim(),
    subPrompt: rawQ.subPrompt ? String(rawQ.subPrompt).trim() : '',
    sentence: rawQ.sentence ? String(rawQ.sentence).trim() : '',
    mainImage,
    mainImageBox: mainBox,
    options,
    correctAnswer: rawQ.correctAnswer,
    blanks: Array.isArray(rawQ.blanks) ? rawQ.blanks : undefined,
    bank: Array.isArray(rawQ.bank) ? rawQ.bank : undefined,
    dropdowns,
    pairs,
    orderItems,
    groups: Array.isArray(rawQ.groups) ? rawQ.groups : undefined,
    explanation: String(rawQ.explanation || '').trim(),
  };
}

/**
 * Intelligent Cross-Page Question Merger:
 * - Merges questions split across 2 consecutive pages (isContinuationOfPrevPage).
 * - Merges repeated screenshots of the same question taken across pages to open different dropdown menus
 *   (prioritizing dropdowns with optionsFromImage: true or >= 3 options).
 * - Deduplicates match pairs and options when merging.
 */
export function mergeQuestionsAcrossPages(
  rawQuestions: (Question & { isContinuationOfPrevPage?: boolean })[]
): Question[] {
  const merged: Question[] = [];

  const normalizeKey = (s?: string) =>
    (s || '')
      .toLowerCase()
      .replace(/\[(dropdown|drop|blank)_\d+\]/gi, '')
      .replace(/[^\p{L}\p{N}]/gu, '')
      .trim();

  for (const q of rawQuestions) {
    const prev = merged[merged.length - 1];

    const isSameNumberAndPrompt =
      prev &&
      ((q.questionNumber &&
        prev.questionNumber === q.questionNumber &&
        normalizeKey(prev.prompt) === normalizeKey(q.prompt)) ||
        (normalizeKey(prev.prompt).length > 12 &&
          normalizeKey(prev.prompt) === normalizeKey(q.prompt) &&
          normalizeKey(prev.sentence) === normalizeKey(q.sentence)));

    if (prev && (q.isContinuationOfPrevPage || isSameNumberAndPrompt)) {
      if (!prev.subPrompt && q.subPrompt) {
        prev.subPrompt = q.subPrompt;
      }
      if (!prev.mainImage && q.mainImage) {
        prev.mainImage = q.mainImage;
        prev.mainImageBox = q.mainImageBox;
      }
      if (!prev.sentence && q.sentence) {
        prev.sentence = q.sentence;
      }

      if (q.dropdowns && q.dropdowns.length > 0) {
        const existingDropdowns = prev.dropdowns ? [...prev.dropdowns] : [];
        for (const incomingD of q.dropdowns) {
          const foundIdx = existingDropdowns.findIndex((d) => d.index === incomingD.index);
          if (foundIdx === -1) {
            existingDropdowns.push(incomingD);
          } else {
            const currentD = existingDropdowns[foundIdx];
            const incomingBetter =
              (incomingD.optionsFromImage && !currentD.optionsFromImage) ||
              incomingD.options.length > currentD.options.length;
            if (incomingBetter) {
              existingDropdowns[foundIdx] = incomingD;
            }
          }
        }
        prev.dropdowns = existingDropdowns.sort((a, b) => a.index - b.index);
      }

      if (q.options && q.options.length > 0) {
        const existingOpts = prev.options ? [...prev.options] : [];
        for (const opt of q.options) {
          const dup = existingOpts.find(
            (o) =>
              (o.text && opt.text && normalizeKey(o.text) === normalizeKey(opt.text)) ||
              (o.id === opt.id && o.text === opt.text && Boolean(o.image) === Boolean(opt.image))
          );
          if (!dup) {
            existingOpts.push({
              ...opt,
              id: String.fromCharCode(65 + existingOpts.length),
            });
          } else if (!dup.image && opt.image) {
            dup.image = opt.image;
          }
        }
        prev.options = existingOpts;
      }

      if (q.pairs && q.pairs.length > 0) {
        const existingPairs = prev.pairs ? [...prev.pairs] : [];
        for (const pair of q.pairs) {
          const dup = existingPairs.find(
            (p) =>
              normalizeKey(p.leftText || p.leftLabel) === normalizeKey(pair.leftText || pair.leftLabel) &&
              normalizeKey(p.rightText || p.rightLabel) === normalizeKey(pair.rightText || pair.rightLabel)
          );
          if (!dup) {
            existingPairs.push({
              ...pair,
              id: `pair_${existingPairs.length + 1}`,
            });
          }
        }
        prev.pairs = existingPairs;
      }

      if (q.orderItems && q.orderItems.length > 0 && (!prev.orderItems || prev.orderItems.length < q.orderItems.length)) {
        prev.orderItems = q.orderItems;
      }

      if (!prev.explanation && q.explanation) {
        prev.explanation = q.explanation;
      }
    } else {
      merged.push({ ...q });
    }
  }

  return merged.map((q, idx) => ({
    ...q,
    questionNumber: idx + 1,
  }));
}

/**
 * Thoroughly audits all 8 question types to catch ANY incomplete data from the original PDF
 * so the AI Auto-Completion engine can build out the missing parts faithfully.
 */
export function checkQuestionNeedsCompletion(q: Question): { incomplete: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (!q.explanation || q.explanation.trim().length < 12) {
    reasons.push('Thiếu giải thích sư phạm chi tiết cho học sinh lớp 1');
  }

  if (q.type === 'single' || q.type === 'multi') {
    if (!q.options || q.options.length < 2) {
      reasons.push('Thiếu các phương án trắc nghiệm A, B, C, D');
    }
    if (
      !q.correctAnswer ||
      (Array.isArray(q.correctAnswer) && q.correctAnswer.length === 0)
    ) {
      reasons.push('Chưa xác định đáp án đúng');
    }
  }

  if (q.type === 'fill') {
    const blankCount = (q.sentence || '').split('[BLANK]').length - 1;
    if (!q.sentence || blankCount <= 0) {
      reasons.push('Câu điền từ thiếu ký hiệu vị trí chỗ trống [BLANK]');
    }
    if (!q.blanks || q.blanks.length === 0 || (blankCount > 0 && q.blanks.length < blankCount)) {
      reasons.push('Thiếu đáp án chuẩn cho các ô trống cần điền');
    }
  }

  if (q.type === 'dropdown') {
    const dropdownTokens = (q.sentence || '').match(/\[DROPDOWN_\d+\]/g) || [];
    if (!q.sentence || dropdownTokens.length === 0) {
      reasons.push('Câu văn thiếu vị trí menu xổ xuống [DROPDOWN_0]');
    }
    if (!q.dropdowns || q.dropdowns.length === 0) {
      reasons.push('Chưa có danh sách lựa chọn cho menu xổ xuống');
    } else {
      q.dropdowns.forEach((d, idx) => {
        const uniqueOpts = Array.from(new Set(d.options.map((o) => o.trim()).filter(Boolean)));
        if (uniqueOpts.length < 3) {
          reasons.push(
            `Menu xổ xuống số ${idx + 1} đang đóng trong PDF (chỉ có ${uniqueOpts.length} lựa chọn, cần đủ 3–4 lựa chọn)`
          );
        }
        if (!d.correct) {
          reasons.push(`Menu xổ xuống số ${idx + 1} chưa có đáp án đúng`);
        }
      });
    }
  }

  if (q.type === 'order') {
    if (!q.orderItems || q.orderItems.length < 2) {
      reasons.push('Thiếu danh sách thẻ cần sắp xếp');
    }
    if (/thứ tự sau|theo thứ tự/i.test(q.prompt) && (!q.subPrompt || q.subPrompt.trim().length === 0)) {
      reasons.push('Câu sắp xếp thiếu dòng dữ kiện phụ (subPrompt) quy định thứ tự');
    }
  }

  if (q.type === 'match') {
    if (!q.pairs || q.pairs.length < 2) {
      reasons.push('Thiếu cặp ghép 2 cột đầy đủ');
    }
  }

  if (q.type === 'group') {
    if (!q.groups || q.groups.length < 2 || q.groups.some((g) => !g.items || g.items.length === 0)) {
      reasons.push('Thiếu rổ chủ đề hoặc thẻ từ ngữ để phân loại');
    }
  }

  if (q.type === 'drag_fill') {
    const dropTokens = (q.sentence || '').match(/\[DROP_\d+\]/g) || [];
    const blankCount = Math.max(dropTokens.length, (q.blanks || []).length);
    if (!q.sentence || dropTokens.length === 0) {
      reasons.push('Câu văn thiếu ô kéo thả [DROP_0]');
    }
    if (!q.blanks || q.blanks.length === 0) {
      reasons.push('Thiếu đáp án chuẩn cho các ô kéo thả');
    }
    if (!q.bank || q.bank.length < blankCount + 1) {
      reasons.push('Kho từ kéo thả (bank) chưa đủ từ đúng và từ nhiễu');
    }
  }

  return {
    incomplete: reasons.length > 0,
    reasons,
  };
}

/**
 * Checks whether a question explicitly asks to observe a picture/drawing
 * yet does not have any image cropped from the PDF.
 */
export function questionMissingReferencedImage(q: Question): boolean {
  const hasAnyImage =
    Boolean(q.mainImage) ||
    Boolean(q.options?.some((o) => o.image)) ||
    Boolean(q.pairs?.some((p) => p.leftImage || p.rightImage)) ||
    Boolean(q.orderItems?.some((it) => it.image));

  if (hasAnyImage) return false;
  return /(bức tranh|hình ảnh dưới|hình vẽ|quan sát hình|nhìn tranh|trong tranh|hình bên)/i.test(
    `${q.prompt} ${q.subPrompt || ''}`
  );
}

/**
 * Safely merges AI-completed fields into an original question while preserving 100%
 * of original cropped images and valid original text from the PDF.
 */
export function mergeCompletedQuestion(origQ: Question, completed: any): Question {
  if (!completed) return origQ;

  // Preserve original cropped option images
  let mergedOptions = origQ.options;
  if (Array.isArray(completed.options) && completed.options.length > 0) {
    if (!origQ.options || origQ.options.length < completed.options.length) {
      mergedOptions = completed.options.map((co: any, idx: number) => {
        const existing = origQ.options?.[idx];
        return {
          id: existing?.id || co.id || String.fromCharCode(65 + idx),
          text: existing?.text || co.text || '',
          label: existing?.label || co.label,
          image: existing?.image,
          imageBox: existing?.imageBox || null,
        };
      });
    }
  }

  let mergedPairs = origQ.pairs;
  if (Array.isArray(completed.pairs) && completed.pairs.length > 0 && (!origQ.pairs || origQ.pairs.length < 2)) {
    mergedPairs = completed.pairs.map((cp: any, idx: number) => {
      const existing = origQ.pairs?.[idx];
      return {
        id: existing?.id || cp.id || `pair_${idx + 1}`,
        leftText: existing?.leftText || cp.leftText || '',
        leftLabel: existing?.leftLabel || cp.leftLabel,
        leftImage: existing?.leftImage,
        leftBox: existing?.leftBox || null,
        rightText: existing?.rightText || cp.rightText || '',
        rightLabel: existing?.rightLabel || cp.rightLabel,
        rightImage: existing?.rightImage,
        rightBox: existing?.rightBox || null,
      };
    });
  }

  let mergedOrderItems = origQ.orderItems;
  if (
    Array.isArray(completed.orderItems) &&
    completed.orderItems.length > 0 &&
    (!origQ.orderItems || origQ.orderItems.length < 2)
  ) {
    mergedOrderItems = completed.orderItems.map((ci: any, idx: number) => {
      const existing = origQ.orderItems?.[idx];
      return {
        id: existing?.id || ci.id || `ord_${idx + 1}`,
        text: existing?.text || ci.text || '',
        label: existing?.label || ci.label,
        image: existing?.image,
        imageBox: existing?.imageBox || null,
      };
    });
  }

  return {
    ...origQ,
    subPrompt: origQ.subPrompt || completed.subPrompt || '',
    sentence:
      origQ.sentence &&
      (origQ.sentence.includes('[BLANK]') ||
        origQ.sentence.includes('[DROPDOWN_') ||
        origQ.sentence.includes('[DROP_'))
        ? origQ.sentence
        : completed.sentence || origQ.sentence || '',
    options: mergedOptions,
    correctAnswer:
      origQ.correctAnswer && (!Array.isArray(origQ.correctAnswer) || origQ.correctAnswer.length > 0)
        ? origQ.correctAnswer
        : completed.correctAnswer,
    blanks: origQ.blanks && origQ.blanks.length > 0 ? origQ.blanks : completed.blanks,
    bank:
      completed.bank && completed.bank.length > (origQ.bank?.length || 0)
        ? completed.bank
        : origQ.bank,
    dropdowns: Array.isArray(completed.dropdowns)
      ? completed.dropdowns.map((cd: any, idx: number) => ({
          index: typeof cd.index === 'number' ? cd.index : idx,
          options:
            Array.isArray(cd.options) && cd.options.length >= 3
              ? cd.options
              : origQ.dropdowns?.[idx]?.options || [],
          correct: cd.correct || origQ.dropdowns?.[idx]?.correct || '',
          optionsFromImage: origQ.dropdowns?.[idx]?.optionsFromImage,
        }))
      : origQ.dropdowns,
    pairs: mergedPairs,
    orderItems: mergedOrderItems,
    groups:
      origQ.groups && origQ.groups.length >= 2 && origQ.groups.every((g) => g.items.length > 0)
        ? origQ.groups
        : completed.groups || origQ.groups,
    explanation: completed.explanation || origQ.explanation,
    aiCompleted: true,
    aiCompletionNote:
      completed.aiCompletionNote ||
      'AI đã xây dựng hoàn thiện các dữ kiện còn thiếu bám sát 100% nội dung đề gốc.',
  };
}
