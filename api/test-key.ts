import { resolveApiKey, runTestApiKey } from './_gemini.js';

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const bodyKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    const apiKey = bodyKey || resolveApiKey(req.headers?.['x-gemini-api-key']);
    const result = await runTestApiKey(apiKey);
    return res.status(200).json(result);
  } catch (error: any) {
    console.error('Vercel /api/test-key error:', error);
    return res.status(400).json({
      ok: false,
      error: error?.message || 'Không thể kết nối với Gemini API Key này.',
    });
  }
}
