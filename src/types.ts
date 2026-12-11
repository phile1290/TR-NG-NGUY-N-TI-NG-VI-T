export type QuestionType =
  | 'single'
  | 'multi'
  | 'fill'
  | 'dropdown'
  | 'match'
  | 'order'
  | 'group'
  | 'drag_fill';

export type BoundingBox = [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1000

export interface QuestionOption {
  id: string; // 'A', 'B', 'C', 'D'...
  text: string; // Empty string if image-only card (Rule 3)
  label?: string; // Hidden name of image object for grading & review (Rule 3)
  image?: string; // Cropped dataURL or SVG dataURL
  imageBox?: BoundingBox | null;
}

export interface DropdownConfig {
  index: number;
  options: string[]; // Always 3-4 options (Rule 2)
  correct: string;
  optionsFromImage?: boolean;
}

export interface MatchPair {
  id: string;
  leftText: string;
  leftLabel?: string;
  leftImage?: string;
  leftBox?: BoundingBox | null;
  rightText: string;
  rightLabel?: string;
  rightImage?: string;
  rightBox?: BoundingBox | null;
}

export interface OrderItem {
  id: string;
  text: string; // Empty string if image-only card (Rule 3)
  label?: string; // Hidden label for image-only cards (Rule 3)
  image?: string;
  imageBox?: BoundingBox | null;
}

export interface GroupCategory {
  id: string;
  name: string;
  items: string[]; // Correct items belonging to this group
}

export interface Question {
  id: string;
  questionNumber: number;
  pageIndex: number;
  type: QuestionType;
  prompt: string;
  subPrompt?: string; // Rule 1: Secondary prompt / word list / poem highlighted in amber box
  sentence?: string; // With [BLANK], [DROPDOWN_0], [DROP_0]
  mainImage?: string;
  mainImageBox?: BoundingBox | null;
  options?: QuestionOption[];
  correctAnswer?: string | string[]; // For single ('A') or multi (['A', 'C'])
  blanks?: string[]; // Correct answers for fill or drag_fill blanks in order
  bank?: string[]; // Word bank for drag_fill
  dropdowns?: DropdownConfig[];
  pairs?: MatchPair[];
  orderItems?: OrderItem[]; // Stored in the canonical CORRECT order
  groups?: GroupCategory[];
  explanation: string;
  aiCompleted?: boolean;
  aiCompletionNote?: string;
  needsAttention?: boolean;
  attentionReason?: string;
}

export interface ExamSet {
  id: string;
  title: string;
  grade: string;
  durationMinutes: number;
  createdAt: number;
  updatedAt: number;
  questions: Question[];
  pdfPages: string[]; // High-res rendered page data URLs for PDF Cropper & page rescan
  isSample?: boolean;
  attemptsCount?: number;
  bestScore?: number;
  maxScore?: number;
  lastPlayedAt?: number;
}

export interface AppSettings {
  id: 'user_settings';
  geminiApiKey: string;
  updatedAt: number;
}

// User answers during play
export type UserAnswerValue =
  | string // single: option id ('A')
  | string[] // multi: array of option ids (['A', 'C']); fill / dropdown / drag_fill: array of answers by index; order: array of OrderItem.id in user's order
  | Record<string, string> // match: map of pair.id (left) -> pair.id (right selected); group: map of itemText -> groupId
  | undefined;

export type UserAnswersMap = Record<string, UserAnswerValue>;
