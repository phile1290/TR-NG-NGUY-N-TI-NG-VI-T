import { resolveApiKey, runGenerateIllustration } from './_gemini.js';

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const apiKey = resolveApiKey(req.headers?.['x-gemini-api-key']);
    const { prompt, subPrompt, targetLabel } = req.body || {};
    const imageDataUrl = await runGenerateIllustration({ apiKey, prompt, subPrompt, targetLabel });
    return res.status(200).json({ imageDataUrl });
  } catch (error: any) {
    console.error('Vercel /api/generate-illustration error:', error);
    return res.status(500).json({
      error: error?.message || 'Không thể vẽ hình minh họa AI.',
    });
  }
}
