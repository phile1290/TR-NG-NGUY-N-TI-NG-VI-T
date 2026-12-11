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

/**
 * Removes any legacy built-in sample exam from IndexedDB so only user-uploaded
 * or imported exams remain in the library.
 */
export async function purgeLegacySampleExamsFromDB(): Promise<void> {
  try {
    const existing = await getAllExamsFromDB();
    const sampleIds = existing
      .filter((e) => e.id === 'sample_trang_nguyen_v1' || Boolean(e.isSample))
      .map((e) => e.id);
    for (const id of sampleIds) {
      await deleteExamFromDB(id);
    }
  } catch (e) {
    console.warn('Could not purge legacy sample exam:', e);
  }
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
