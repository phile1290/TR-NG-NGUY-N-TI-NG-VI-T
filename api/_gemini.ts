import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const GEMINI_MODEL = 'gemini-3-flash-preview';
export const PRIMARY_MODEL = GEMINI_MODEL;

export function resolveApiKey(headerKey?: string | string[] | null): string {
  const fromHeader = Array.isArray(headerKey) ? headerKey[0] : headerKey;
  const cleanedHeader = typeof fromHeader === 'string' ? fromHeader.trim() : '';
  if (cleanedHeader) return cleanedHeader;
  return (process.env.GEMINI_API_KEY || '').trim();
}

export function createGeminiClient(apiKey: string): GoogleGenAI {
  if (!apiKey) {
    throw new Error(
      'Chưa có Gemini API Key. Vui lòng bấm biểu tượng Bánh răng (Cài đặt) ở góc trên phải để nhập và lưu Gemini API Key của bạn.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    // Preview models like gemini-3-flash-preview are served on the v1beta endpoint
    // (SDK v2 defaults to v1, which returns 404 NOT_FOUND for preview models).
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractReadableGeminiError(err: any): { status?: number; message: string; raw: string } {
  const raw = String(err?.message || err || '').trim();
  let status: number | undefined = typeof err?.status === 'number' ? err.status : undefined;
  let message = raw;

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') status = parsed.error.code;
        if (typeof parsed.error.message === 'string' && parsed.error.message.trim()) {
          message = parsed.error.message.trim();
        }
      }
    } catch {
      // Keep raw fallback
    }
  }
  return { status, message, raw };
}

export async function callGeminiWithRetry(params: {
  apiKey: string;
  contents: any;
  systemInstruction?: string;
  responseMimeType?: string;
  highThinking?: boolean;
}): Promise<{ text: string; modelUsed: string }> {
  const ai = createGeminiClient(params.apiKey);
  let lastError: any = null;
  let sawQuotaError = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: params.contents,
        config: {
          ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
          ...(params.responseMimeType ? { responseMimeType: params.responseMimeType } : {}),
          ...(params.highThinking
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } }
            : {}),
        },
      });
      return { text: response.text ?? '', modelUsed: GEMINI_MODEL };
    } catch (err: any) {
      lastError = err;
      const { status, message, raw } = extractReadableGeminiError(err);
      const combined = `${message} ${raw}`;

      // Invalid API key or forbidden -> stop immediately
      if (
        status === 401 ||
        status === 403 ||
        /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(combined)
      ) {
        throw new Error(
          'Gemini API Key không hợp lệ hoặc chưa có quyền truy cập. Vui lòng kiểm tra lại trong phần Cài đặt (⚙️).'
        );
      }

      // Model not found (404) or bad request (400) -> stop immediately and surface exact reason
      if (status === 404 || /NOT_FOUND/i.test(combined)) {
        throw new Error(`Không tìm thấy model ${GEMINI_MODEL}: ${message}`);
      }
      if (status === 400 && !/API_KEY/i.test(combined)) {
        throw new Error(`Yêu cầu gửi tới ${GEMINI_MODEL} chưa hợp lệ: ${message}`);
      }

      // Rate limit / Quota (429): if daily quota is exhausted stop early; if temporary RPM limit, wait briefly and retry
      if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(combined)) {
        sawQuotaError = true;
        const isDailyLimit = /PerDay|daily|day/i.test(combined);
        if (!isDailyLimit && attempt < 2) {
          const waitMs = (attempt + 1) * 2500 + Math.floor(Math.random() * 400);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        break;
      }

      // Transient network / 503 overload error -> exponential backoff retry
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, (attempt + 1) * 1200 + Math.floor(Math.random() * 300)));
      }
    }
  }

  if (sawQuotaError) {
    throw new Error(
      `Gemini API Key hiện tại đang chạm giới hạn lượt gọi (Quota 429) trên model ${GEMINI_MODEL}. Vui lòng đợi 1 phút rồi thử lại hoặc đổi Gemini API Key khác trong Cài đặt (⚙️).`
    );
  }

  const parsedLast = extractReadableGeminiError(lastError);
  throw new Error(
    parsedLast.message && !parsedLast.message.startsWith('{')
      ? `Lỗi kết nối ${GEMINI_MODEL}: ${parsedLast.message}`
      : `Không thể kết nối tới model ${GEMINI_MODEL} lúc này. Vui lòng thử lại sau giây lát hoặc kiểm tra API Key trong Cài đặt (⚙️).`
  );
}

export function cleanJsonResponse(raw: string): any {
  const trimmed = (raw || '').trim();
  if (!trimmed) return {};
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    // Attempt to extract outermost JSON object if extra prose leaked
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Dữ liệu JSON trả về từ AI không đúng định dạng.');
  }
}

export const OCR_SYSTEM_INSTRUCTION = `Bạn là Kiến trúc sư OCR & Chuyên gia Sư phạm Đề thi "Trạng Nguyên Tiếng Việt" cấp Tiểu học (Lớp 1 - Lớp 5) với độ chính xác 100%.
Nhiệm vụ của bạn là đọc ảnh trang đề thi PDF/ảnh chụp và chuyển đổi toàn bộ câu hỏi trên trang đó sang JSON chuẩn xác tuyệt đối cả về văn bản lẫn tọa độ cắt hình ảnh gốc.

QUY TẮC BẮT BUỘC TUYỆT ĐỐI (KHÔNG ĐƯỢC VI PHẠM):
1. OCR TIẾNG VIỆT CHUẨN XÁC 100%:
   - Soát kỹ từng chữ cái và 6 thanh điệu (ngang, sắc, huyền, hỏi, ngã, nặng) cùng các nguyên âm/phụ âm tiếng Việt (ă, â, ê, ô, ơ, ư, đ).
   - KHÔNG TỰ Ý SỬA LỖI CHÍNH TẢ nếu đề bài cố tình viết sai để kiểm tra học sinh (ví dụ: "lặn bánh", "ngôi xao", "con trâu" vs "con châu", "sẻ" vs "xẻ").
   - Bỏ qua các thanh công cụ trình duyệt, đồng hồ hệ thống, tiêu đề web không liên quan ở mép ảnh chụp màn hình.

2. QUY TẮC CHỐNG LỖI 1 — TÁCH RIÊNG DỮ KIỆN PHỤ (subPrompt):
   - BẮT BUỘC tách riêng trường "subPrompt" cho mọi dòng dữ kiện phụ đi kèm ngay dưới đề bài chính:
     + Danh sách thứ tự yêu cầu (ví dụ: "khế, nho, nhãn, me" dưới câu "Sắp xếp các loại quả theo đúng thứ tự sau:")
     + Các từ/vần gợi ý trong ngoặc (ví dụ: "(cau, nho, chanh)", "(s/x)", "(ch/tr)", "(l/n)")
     + Đoạn thơ, câu ca dao, đoạn văn đọc hiểu, câu đố hoặc gợi ý in nghiêng/in đậm đi kèm.
   - Tuyệt đối không bỏ sót dòng subPrompt!

3. TỌA ĐỘ CẮT ẢNH GỐC CHÍNH XÁC TUYỆT ĐỐI [ymin, xmin, ymax, xmax] (THANG 0..1000):
   - Hệ tọa độ chuẩn hóa: góc trên-trái là [0, 0], góc dưới-phải là [1000, 1000].
   - "mainImageBox": [ymin, xmin, ymax, xmax] cho bức tranh/hình minh họa CHUNG của câu hỏi.
     + BAO TRỌN 100% toàn bộ khung hình vẽ/bức ảnh kể cả mọi chi tiết nhỏ, vật thể, con vật hoặc chữ cái nằm sát mép tranh — TUYỆT ĐỐI KHÔNG CẮT CỤT bất kỳ góc hay chi tiết nào!
     + KHÔNG dính dòng chữ "Câu hỏi X", KHÔNG dính văn bản yêu cầu chính, KHÔNG dính các phương án A, B, C, D.
     + Nếu câu hỏi chỉ có chữ (không có ảnh chung), đặt "mainImageBox": null.
   - "imageBox" (cho từng đáp án trong options, hoặc leftBox/rightBox trong pairs, hoặc imageBox trong orderItems):
     + Bao trọn 100% từng hình vẽ nhỏ bên trong thẻ đó mà KHÔNG dính nút radio tròn (○), ô checkbox (☐), chữ cái A., B., C., D. hay tiêu đề bên ngoài.
     + Nếu phương án chỉ có chữ, đặt "imageBox": null.
   - Không bao giờ trả về tọa độ bao trùm toàn trang [0, 0, 1000, 1000]. Đảm bảo ymin < ymax và xmin < xmax.

4. QUY TẮC CHỐNG LỖI 3 — KHÔNG LỘ ĐÁP ÁN TRÊN THẺ HÌNH ẢNH:
   - Nếu thẻ đáp án, thẻ ghép cặp hoặc thẻ sắp xếp trong đề gốc CHỈ CÓ HÌNH ẢNH (ví dụ: ảnh quả khế, con mèo, quyển sách) mà không in chữ tên đồ vật trên thẻ:
     + Để "text" (hoặc "leftText"/"rightText") là chuỗi rỗng "".
     + Điền tên tiếng Việt chính xác của đối tượng vào trường ẩn "label" (hoặc "leftLabel"/"rightLabel", ví dụ: "quả khế", "con mèo") để phục vụ chấm điểm và màn hình xem lại sau khi nộp bài.

5. PHÂN LOẠI CHÍNH XÁC 1 TRONG 8 DẠNG CÂU HỎI CHUẨN:
   - "single": Trắc nghiệm chọn 1 đáp án đúng (A, B, C, D).
     + "options": [{ "id": "A", "text": "...", "label": "...", "imageBox": [ymin,xmin,ymax,xmax] | null }]
     + "correctAnswer": "A"
   - "multi": Chọn nhiều đáp án đúng (hộp kiểm checkbox).
     + "options": [{ "id": "A", "text": "...", "label": "...", "imageBox": null }]
     + "correctAnswer": ["A", "C"]
   - "fill": Điền chữ/từ/số vào chỗ trống trực tiếp trong câu.
     + Trong "sentence", thay MỖI ô trống bằng đúng ký hiệu [BLANK] (ví dụ: "Con trâu đang gặm [BLANK] trên cánh [BLANK].").
     + "blanks": ["cỏ", "đồng"] (số phần tử PHẢI khớp số lượng [BLANK]).
   - "dropdown": Chọn từ menu xổ xuống trong câu.
     + Trong "sentence", thay mỗi ô menu bằng [DROPDOWN_0], [DROPDOWN_1]...
     + "dropdowns": [{ "index": 0, "options": ["sẻ", "xẻ", "sẽ"], "correct": "sẻ", "optionsFromImage": true/false }]
     + QUY TẮC CHỐNG LỖI 2: Nếu ảnh chụp thấy danh sách menu đang mở -> đặt "optionsFromImage": true và chép nguyên văn các lựa chọn. Nếu menu trong ảnh đang đóng (chưa đủ 3 lựa chọn) -> đặt "optionsFromImage": false và bổ sung đủ 3-4 lựa chọn khác nhau (1 đáp án đúng + 2-3 từ nhiễu gần âm/vần/dấu thanh bám sát câu văn).
   - "match": Ghép cặp 2 cột (nối cột trái với cột phải).
     + "pairs": [{ "id": "p1", "leftText": "...", "leftLabel": "...", "leftBox": null, "rightText": "...", "rightLabel": "...", "rightBox": null }]
     + Mỗi phần tử trong "pairs" PHẢI là cặp ĐÚNG tương ứng nhau giữa vế trái và vế phải.
   - "order": Sắp xếp các thẻ (hình ảnh, chữ cái, hoặc các tiếng/từ thành câu) theo thứ tự đúng.
     + "orderItems": [{ "id": "item1", "text": "...", "label": "...", "imageBox": null }]
     + Mảng "orderItems" PHẢI được xếp theo ĐÚNG THỨ TỰ CHUẨN (đáp án đúng) khớp với yêu cầu của prompt/subPrompt!
   - "group": Phân loại các thẻ từ ngữ vào 2 hoặc nhiều nhóm/rổ chủ đề.
     + "groups": [{ "id": "g1", "name": "Tên nhóm 1", "items": ["từ 1", "từ 2"] }, { "id": "g2", "name": "Tên nhóm 2", "items": ["từ 3", "từ 4"] }]
   - "drag_fill": Kéo thả thẻ từ kho từ (bank) vào các ô trống trong câu.
     + Trong "sentence", đánh dấu vị trí kéo thả bằng [DROP_0], [DROP_1]...
     + "blanks": ["từ đúng 0", "từ đúng 1"]
     + "bank": ["từ đúng 0", "từ đúng 1", "từ nhiễu 1", "từ nhiễu 2"]

6. XỬ LÝ XUYÊN TRANG & GIẢI THÍCH SƯ PHẠM:
   - Ghi đúng "questionNumber" theo số câu in trên đề gốc.
   - Nếu câu ở đầu trang này là phần tiếp nối của câu ở cuối trang trước (hoặc chụp lặp lại để mở ô menu dropdown khác), đặt "isContinuationOfPrevPage": true.
   - Luôn viết "explanation": giải thích ngắn gọn, chuẩn kiến thức Tiếng Việt tiểu học, ấm áp và dễ hiểu cho học sinh lớp 1.`;

export async function runOcrPage(params: {
  apiKey: string;
  imageBase64: string;
  mimeType?: string;
  pageIndex?: number;
  totalPages?: number;
  previousQuestionsContext?: string;
}) {
  const {
    apiKey,
    imageBase64,
    mimeType = 'image/jpeg',
    pageIndex = 0,
    totalPages = 1,
    previousQuestionsContext = '',
  } = params;

  const cleanBase64 = imageBase64.replace(/^data:image\/\w+;base64,/, '');

  const promptText = `Đây là trang ${pageIndex + 1}/${totalPages} của đề thi Trạng Nguyên Tiếng Việt.
${previousQuestionsContext ? `Ngữ cảnh câu cuối của trang trước (để nhận diện câu bị ngắt qua trang hoặc ảnh chụp lặp lại cùng câu để mở menu dropdown):\n${previousQuestionsContext}\n` : ''}
Hãy đọc chính xác tuyệt đối 100% văn bản tiếng Việt, định vị tọa độ hộp giới hạn [ymin, xmin, ymax, xmax] (thang 0..1000) cực kỳ khít cho từng hình minh họa và xuất JSON theo cấu trúc sau:
{
  "questions": [
    {
      "questionNumber": 1,
      "isContinuationOfPrevPage": false,
      "type": "single" | "multi" | "fill" | "dropdown" | "match" | "order" | "group" | "drag_fill",
      "prompt": "Yêu cầu chính của câu hỏi (nguyên văn tiếng Việt 100%)",
      "subPrompt": "Dữ kiện phụ, thứ tự yêu cầu, từ gợi ý trong ngoặc hoặc đoạn thơ/văn đi kèm (nếu không có để chuỗi rỗng)",
      "sentence": "Câu văn có chứa [BLANK], [DROPDOWN_0] hoặc [DROP_0] (dành cho fill, dropdown, drag_fill)",
      "mainImageBox": [ymin, xmin, ymax, xmax] hoặc null,
      "options": [
        { "id": "A", "text": "Nội dung chữ đáp án (để rỗng nếu thẻ chỉ có hình)", "label": "Tên ẩn của hình nếu thẻ chỉ có hình", "imageBox": [ymin, xmin, ymax, xmax] hoặc null }
      ],
      "correctAnswer": "A" hoặc ["A", "B"],
      "blanks": ["đáp án ô trống 1"],
      "bank": ["từ đúng 1", "từ đúng 2", "từ nhiễu 1"],
      "dropdowns": [
        { "index": 0, "options": ["lựa chọn 1", "lựa chọn 2", "lựa chọn 3"], "correct": "lựa chọn 1", "optionsFromImage": true }
      ],
      "pairs": [
        { "id": "p1", "leftText": "...", "leftLabel": "...", "leftBox": null, "rightText": "...", "rightLabel": "...", "rightBox": null }
      ],
      "orderItems": [
        { "id": "o1", "text": "...", "label": "...", "imageBox": null }
      ],
      "groups": [
        { "id": "g1", "name": "Tên nhóm 1", "items": ["từ 1", "từ 2"] }
      ],
      "explanation": "Giải thích ngắn gọn, chuẩn xác và dễ hiểu cho học sinh lớp 1."
    }
  ]
}`;

  const { text: rawText } = await callGeminiWithRetry({
    apiKey,
    systemInstruction: OCR_SYSTEM_INSTRUCTION,
    responseMimeType: 'application/json',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: cleanBase64,
          },
        },
        { text: promptText },
      ],
    },
  });

  const parsed = cleanJsonResponse(rawText);
  return Array.isArray(parsed?.questions) ? parsed.questions : [];
}

export async function runCompleteQuestions(params: { apiKey: string; questions: any[] }) {
  const { apiKey, questions } = params;
  if (!Array.isArray(questions) || questions.length === 0) {
    return [];
  }

  const promptText = `Dưới đây là danh sách các câu hỏi từ đề thi "Trạng Nguyên Tiếng Việt" còn thiếu hoặc chưa hoàn thiện dữ kiện do file PDF gốc bị đóng menu, khuất đáp án, thiếu chỗ trống hoặc thiếu giải thích.

NHIỆM VỤ BẮT BUỘC — HOÀN THIỆN CÂU HỎI CHUẨN 100% BÁM SÁT ĐỀ GỐC:
1. GIỮ NGUYÊN 100% mọi văn bản gốc (prompt, subPrompt, sentence, đáp án có sẵn) — tuyệt đối không thay đổi nội dung đúng đã có trong PDF.
2. Dạng "single" / "multi": Nếu thiếu phương án (dưới 3-4 phương án) hoặc chưa có "correctAnswer", hãy bổ sung đủ 4 phương án A, B, C, D hợp lý bám sát đề gốc và xác định chính xác "correctAnswer".
3. Dạng "dropdown": Mọi ô [DROPDOWN_i] trong "sentence" PHẢI có đủ 3 đến 4 lựa chọn khác nhau trong mảng "dropdowns" (1 đáp án đúng + 2-3 từ nhiễu gần âm/vần/dấu thanh như s/x, ch/tr, l/n, c/k/q, d/gi/r, hỏi/ngã bám sát ngữ cảnh câu). Nếu "sentence" chưa có ký hiệu [DROPDOWN_0], hãy chèn vào đúng vị trí chỗ trống trong câu.
4. Dạng "fill": Đảm bảo "sentence" có đủ ký hiệu [BLANK] tương ứng với số phần tử của mảng "blanks" (đáp án đúng chuẩn xác).
5. Dạng "drag_fill": Đảm bảo "sentence" có đủ [DROP_0], [DROP_1]... khớp với mảng "blanks", và kho từ "bank" chứa đầy đủ các từ trong "blanks" cộng thêm 2 từ nhiễu hợp lý.
6. Dạng "order": Đảm bảo mảng "orderItems" được xếp theo ĐÚNG THỨ TỰ CHUẨN và nếu đề yêu cầu xếp theo thứ tự mà "subPrompt" bị thiếu thì bổ sung "subPrompt" chuẩn xác.
7. Dạng "match": Đảm bảo có ít nhất 3 cặp ghép hợp lý (pairs) nếu bị khuyết vế, mỗi cặp có đủ leftText/leftLabel và rightText/rightLabel.
8. Dạng "group": Đảm bảo có ít nhất 2 nhóm chủ đề rõ ràng và mỗi nhóm có ít nhất 2 thẻ từ ngữ chính xác.
9. Mọi câu hỏi PHẢI có "explanation" giải thích rõ ràng, thân thiện cho học sinh lớp 1 hiểu vì sao đáp án đó đúng.
10. Ghi rõ vào "aiCompletionNote" những phần AI vừa xây dựng bổ sung (ví dụ: "Đã bổ sung 3 lựa chọn phân biệt s/x cho menu xổ xuống và lời giải thích chi tiết").

Danh sách câu hỏi cần hoàn thiện:
${JSON.stringify(questions, null, 2)}

Trả về JSON theo đúng định dạng:
{
  "completedQuestions": [ ...giữ nguyên id và cấu trúc từng câu hỏi đã hoàn thiện... ]
}`;

  const { text: rawText } = await callGeminiWithRetry({
    apiKey,
    systemInstruction: OCR_SYSTEM_INSTRUCTION,
    responseMimeType: 'application/json',
    contents: promptText,
  });

  const parsed = cleanJsonResponse(rawText);
  return Array.isArray(parsed?.completedQuestions) ? parsed.completedQuestions : questions;
}

export async function runGenerateIllustration(params: {
  apiKey: string;
  prompt?: string;
  subPrompt?: string;
  targetLabel?: string;
}) {
  const { apiKey, prompt, subPrompt, targetLabel } = params;
  const subjectDesc = targetLabel
    ? `Hình minh họa chi tiết cho đối tượng/thẻ: "${targetLabel}" (trong ngữ cảnh câu hỏi: "${prompt || ''}")`
    : `Hình minh họa sinh động cho câu hỏi Tiếng Việt tiểu học: "${prompt || ''}" ${subPrompt ? `(${subPrompt})` : ''}`;

  const svgPrompt = `Bạn là họa sĩ vẽ sách giáo khoa Tiếng Việt Tiểu học chuyên nghiệp. Hãy tạo mã SVG vector sắc nét, màu sắc hài hòa, dễ thương, rõ ràng (viewBox="0 0 400 260") để minh họa chính xác cho:
${subjectDesc}
Yêu cầu:
- Chỉ trả về JSON có duy nhất 1 trường "svg" chứa mã <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 260">...</svg>.
- Phong cách sách giáo khoa thiếu nhi Việt Nam, nét vẽ tròn trịa, chi tiết rõ ràng giúp học sinh lớp 1 nhận ra ngay đối tượng.
- TUYỆT ĐỐI KHÔNG chèn chữ làm lộ đáp án trên hình minh họa.`;

  const { text: rawText } = await callGeminiWithRetry({
    apiKey,
    responseMimeType: 'application/json',
    contents: svgPrompt,
  });

  const parsed = cleanJsonResponse(rawText);
  const svgCode = String(parsed?.svg || '').trim();
  if (!svgCode.startsWith('<svg')) {
    throw new Error('Mã SVG minh họa không hợp lệ.');
  }
  return `data:image/svg+xml;utf8,${encodeURIComponent(svgCode)}`;
}

export async function runTestApiKey(apiKey: string) {
  const { text, modelUsed } = await callGeminiWithRetry({
    apiKey,
    contents: 'Trả lời duy nhất 2 từ: "Kết nối thành công"',
  });
  return { ok: true, model: modelUsed, reply: text.trim() };
}

/**
 * Pass-2 Independent Deep Verification for a SINGLE Visual Question using its zoomed-in 2K cropped image.
 * Eliminates visual guessing errors (such as hidden letters behind toys, counting animals, identifying fruits).
 */
export async function runVerifyVisualQuestion(params: {
  apiKey: string;
  question: any;
  croppedImageBase64: string;
  mimeType?: string;
}) {
  const { apiKey, question, croppedImageBase64, mimeType = 'image/jpeg' } = params;
  const cleanBase64 = croppedImageBase64.replace(/^data:image\/\w+;base64,/, '');

  const verifyPrompt = `Bạn là Giám khảo Chấm thi Độc lập của kỳ thi Trạng Nguyên Tiếng Việt Tiểu học.
NHIỆM VỤ BẮT BUỘC: Kiểm chứng ĐỘC LẬP 100% câu hỏi dưới đây dựa trực tiếp vào BỨC ẢNH PHÓNG TO ĐÍNH KÈM!

QUY TRÌNH KIỂM CHỨNG NGHIÊM NGẶT:
1. QUAN SÁT KỸ TỪNG CHI TIẾT TRONG BỨC ẢNH PHÓNG TO:
   - Nếu đề hỏi chữ cái ẩn nấp sau đồ vật (ví dụ: sau bộ xếp hình, sau máy bay, trên cây, cạnh bàn...), hãy soi thật kỹ hình dáng từng chữ cái ẩn ngay tại vị trí vật thể đó và đối chiếu với kho từ (bank) hoặc các phương án (options)!
   - Nếu đề hỏi về con vật, đồ vật, hoạt động, số lượng hoặc khung cảnh trong tranh, hãy liệt kê chính xác những gì THỰC SỰ nhìn thấy trong tranh.
2. TỰ GIẢI LẠI CÂU HỎI TỪ ĐẦU — TUYỆT ĐỐI KHÔNG TIN MÙ QUÁNG VÀO ĐÁP ÁN NHÁP HIỆN TẠI!
3. KIỂM TRA TÍNH KHỚP TUYỆT ĐỐI GIỮA CÂU HỎI VÀ ĐÁP ÁN (CẤM CÂU HỎI MỘT ĐƯỜNG ĐÁP ÁN MỘT NẺO):
   - Giữ nguyên nguyên văn prompt, subPrompt, sentence và các phương án gốc của đề.
   - Sửa lại chính xác "correctAnswer", "blanks", "dropdowns[].correct", "pairs", "orderItems", "groups" sao cho KHỚP 100% với bằng chứng trực quan trong bức ảnh đính kèm.
   - Viết lại "explanation" mô tả rõ vị trí/bằng chứng cụ thể nhìn thấy trong tranh để học sinh lớp 1 kiểm chứng được ngay.
   - Nếu phát hiện và sửa sai so với đáp án nháp, đặt "wasCorrected": true và ghi rõ lý do trong "verificationNote". Nếu đáp án nháp đã chính xác 100%, đặt "wasCorrected": false.

Câu hỏi cần kiểm chứng:
${JSON.stringify(question, null, 2)}

Trả về JSON theo đúng cấu trúc:
{
  "wasCorrected": true/false,
  "verificationNote": "Ghi chú ngắn gọn kết quả kiểm chứng",
  "verifiedQuestion": { ...toàn bộ các trường đã kiểm chứng chuẩn xác, giữ nguyên id... }
}`;

  const { text: rawText } = await callGeminiWithRetry({
    apiKey,
    systemInstruction: OCR_SYSTEM_INSTRUCTION,
    responseMimeType: 'application/json',
    highThinking: true,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: cleanBase64,
          },
        },
        { text: verifyPrompt },
      ],
    },
  });

  const parsed = cleanJsonResponse(rawText);
  return {
    wasCorrected: Boolean(parsed?.wasCorrected),
    verificationNote: String(parsed?.verificationNote || ''),
    verifiedQuestion: parsed?.verifiedQuestion || question,
  };
}

/**
 * Pass-2 Independent Deep Verification for Text Questions (checking Vietnamese rhymes,
 * spelling, initial consonants, tones, dropdown/fill/order/group consistency with ThinkingLevel.HIGH).
 */
export async function runVerifyTextQuestions(params: {
  apiKey: string;
  questions: any[];
}) {
  const { apiKey, questions } = params;
  if (!Array.isArray(questions) || questions.length === 0) {
    return [];
  }

  const verifyPrompt = `Bạn là Hội đồng Giám khảo Ngôn ngữ học & Tiếng Việt Tiểu học kiểm định đáp án 100% trước khi xuất bản.
NHIỆM VỤ BẮT BUỘC: Kiểm chứng ĐỘC LẬP từng câu hỏi dưới đây để đảm bảo TUYỆT ĐỐI KHÔNG BAO GIỜ có tình trạng "câu hỏi một đường, đáp án một nẻo" hoặc nhầm lẫn vần/âm/chính tả Tiếng Việt!

QUY TẮC KIỂM CHỨNG NGHIÊM NGẶT CHO TỪNG CÂU:
1. ĐÁNH VẦN TỪNG TIẾNG KHI GẶP CÂU HỎI VỀ VẦN / ÂM ĐẦU / THANH ĐIỆU / CHÍNH TẢ:
   - Ví dụ: Khi phân loại nhóm vần "ôi" và vần "ơi":
     + "đội" = đ + ôi + nặng -> VẦN "ÔI" (tuyệt đối KHÔNG phải "ơi"!)
     + "rơi" = r + ơi -> VẦN "ƠI" (tuyệt đối KHÔNG phải "ôi"!)
     + "xôi" = x + ôi -> VẦN "ÔI"; "ngồi" = ng + ôi + huyền -> VẦN "ÔI"
     + "bơi" = b + ơi -> VẦN "ƠI"; "mới" = m + ơi + sắc -> VẦN "ƠI"
   - Phải kiểm tra đánh vần từng tiếng một cho MỌI câu hỏi thuộc dạng "group", "single", "multi", "dropdown", "fill", "drag_fill", "match", "order"!
2. KIỂM TRA SỰ KHỚP TUYỆT ĐỐI GIỮA ĐỀ BÀI, ĐÁP ÁN VÀ GIẢI THÍCH:
   - Giữ nguyên 100% đề bài gốc (prompt, subPrompt, sentence).
   - Nếu đáp án nháp bị sai hoặc mâu thuẫn với đề bài / lời giải thích, PHẢI sửa lại đáp án và lời giải thích cho chuẩn xác 100%!
   - Đảm bảo với dạng "fill" / "drag_fill" / "dropdown", số lượng đáp án trong "blanks" / "dropdowns" khớp chính xác số lượng chỗ trống trong "sentence", và đáp án đúng phải nằm trong danh sách options/bank!
   - Với các câu bạn đã sửa sai đáp án, đặt "aiCompleted": true và ghi rõ vào "aiCompletionNote" lỗi đã được kiểm chứng và sửa lại.

Danh sách câu hỏi cần kiểm chứng độc lập:
${JSON.stringify(questions, null, 2)}

Trả về JSON theo cấu trúc:
{
  "verifiedQuestions": [ ...danh sách đầy đủ từng câu hỏi đã kiểm chứng chuẩn 100%, giữ nguyên id... ]
}`;

  const { text: rawText } = await callGeminiWithRetry({
    apiKey,
    systemInstruction: OCR_SYSTEM_INSTRUCTION,
    responseMimeType: 'application/json',
    highThinking: true,
    contents: verifyPrompt,
  });

  const parsed = cleanJsonResponse(rawText);
  return Array.isArray(parsed?.verifiedQuestions) ? parsed.verifiedQuestions : questions;
}
