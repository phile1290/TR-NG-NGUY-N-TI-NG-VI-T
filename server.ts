import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  resolveApiKey,
  runCompleteQuestions,
  runGenerateIllustration,
  runOcrPage,
  runTestApiKey,
  runVerifyTextQuestions,
  runVerifyVisualQuestion,
} from './api/_gemini.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));

  app.post('/api/ocr-page', async (req, res) => {
    try {
      const apiKey = resolveApiKey(req.headers['x-gemini-api-key']);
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

      return res.json({ questions });
    } catch (error: any) {
      console.error('Error in /api/ocr-page:', error);
      return res.status(500).json({
        error: error?.message || 'Lỗi khi phân tích trang PDF bằng Gemini Vision AI.',
      });
    }
  });

  app.post('/api/complete-questions', async (req, res) => {
    try {
      const apiKey = resolveApiKey(req.headers['x-gemini-api-key']);
      const { questions } = req.body || {};
      const completedQuestions = await runCompleteQuestions({ apiKey, questions });
      return res.json({ completedQuestions });
    } catch (error: any) {
      console.error('Error in /api/complete-questions:', error);
      return res.status(500).json({
        error: error?.message || 'Lỗi khi tự động hoàn thiện câu hỏi bằng AI.',
      });
    }
  });

  app.post('/api/generate-illustration', async (req, res) => {
    try {
      const apiKey = resolveApiKey(req.headers['x-gemini-api-key']);
      const { prompt, subPrompt, targetLabel } = req.body || {};
      const imageDataUrl = await runGenerateIllustration({ apiKey, prompt, subPrompt, targetLabel });
      return res.json({ imageDataUrl });
    } catch (error: any) {
      console.error('Error in /api/generate-illustration:', error);
      return res.status(500).json({
        error: error?.message || 'Không thể vẽ hình minh họa AI.',
      });
    }
  });

  app.post('/api/test-key', async (req, res) => {
    try {
      const bodyKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
      const apiKey = bodyKey || resolveApiKey(req.headers['x-gemini-api-key']);
      const result = await runTestApiKey(apiKey);
      return res.json(result);
    } catch (error: any) {
      console.error('Error in /api/test-key:', error);
      return res.status(400).json({
        ok: false,
        error: error?.message || 'Không thể kết nối với Gemini API Key này.',
      });
    }
  });

  app.post('/api/verify-questions', async (req, res) => {
    try {
      const apiKey = resolveApiKey(req.headers['x-gemini-api-key']);
      const { mode, question, croppedImageBase64, mimeType, questions } = req.body || {};

      if (mode === 'visual' && question && croppedImageBase64) {
        const result = await runVerifyVisualQuestion({
          apiKey,
          question,
          croppedImageBase64,
          mimeType,
        });
        return res.json(result);
      }

      if (Array.isArray(questions) && questions.length > 0) {
        const verifiedQuestions = await runVerifyTextQuestions({ apiKey, questions });
        return res.json({ verifiedQuestions });
      }

      return res.status(400).json({ error: 'Thiếu dữ liệu câu hỏi cần kiểm chứng.' });
    } catch (error: any) {
      console.error('Error in /api/verify-questions:', error);
      return res.status(500).json({
        error: error?.message || 'Lỗi khi kiểm chứng độc lập đáp án bằng AI.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Trạng Nguyên AI Studio server running on http://localhost:${PORT}`);
  });
}

startServer();
