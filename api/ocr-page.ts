import { resolveApiKey, runOcrPage } from './_gemini.js';

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const apiKey = resolveApiKey(req.headers?.['x-gemini-api-key']);
    const { imageBase64, mimeType, pageIndex, totalPages, previousQuestionsContext } = req.body || {};

    if (!imageBase64) {
      return res.status(400).json({ error: 'Thiếu dữ liệu ảnh trang PDF (imageBase64).' });
    }

    const questions = await runOcrPage({
      apiKey,
      imageBase64,
      mimeType,
      pageIndex,
      totalPages,
      previousQuestionsContext,
    });

    return res.status(200).json({ questions });
  } catch (error: any) {
    console.error('Vercel /api/ocr-page error:', error);
    return res.status(500).json({
      error: error?.message || 'Lỗi khi phân tích trang PDF bằng Gemini Vision AI.',
    });
  }
}
