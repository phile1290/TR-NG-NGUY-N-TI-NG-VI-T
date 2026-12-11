import { resolveApiKey, runCompleteQuestions } from './_gemini.js';

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const apiKey = resolveApiKey(req.headers?.['x-gemini-api-key']);
    const { questions } = req.body || {};
    const completedQuestions = await runCompleteQuestions({ apiKey, questions });
    return res.status(200).json({ completedQuestions });
  } catch (error: any) {
    console.error('Vercel /api/complete-questions error:', error);
    return res.status(500).json({
      error: error?.message || 'Lỗi khi tự động hoàn thiện câu hỏi bằng AI.',
    });
  }
}
