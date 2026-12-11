import {
  resolveApiKey,
  runVerifyTextQuestions,
  runVerifyVisualQuestion,
} from './_gemini.js';

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const apiKey = resolveApiKey(req.headers?.['x-gemini-api-key']);
    const { mode, question, croppedImageBase64, mimeType, questions } = req.body || {};

    if (mode === 'visual' && question && croppedImageBase64) {
      const result = await runVerifyVisualQuestion({
        apiKey,
        question,
        croppedImageBase64,
        mimeType,
      });
      return res.status(200).json(result);
    }

    if (Array.isArray(questions) && questions.length > 0) {
      const verifiedQuestions = await runVerifyTextQuestions({ apiKey, questions });
      return res.status(200).json({ verifiedQuestions });
    }

    return res.status(400).json({ error: 'Thiếu dữ liệu câu hỏi cần kiểm chứng.' });
  } catch (error: any) {
    console.error('Vercel /api/verify-questions error:', error);
    return res.status(500).json({
      error: error?.message || 'Lỗi khi kiểm chứng độc lập đáp án bằng AI.',
    });
  }
}
