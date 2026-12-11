import { AppSettings, ExamSet, Question, UserAnswerValue } from '../types';

const DB_NAME = 'TrangNguyenAIStudioDB';
const DB_VERSION = 2;
const STORE_EXAMS = 'exams';
const STORE_SETTINGS = 'settings';
const LS_API_KEY_BACKUP = 'tn_ai_studio_gemini_key';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_EXAMS)) {
        db.createObjectStore(STORE_EXAMS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getSavedGeminiApiKey(): Promise<string> {
  try {
    const db = await openDB();
    const keyFromDB = await new Promise<string>((resolve) => {
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const store = tx.objectStore(STORE_SETTINGS);
      const req = store.get('user_settings');
      req.onsuccess = () => {
        const record = req.result as AppSettings | undefined;
        resolve((record?.geminiApiKey || '').trim());
      };
      req.onerror = () => resolve('');
    });
    if (keyFromDB) return keyFromDB;
  } catch (e) {
    console.warn('IndexedDB getSavedGeminiApiKey fallback to localStorage:', e);
  }
  try {
    return (localStorage.getItem(LS_API_KEY_BACKUP) || '').trim();
  } catch {
    return '';
  }
}

export async function saveGeminiApiKey(apiKey: string): Promise<void> {
  const cleaned = apiKey.trim();
  try {
    if (cleaned) {
      localStorage.setItem(LS_API_KEY_BACKUP, cleaned);
    } else {
      localStorage.removeItem(LS_API_KEY_BACKUP);
    }
  } catch {}

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    const store = tx.objectStore(STORE_SETTINGS);
    const record: AppSettings = {
      id: 'user_settings',
      geminiApiKey: cleaned,
      updatedAt: Date.now(),
    };
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function buildApiHeaders(geminiApiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const trimmed = (geminiApiKey || '').trim();
  if (trimmed) {
    headers['X-Gemini-Api-Key'] = trimmed;
  }
  return headers;
}

export async function getAllExamsFromDB(): Promise<ExamSet[]> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_EXAMS, 'readonly');
      const store = tx.objectStore(STORE_EXAMS);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result as ExamSet[]) || [];
        list.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.error('IndexedDB getAllExamsFromDB error:', e);
    return [];
  }
}

export async function saveExamToDB(exam: ExamSet): Promise<void> {
  const db = await openDB();
  const payload: ExamSet = { ...exam, updatedAt: Date.now() };
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_EXAMS, 'readwrite');
      const store = tx.objectStore(STORE_EXAMS);
      store.put(payload);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err: any) {
    // Graceful recovery if browser IndexedDB quota is tight on huge multi-page PDFs
    if (err?.name === 'QuotaExceededError' && payload.pdfPages.length > 0) {
      const fallbackPayload: ExamSet = { ...payload, pdfPages: payload.pdfPages.slice(0, 5) };
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_EXAMS, 'readwrite');
        const store = tx.objectStore(STORE_EXAMS);
        store.put(fallbackPayload);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return;
    }
    throw err;
  }
}

export async function deleteExamFromDB(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EXAMS, 'readwrite');
    const store = tx.objectStore(STORE_EXAMS);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function exportExamToJsonFile(exam: ExamSet) {
  const jsonStr = JSON.stringify(exam, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = exam.title
    .toLowerCase()
    .replace(/[^a-z0-9\p{L}]+/gu, '-')
    .replace(/^-|-$/g, '');
  a.href = url;
  a.download = `${safeName || 'de-thi-trang-nguyen'}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Helper to create crisp inline SVG data URLs for the built-in 8-question sample exam
function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`;
}

export const SAMPLE_SVG_ASSETS = {
  lotusPond: svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 220">
      <rect width="420" height="220" rx="20" fill="#E0F2FE"/>
      <ellipse cx="210" cy="175" rx="190" ry="35" fill="#38BDF8" opacity="0.45"/>
      <ellipse cx="120" cy="175" rx="52" ry="18" fill="#10B981"/>
      <ellipse cx="295" cy="180" rx="58" ry="20" fill="#059669"/>
      <!-- Hoa sen -->
      <g transform="translate(210, 115)">
        <path d="M0,-55 C18,-25 22,5 0,25 C-22,5 -18,-25 0,-55 Z" fill="#F43F5E"/>
        <path d="M-6,-42 C-32,-20 -35,10 -4,25 Z" fill="#FB7185"/>
        <path d="M6,-42 C32,-20 35,10 4,25 Z" fill="#FB7185"/>
        <path d="M-12,-25 C-48,-5 -44,22 -6,26 Z" fill="#FDA4AF"/>
        <path d="M12,-25 C48,-5 44,22 6,26 Z" fill="#FDA4AF"/>
        <circle cx="0" cy="12" r="12" fill="#FBBF24"/>
      </g>
      <circle cx="65" cy="45" r="22" fill="#FDE047"/>
    </svg>
  `),
  rooster: svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 160">
      <rect width="200" height="160" rx="16" fill="#FFFBEB"/>
      <path d="M125,85 Q158,60 150,110 Q140,95 125,105 Z" fill="#047857"/>
      <ellipse cx="100" cy="95" rx="34" ry="26" fill="#F59E0B"/>
      <circle cx="78" cy="65" r="18" fill="#EF4444"/>
      <path d="M70,48 C72,35 80,35 82,47 C86,36 94,38 90,50 Z" fill="#DC2626"/>
      <polygon points="60,65 46,70 60,75" fill="#FBBF24"/>
      <circle cx="73" cy="62" r="3.5" fill="#1E293B"/>
      <line x1="92" y1="120" x2="92" y2="142" stroke="#D97706" stroke-width="4" stroke-linecap="round"/>
      <line x1="110" y1="120" x2="110" y2="142" stroke="#D97706" stroke-width="4" stroke-linecap="round"/>
    </svg>
  `),
  cat: svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 160">
      <rect width="200" height="160" rx="16" fill="#FEF2F2"/>
      <ellipse cx="100" cy="105" rx="36" ry="24" fill="#FB923C"/>
      <circle cx="100" cy="68" r="24" fill="#FDBA74"/>
      <polygon points="80,52 74,28 94,45" fill="#EA580C"/>
      <polygon points="120,52 126,28 106,45" fill="#EA580C"/>
      <circle cx="91" cy="65" r="3.5" fill="#1E293B"/>
      <circle cx="109" cy="65" r="3.5" fill="#1E293B"/>
      <polygon points="100,72 95,77 105,77" fill="#F43F5E"/>
      <line x1="65" y1="72" x2="84" y2="74" stroke="#9A3412" stroke-width="2"/>
      <line x1="116" y1="74" x2="135" y2="72" stroke="#9A3412" stroke-width="2"/>
    </svg>
  `),
  fish: svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 160">
      <rect width="200" height="160" rx="16" fill="#ECFEFF"/>
      <polygon points="135,80 168,55 162,80 168,105" fill="#0284C7"/>
      <ellipse cx="95" cy="80" rx="46" ry="28" fill="#38BDF8"/>
      <path d="M85,53 Q100,35 112,54 Z" fill="#0284C7"/>
      <circle cx="68" cy="74" r="4.5" fill="#0F172A"/>
      <circle cx="66" cy="72" r="1.5" fill="#FFFFFF"/>
    </svg>
  `),
  starfruit: svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 150">
      <rect width="180" height="150" rx="16" fill="#FEFCE8"/>
      <ellipse cx="90" cy="78" rx="44" ry="28" fill="#FACC15" stroke="#CA8A04" stroke-width="3"/>
      <path d="M52,65 Q90,52 128,65" fill="none" stroke="#CA8A04" stroke-width="3"/>
      <path d="M52,90 Q90,103 128,90" fill="none" stroke="#CA8A04" stroke-width="3"/>
      <polygon points="135,78 143,72 141,82 148,87 138,88 134,96 130,87 122,84 129,78" fill="#EAB308"/>
    </svg>
  `),
  grapes: svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 150">
      <rect width="180" height="150" rx="16" fill="#FAF5FF"/>
      <path d="M90,25 L90,45" stroke="#78350F" stroke-width="5" stroke-linecap="round"/>
      <path d="M90,38 Q110,25 118,40 Q102,48 90,38 Z" fill="#16A34A"/>
      <circle cx="74" cy="58" r="14" fill="#9333EA"/>
      <circle cx="94" cy="58" r="14" fill="#A855F7"/>
      <circle cx="112" cy="58" r="14" fill="#7E22CE"/>
      <circle cx="82" cy="78" r="14" fill="#A855F7"/>
      <circle cx="102" cy="78" r="14" fill="#9333EA"/>
      <circle cx="92" cy="98" r="14" fill="#7E22CE"/>
    </svg>
  `),
  longan: svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 150">
      <rect width="180" height="150" rx="16" fill="#FFFBEB"/>
      <path d="M55,35 L125,55" stroke="#78350F" stroke-width="4" stroke-linecap="round"/>
      <circle cx="68" cy="75" r="18" fill="#D97706" stroke="#92400E" stroke-width="2.5"/>
      <circle cx="102" cy="85" r="19" fill="#F59E0B" stroke="#92400E" stroke-width="2.5"/>
      <circle cx="86" cy="108" r="17" fill="#D97706" stroke="#92400E" stroke-width="2.5"/>
    </svg>
  `),
  tamarind: svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 150">
      <rect width="180" height="150" rx="16" fill="#FEF3C7"/>
      <path d="M45,95 C55,55 85,50 105,65 C122,78 138,60 142,82 C145,105 115,112 95,95 C75,80 55,115 45,95 Z" fill="#92400E" stroke="#78350F" stroke-width="3"/>
    </svg>
  `),
  samplePageSheet: svgToDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000">
      <rect width="800" height="1000" fill="#FFFFFF"/>
      <rect x="30" y="30" width="740" height="940" rx="16" fill="#FFFDF5" stroke="#059669" stroke-width="4"/>
      <text x="400" y="85" text-anchor="middle" font-family="sans-serif" font-size="28" font-weight="bold" fill="#047857">ĐỀ THI MẪU TRẠNG NGUYÊN TIẾNG VIỆT LỚP 1</text>
      <rect x="70" y="130" width="300" height="180" rx="12" fill="#E0F2FE" stroke="#0284C7" stroke-width="2"/>
      <circle cx="220" cy="220" r="45" fill="#F43F5E"/>
      <rect x="430" y="130" width="300" height="180" rx="12" fill="#FEF3C7" stroke="#D97706" stroke-width="2"/>
      <ellipse cx="580" cy="220" rx="60" ry="35" fill="#FACC15"/>
      <rect x="70" y="360" width="660" height="240" rx="12" fill="#ECFDF5" stroke="#10B981" stroke-width="2"/>
      <circle cx="220" cy="480" r="55" fill="#F59E0B"/>
      <circle cx="400" cy="480" r="55" fill="#A855F7"/>
      <circle cx="580" cy="480" r="55" fill="#38BDF8"/>
    </svg>
  `),
};

export function createSampleExamSet(): ExamSet {
  const now = Date.now();
  const questions: Question[] = [
    {
      id: 'sample_q1',
      questionNumber: 1,
      pageIndex: 0,
      type: 'single',
      prompt: 'Quan sát bức tranh dưới đây và cho biết bông hoa gì đang nở rộ trong đầm?',
      subPrompt: 'Gợi ý: Quốc hoa của Việt Nam, nở vào mùa hè tỏa hương thơm ngát.',
      mainImage: SAMPLE_SVG_ASSETS.lotusPond,
      options: [
        { id: 'A', text: 'Hoa sen', label: 'Hoa sen' },
        { id: 'B', text: 'Hoa hướng dương', label: 'Hoa hướng dương' },
        { id: 'C', text: 'Hoa đào', label: 'Hoa đào' },
        { id: 'D', text: 'Hoa mai vàng', label: 'Hoa mai vàng' },
      ],
      correctAnswer: 'A',
      explanation: 'Trong bức tranh là bông hoa sen hồng đang nở giữa đầm lá xanh mát. Đáp án đúng là A. Hoa sen.',
    },
    {
      id: 'sample_q2',
      questionNumber: 2,
      pageIndex: 0,
      type: 'multi',
      prompt: 'Chọn TẤT CẢ các đám mây chứa tiếng bắt đầu bằng âm "b" (có thể chọn nhiều đáp án):',
      subPrompt: 'Lưu ý: Đọc kỹ từng chữ cái đầu tiên của mỗi từ trước khi đánh dấu chọn.',
      options: [
        { id: 'A', text: 'bông bềnh' },
        { id: 'B', text: 'dòng sông' },
        { id: 'C', text: 'bàn học' },
        { id: 'D', text: 'cánh buồm' },
      ],
      correctAnswer: ['A', 'C', 'D'],
      explanation: 'Các từ có tiếng bắt đầu bằng âm "b" là: "bông bềnh" (A), "bàn học" (C) và "cánh buồm" (D - tiếng "buồm" có âm đầu "b"). Từ "dòng sông" không có âm "b".',
    },
    {
      id: 'sample_q3',
      questionNumber: 3,
      pageIndex: 0,
      type: 'fill',
      prompt: 'Điền chữ cái hoặc vần thích hợp vào chỗ trống để hoàn thành câu ca dao sau:',
      subPrompt: 'Gợi ý điền từ trong ngoặc: (công cha, nghĩa mẹ)',
      sentence: '[BLANK] như núi Thái Sơn, [BLANK] như nước trong nguồn chảy ra.',
      blanks: ['Công cha', 'nghĩa mẹ'],
      explanation: 'Câu ca dao quen thuộc về lòng biết ơn cha mẹ: "Công cha như núi Thái Sơn, nghĩa mẹ như nước trong nguồn chảy ra."',
    },
    {
      id: 'sample_q4',
      questionNumber: 4,
      pageIndex: 0,
      type: 'dropdown',
      prompt: 'Chọn từ viết đúng chính tả trong mỗi menu xổ xuống để hoàn thành câu văn:',
      subPrompt: 'Phân biệt âm đầu s / x và ch / tr:',
      sentence: 'Buổi sớm, những chú chim [DROPDOWN_0] hót líu lo trên cành [DROPDOWN_1] xanh mát.',
      dropdowns: [
        {
          index: 0,
          options: ['sẻ', 'xẻ', 'sẽ', 'xẽ'],
          correct: 'sẻ',
          optionsFromImage: true,
        },
        {
          index: 1,
          options: ['tre', 'che', 'trê', 'khe'],
          correct: 'tre',
          optionsFromImage: true,
        },
      ],
      explanation: 'Tên loài chim là "chim sẻ" (viết với âm "s" và dấu hỏi), và loài cây quen thuộc ở làng quê là "cành tre" (viết với âm "tr").',
    },
    {
      id: 'sample_q5',
      questionNumber: 5,
      pageIndex: 0,
      type: 'match',
      prompt: 'Nối hình ảnh con vật ở cột bên trái với hoạt động đặc trưng tương ứng ở cột bên phải:',
      subPrompt: 'Mẹo: Bấm chọn 1 thẻ ở cột trái rồi bấm thẻ tương ứng ở cột phải để ghép cặp.',
      pairs: [
        {
          id: 'p1',
          leftText: '',
          leftLabel: 'Con gà trống',
          leftImage: SAMPLE_SVG_ASSETS.rooster,
          rightText: 'Gáy ò ó o gọi mặt trời thức dậy',
          rightLabel: 'Gáy ò ó o gọi mặt trời thức dậy',
        },
        {
          id: 'p2',
          leftText: '',
          leftLabel: 'Con mèo mướp',
          leftImage: SAMPLE_SVG_ASSETS.cat,
          rightText: 'Kêu meo meo và rình bắt chuột giỏi',
          rightLabel: 'Kêu meo meo và rình bắt chuột giỏi',
        },
        {
          id: 'p3',
          leftText: '',
          leftLabel: 'Con cá xanh',
          leftImage: SAMPLE_SVG_ASSETS.fish,
          rightText: 'Bơi lội tung tăng dưới làn nước trong',
          rightLabel: 'Bơi lội tung tăng dưới làn nước trong',
        },
      ],
      explanation: 'Con gà trống gáy ò ó o mỗi sáng; con mèo kêu meo meo bắt chuột; còn con cá bơi lội dưới nước.',
    },
    {
      id: 'sample_q6',
      questionNumber: 6,
      pageIndex: 0,
      type: 'order',
      prompt: 'Sắp xếp các hình ảnh loại quả dưới đây theo đúng thứ tự được nêu trong khung màu vàng:',
      subPrompt: 'Thứ tự yêu cầu: khế, nho, nhãn, me',
      orderItems: [
        {
          id: 'fruit_khe',
          text: '', // Rule 3: Image-only card does NOT show label during exam!
          label: 'Quả khế',
          image: SAMPLE_SVG_ASSETS.starfruit,
        },
        {
          id: 'fruit_nho',
          text: '',
          label: 'Chùm nho',
          image: SAMPLE_SVG_ASSETS.grapes,
        },
        {
          id: 'fruit_nhan',
          text: '',
          label: 'Chùm nhãn',
          image: SAMPLE_SVG_ASSETS.longan,
        },
        {
          id: 'fruit_me',
          text: '',
          label: 'Quả me',
          image: SAMPLE_SVG_ASSETS.tamarind,
        },
      ],
      explanation: 'Theo đúng thứ tự dữ kiện phụ "khế, nho, nhãn, me": vị trí 1 là Quả khế (màu vàng 5 múi), vị trí 2 là Chùm nho (màu tím), vị trí 3 là Chùm nhãn (vỏ nâu tròn), vị trí 4 là Quả me (dài cong màu nâu).',
    },
    {
      id: 'sample_q7',
      questionNumber: 7,
      pageIndex: 0,
      type: 'group',
      prompt: 'Hãy xếp các thẻ từ ngữ sau vào đúng 2 rổ chủ đề tương ứng:',
      subPrompt: 'Rổ 1: Từ chỉ sự vật (đồ vật, cây cối) — Rổ 2: Từ chỉ hoạt động của học sinh',
      groups: [
        {
          id: 'g_suvat',
          name: 'Từ chỉ sự vật',
          items: ['cây phượng vĩ', 'hộp bút chì', 'quyển sách giáo khoa'],
        },
        {
          id: 'g_hoatdong',
          name: 'Từ chỉ hoạt động',
          items: ['luyện viết chữ', 'phát biểu bài', 'quét lớp học'],
        },
      ],
      explanation: '"cây phượng vĩ", "hộp bút chì", "quyển sách giáo khoa" là tên gọi của cây cối và đồ dùng nên thuộc nhóm Từ chỉ sự vật. Còn "luyện viết chữ", "phát biểu bài", "quét lớp học" chỉ việc làm nên thuộc nhóm Từ chỉ hoạt động.',
    },
    {
      id: 'sample_q8',
      questionNumber: 8,
      pageIndex: 0,
      type: 'drag_fill',
      prompt: 'Kéo thả hoặc bấm chọn các thẻ từ trong kho từ để điền vào chỗ trống thích hợp:',
      subPrompt: 'Đọc kỹ cả câu văn để chọn từ hợp nghĩa nhất.',
      sentence: 'Mùa thu đến, bầu trời xanh [DROP_0], tiếng trống trường vang lên báo hiệu ngày [DROP_1] năm học mới.',
      blanks: ['trong vắt', 'khai giảng'],
      bank: ['trong vắt', 'khai giảng', 'nắng gắt', 'nghỉ hè'],
      explanation: 'Bầu trời mùa thu "xanh trong vắt", và tiếng trống trường mùa thu báo hiệu ngày "khai giảng" năm học mới.',
    },
  ];

  return {
    id: 'sample_trang_nguyen_v1',
    title: 'Đề Mẫu Trạng Nguyên Tiếng Việt Lớp 1 — Vòng Thi Hương (Đủ 8 Dạng Bài)',
    grade: 'Lớp 1',
    durationMinutes: 30,
    createdAt: now,
    updatedAt: now,
    questions,
    pdfPages: [SAMPLE_SVG_ASSETS.samplePageSheet],
    isSample: true,
  };
}

/**
 * Evaluates a single question's answer and returns status ('correct' | 'incorrect' | 'unanswered').
 */
export function evaluateQuestionAnswer(
  q: Question,
  ans: UserAnswerValue
): 'correct' | 'incorrect' | 'unanswered' {
  const norm = (s?: string) => (s || '').trim().replace(/\s+/g, ' ').toLowerCase();

  if (ans === undefined || ans === null) {
    return 'unanswered';
  }

  switch (q.type) {
    case 'single': {
      const strAns = String(ans).trim();
      if (!strAns) return 'unanswered';
      const correct = Array.isArray(q.correctAnswer) ? q.correctAnswer[0] : q.correctAnswer;
      return norm(strAns) === norm(String(correct || '')) ? 'correct' : 'incorrect';
    }

    case 'multi': {
      if (!Array.isArray(ans) || ans.length === 0) return 'unanswered';
      const correctArr = Array.isArray(q.correctAnswer)
        ? q.correctAnswer.map(norm).sort()
        : [norm(String(q.correctAnswer || ''))];
      const userArr = ans.map((x) => norm(String(x))).sort();
      if (correctArr.length !== userArr.length) return 'incorrect';
      return correctArr.every((v, i) => v === userArr[i]) ? 'correct' : 'incorrect';
    }

    case 'fill':
    case 'drag_fill': {
      const expected = q.blanks || [];
      if (!Array.isArray(ans) || ans.every((x) => !String(x || '').trim())) {
        return 'unanswered';
      }
      if (ans.length < expected.length) return 'incorrect';
      const allMatch = expected.every((exp, idx) => norm(String(ans[idx] || '')) === norm(exp));
      return allMatch ? 'correct' : 'incorrect';
    }

    case 'dropdown': {
      const dropdowns = q.dropdowns || [];
      if (!Array.isArray(ans) || ans.every((x) => !String(x || '').trim())) {
        return 'unanswered';
      }
      const allMatch = dropdowns.every((d, idx) => norm(String(ans[idx] || '')) === norm(d.correct));
      return allMatch ? 'correct' : 'incorrect';
    }

    case 'match': {
      const pairs = q.pairs || [];
      if (typeof ans !== 'object' || Array.isArray(ans) || Object.keys(ans).length === 0) {
        return 'unanswered';
      }
      const mapAns = ans as Record<string, string>;
      if (Object.keys(mapAns).length < pairs.length) return 'incorrect';
      // In our canonical structure, pair.id on left matches pair.id on right
      const allMatch = pairs.every((p) => mapAns[p.id] === p.id);
      return allMatch ? 'correct' : 'incorrect';
    }

    case 'order': {
      const items = q.orderItems || [];
      if (!Array.isArray(ans) || ans.length === 0) return 'unanswered';
      if (ans.length !== items.length) return 'incorrect';
      const allMatch = items.every((item, idx) => ans[idx] === item.id);
      return allMatch ? 'correct' : 'incorrect';
    }

    case 'group': {
      const groups = q.groups || [];
      const totalItems = groups.reduce((acc, g) => acc + g.items.length, 0);
      if (typeof ans !== 'object' || Array.isArray(ans) || Object.keys(ans).length === 0) {
        return 'unanswered';
      }
      const mapAns = ans as Record<string, string>;
      if (Object.keys(mapAns).length < totalItems) return 'incorrect';
      const allMatch = groups.every((g) => g.items.every((item) => mapAns[item] === g.id));
      return allMatch ? 'correct' : 'incorrect';
    }

    default:
      return 'unanswered';
  }
}
