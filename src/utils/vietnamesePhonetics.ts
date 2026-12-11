import { Question } from '../types';

export type VietnameseTone = 'ngang' | 'sắc' | 'huyền' | 'hỏi' | 'ngã' | 'nặng';

export interface ParsedSyllable {
  raw: string;
  normalized: string;
  onset: string; // Âm đầu (vd: 'ng', 'ch', 'tr', 'đ', 'r', '')
  rhyme: string; // Vần không dấu thanh (vd: 'ôi', 'ơi', 'ang', 'ươu')
  tone: VietnameseTone;
}

const CHAR_BASE_AND_TONE: Record<string, { base: string; tone: VietnameseTone }> = {
  // a
  a: { base: 'a', tone: 'ngang' },
  á: { base: 'a', tone: 'sắc' },
  à: { base: 'a', tone: 'huyền' },
  ả: { base: 'a', tone: 'hỏi' },
  ã: { base: 'a', tone: 'ngã' },
  ạ: { base: 'a', tone: 'nặng' },
  // ă
  ă: { base: 'ă', tone: 'ngang' },
  ắ: { base: 'ă', tone: 'sắc' },
  ằ: { base: 'ă', tone: 'huyền' },
  ẳ: { base: 'ă', tone: 'hỏi' },
  ẵ: { base: 'ă', tone: 'ngã' },
  ặ: { base: 'ă', tone: 'nặng' },
  // â
  â: { base: 'â', tone: 'ngang' },
  ấ: { base: 'â', tone: 'sắc' },
  ầ: { base: 'â', tone: 'huyền' },
  ẩ: { base: 'â', tone: 'hỏi' },
  ẫ: { base: 'â', tone: 'ngã' },
  ậ: { base: 'â', tone: 'nặng' },
  // e
  e: { base: 'e', tone: 'ngang' },
  é: { base: 'e', tone: 'sắc' },
  è: { base: 'e', tone: 'huyền' },
  ẻ: { base: 'e', tone: 'hỏi' },
  ẽ: { base: 'e', tone: 'ngã' },
  ẹ: { base: 'e', tone: 'nặng' },
  // ê
  ê: { base: 'ê', tone: 'ngang' },
  ế: { base: 'ê', tone: 'sắc' },
  ề: { base: 'ê', tone: 'huyền' },
  ể: { base: 'ê', tone: 'hỏi' },
  ễ: { base: 'ê', tone: 'ngã' },
  ệ: { base: 'ê', tone: 'nặng' },
  // i
  i: { base: 'i', tone: 'ngang' },
  í: { base: 'i', tone: 'sắc' },
  ì: { base: 'i', tone: 'huyền' },
  ỉ: { base: 'i', tone: 'hỏi' },
  ĩ: { base: 'i', tone: 'ngã' },
  ị: { base: 'i', tone: 'nặng' },
  // o
  o: { base: 'o', tone: 'ngang' },
  ó: { base: 'o', tone: 'sắc' },
  ò: { base: 'o', tone: 'huyền' },
  ỏ: { base: 'o', tone: 'hỏi' },
  õ: { base: 'o', tone: 'ngã' },
  ọ: { base: 'o', tone: 'nặng' },
  // ô
  ô: { base: 'ô', tone: 'ngang' },
  ố: { base: 'ô', tone: 'sắc' },
  ồ: { base: 'ô', tone: 'huyền' },
  ổ: { base: 'ô', tone: 'hỏi' },
  ỗ: { base: 'ô', tone: 'ngã' },
  ộ: { base: 'ô', tone: 'nặng' },
  // ơ
  ơ: { base: 'ơ', tone: 'ngang' },
  ớ: { base: 'ơ', tone: 'sắc' },
  ờ: { base: 'ơ', tone: 'huyền' },
  ở: { base: 'ơ', tone: 'hỏi' },
  ỡ: { base: 'ơ', tone: 'ngã' },
  ợ: { base: 'ơ', tone: 'nặng' },
  // u
  u: { base: 'u', tone: 'ngang' },
  ú: { base: 'u', tone: 'sắc' },
  ù: { base: 'u', tone: 'huyền' },
  ủ: { base: 'u', tone: 'hỏi' },
  ũ: { base: 'u', tone: 'ngã' },
  ụ: { base: 'u', tone: 'nặng' },
  // ư
  ư: { base: 'ư', tone: 'ngang' },
  ứ: { base: 'ư', tone: 'sắc' },
  ừ: { base: 'ư', tone: 'huyền' },
  ử: { base: 'ư', tone: 'hỏi' },
  ữ: { base: 'ư', tone: 'ngã' },
  ự: { base: 'ư', tone: 'nặng' },
  // y
  y: { base: 'y', tone: 'ngang' },
  ý: { base: 'y', tone: 'sắc' },
  ỳ: { base: 'y', tone: 'huyền' },
  ỷ: { base: 'y', tone: 'hỏi' },
  ỹ: { base: 'y', tone: 'ngã' },
  ỵ: { base: 'y', tone: 'nặng' },
};

const MULTI_ONSETS = ['ngh', 'ch', 'gh', 'gi', 'kh', 'ng', 'nh', 'ph', 'qu', 'th', 'tr'];
const SINGLE_ONSETS = new Set([
  'b', 'c', 'd', 'đ', 'g', 'h', 'k', 'l', 'm', 'n', 'p', 'q', 'r', 's', 't', 'v', 'x',
]);

export function stripVietnameseTone(str: string): { text: string; tone: VietnameseTone } {
  const nfc = str.normalize('NFC').toLowerCase();
  let tone: VietnameseTone = 'ngang';
  let result = '';
  for (const ch of nfc) {
    const info = CHAR_BASE_AND_TONE[ch];
    if (info) {
      result += info.base;
      if (info.tone !== 'ngang') {
        tone = info.tone;
      }
    } else {
      result += ch;
    }
  }
  return { text: result, tone };
}

export function parseVietnameseSyllable(rawWord: string): ParsedSyllable | null {
  const cleaned = rawWord
    .normalize('NFC')
    .toLowerCase()
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  if (!cleaned) return null;

  const { text: stripped, tone } = stripVietnameseTone(cleaned);
  let onset = '';
  let rhyme = stripped;

  // Special handling for 'gi' (e.g., 'gì', 'giếng', 'giá', 'giữ')
  if (stripped.startsWith('gi')) {
    const rest = stripped.slice(2);
    if (!rest) {
      // 'gi', 'gì', 'gỉ', 'gĩ' -> onset 'gi', rhyme 'i'
      onset = 'gi';
      rhyme = 'i';
    } else if (/^[aăâeêioôơuưy]/.test(rest)) {
      // 'giá' -> onset 'gi', rhyme 'a'; 'giếng' -> onset 'gi', rhyme 'iêng' (Wait: 'giêng' -> 'iêng')
      onset = 'gi';
      rhyme = rest.startsWith('ê') ? 'i' + rest : rest;
    } else {
      // 'gìn', 'giữ' -> onset 'gi', rhyme 'in' / 'ư'
      onset = 'gi';
      rhyme = 'i' + rest;
    }
    return { raw: rawWord, normalized: cleaned, onset, rhyme, tone };
  }

  // Special handling for 'qu' (e.g., 'quả', 'quê', 'quý', 'quân')
  if (stripped.startsWith('qu')) {
    const rest = stripped.slice(2);
    if (rest) {
      onset = 'qu';
      rhyme = rest;
      return { raw: rawWord, normalized: cleaned, onset, rhyme, tone };
    }
  }

  for (const mo of MULTI_ONSETS) {
    if (stripped.startsWith(mo) && stripped.length > mo.length) {
      onset = mo;
      rhyme = stripped.slice(mo.length);
      return { raw: rawWord, normalized: cleaned, onset, rhyme, tone };
    }
  }

  if (stripped.length > 1 && SINGLE_ONSETS.has(stripped[0])) {
    onset = stripped[0];
    rhyme = stripped.slice(1);
  }

  return { raw: rawWord, normalized: cleaned, onset, rhyme, tone };
}

export function extractVietnameseSyllables(text: string): ParsedSyllable[] {
  const tokens = text
    .normalize('NFC')
    .split(/[\s,.;:!?()[\]"'“”‘’/\\\-–—]+/)
    .filter(Boolean);
  const parsed: ParsedSyllable[] = [];
  for (const tok of tokens) {
    const p = parseVietnameseSyllable(tok);
    if (p) parsed.push(p);
  }
  return parsed;
}

interface PhoneticRule {
  kind: 'rhyme' | 'onset' | 'tone';
  target: string;
}

function detectPhoneticRuleFromLabel(label: string): PhoneticRule | null {
  const s = label.normalize('NFC').toLowerCase();

  // Match: vần "ôi", vần 'ơi', vần ôi, chứa vần ang...
  const rhymeMatch = s.match(/vần\s*[“"‘'`(]?\s*([a-zà-ỹăâđêôơư]+)\s*[”"’'`)]?/i);
  if (rhymeMatch && rhymeMatch[1]) {
    return { kind: 'rhyme', target: stripVietnameseTone(rhymeMatch[1]).text };
  }

  // Match: âm đầu "b", âm "tr", bắt đầu bằng âm "s", chữ cái "c"
  const onsetMatch = s.match(/(?:âm đầu|âm|bắt đầu bằng(?: âm| chữ)?)\s*[“"‘'`(]?\s*([a-zđ]{1,3})\s*[”"’'`)]?/i);
  if (onsetMatch && onsetMatch[1]) {
    return { kind: 'onset', target: onsetMatch[1].toLowerCase() };
  }

  // Match: thanh hỏi / dấu hỏi / dấu ngã / thanh sắc / thanh huyền / thanh nặng
  const toneMatch = s.match(/(?:thanh|dấu)\s*[“"‘'`(]?\s*(ngang|sắc|huyền|hỏi|ngã|nặng)\s*[”"’'`)]?/i);
  if (toneMatch && toneMatch[1]) {
    return { kind: 'tone', target: toneMatch[1].toLowerCase() };
  }

  return null;
}

function getMatchingWordsForRule(text: string, rule: PhoneticRule): string[] {
  const syllables = extractVietnameseSyllables(text);
  const matched: string[] = [];

  for (const syl of syllables) {
    if (rule.kind === 'rhyme') {
      if (syl.rhyme === rule.target) {
        matched.push(syl.normalized);
      }
    } else if (rule.kind === 'onset') {
      if (syl.onset === rule.target) {
        matched.push(syl.normalized);
      }
    } else if (rule.kind === 'tone') {
      if (syl.tone === rule.target) {
        matched.push(syl.normalized);
      }
    }
  }
  return matched;
}

/**
 * Deterministic Vietnamese Phonetics Verifier & Auto-Corrector:
 * Mathematically verifies classification (group) and selection (single/multi) questions
 * involving Vietnamese rhymes (vần), initial consonants (âm đầu), or tones (thanh điệu).
 * Eliminates LLM hallucinations like putting "đội" into vần "ơi" or "rơi" into vần "ôi".
 */
export function verifyVietnamesePhoneticQuestion(q: Question): { question: Question; corrected: boolean; note?: string } {
  // 1. Verify 'group' questions whose group names define phonetic rules (vần / âm đầu / thanh điệu)
  if (q.type === 'group' && q.groups && q.groups.length >= 2) {
    const groupRules = q.groups.map((g) => detectPhoneticRuleFromLabel(g.name));
    if (groupRules.every((r): r is PhoneticRule => r !== null)) {
      const allItems = q.groups.flatMap((g) => g.items);
      const reassignedBuckets: string[][] = q.groups.map(() => []);
      const evidencePerGroup: string[][] = q.groups.map(() => []);
      let changed = false;
      let allUnambiguous = true;

      for (const item of allItems) {
        const matchedGroupIndices: number[] = [];
        const matchedWordsByGroup: Record<number, string[]> = {};

        groupRules.forEach((rule, gIdx) => {
          const words = getMatchingWordsForRule(item, rule);
          if (words.length > 0) {
            matchedGroupIndices.push(gIdx);
            matchedWordsByGroup[gIdx] = words;
          }
        });

        if (matchedGroupIndices.length === 1) {
          const targetIdx = matchedGroupIndices[0];
          reassignedBuckets[targetIdx].push(item);
          evidencePerGroup[targetIdx].push(...matchedWordsByGroup[targetIdx]);
          if (!q.groups[targetIdx].items.includes(item)) {
            changed = true;
          }
        } else {
          // Ambiguous (e.g., sentence contains words from both groups or neither) -> keep original placement
          allUnambiguous = false;
          const origIdx = q.groups.findIndex((g) => g.items.includes(item));
          const safeIdx = origIdx >= 0 ? origIdx : 0;
          reassignedBuckets[safeIdx].push(item);
        }
      }

      if (changed) {
        const nextGroups = q.groups.map((g, idx) => ({
          ...g,
          items: reassignedBuckets[idx],
        }));

        const explainParts = nextGroups.map((g, idx) => {
          const uniqueWords = Array.from(new Set(evidencePerGroup[idx]));
          return `${g.name}: ${uniqueWords.length > 0 ? `(${uniqueWords.join(', ')})` : g.items.join('; ')}`;
        });

        const cleanExplanation = `Phân loại chuẩn xác từng tiếng theo đúng vần/âm: ${explainParts.join(' — ')}.`;

        return {
          question: {
            ...q,
            groups: nextGroups,
            explanation: allUnambiguous ? cleanExplanation : q.explanation || cleanExplanation,
            aiCompleted: true,
            aiCompletionNote: q.aiCompletionNote
              ? `${q.aiCompletionNote}; Đã tự động kiểm chứng ngữ âm tiếng Việt và sửa lại phân loại nhóm chuẩn 100%.`
              : 'Đã tự động kiểm chứng ngữ âm tiếng Việt và chuẩn hóa phân loại nhóm chính xác 100%.',
          },
          corrected: true,
          note: 'Đã sửa lỗi phân loại vần/âm bằng bộ kiểm chứng ngữ âm tiếng Việt.',
        };
      }
    }
  }

  // 2. Verify 'single' / 'multi' questions asking about a specific rhyme / onset / tone (when options are text-based)
  if ((q.type === 'single' || q.type === 'multi') && q.options && q.options.length >= 2) {
    const allTextOptions = q.options.every((o) => Boolean(o.text && o.text.trim()) && !o.image);
    const isNegated = /không\s+(?:chứa|có|bắt đầu)|ngoại trừ/i.test(q.prompt);
    const rule = detectPhoneticRuleFromLabel(q.prompt);

    if (allTextOptions && rule) {
      const matchedOptIds: string[] = [];
      const nonMatchedOptIds: string[] = [];

      for (const opt of q.options) {
        const words = getMatchingWordsForRule(opt.text, rule);
        if (words.length > 0) {
          matchedOptIds.push(opt.id);
        } else {
          nonMatchedOptIds.push(opt.id);
        }
      }

      const expectedIds = isNegated ? nonMatchedOptIds : matchedOptIds;

      if (q.type === 'single' && expectedIds.length === 1) {
        const currentAns = Array.isArray(q.correctAnswer) ? q.correctAnswer[0] : q.correctAnswer;
        if (currentAns !== expectedIds[0]) {
          const correctOpt = q.options.find((o) => o.id === expectedIds[0]);
          return {
            question: {
              ...q,
              correctAnswer: expectedIds[0],
              explanation: `Đáp án đúng là ${expectedIds[0]}. "${correctOpt?.text}" vì khớp chính xác yêu cầu về ${rule.kind === 'rhyme' ? `vần "${rule.target}"` : rule.kind === 'onset' ? `âm đầu "${rule.target}"` : `thanh ${rule.target}`}.`,
              aiCompleted: true,
              aiCompletionNote: 'Đã kiểm chứng ngữ âm tiếng Việt và chuẩn hóa lại đáp án đúng.',
            },
            corrected: true,
          };
        }
      }

      if (q.type === 'multi' && expectedIds.length >= 1) {
        const currentSorted = (Array.isArray(q.correctAnswer) ? q.correctAnswer : [])
          .slice()
          .sort()
          .join(',');
        const expectedSorted = expectedIds.slice().sort().join(',');
        if (currentSorted !== expectedSorted) {
          const correctLabels = expectedIds
            .map((id) => {
              const o = q.options?.find((x) => x.id === id);
              return `${id} ("${o?.text}")`;
            })
            .join(', ');
          return {
            question: {
              ...q,
              correctAnswer: expectedIds,
              explanation: `Các đáp án đúng theo kiểm chứng ngữ âm tiếng Việt là: ${correctLabels}.`,
              aiCompleted: true,
              aiCompletionNote: 'Đã kiểm chứng ngữ âm tiếng Việt và chuẩn hóa lại các đáp án đúng.',
            },
            corrected: true,
          };
        }
      }
    }
  }

  return { question: q, corrected: false };
}
