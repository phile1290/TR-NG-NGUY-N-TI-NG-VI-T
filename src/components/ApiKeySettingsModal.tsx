import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Save,
  Settings,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { buildApiHeaders } from '../utils/dbAndSampleExam';

interface ApiKeySettingsModalProps {
  isOpen: boolean;
  currentApiKey: string;
  onClose: () => void;
  onSaveKey: (newKey: string) => Promise<void>;
  showToast: (msg: string, type?: 'success' | 'warning' | 'error') => void;
}

export const ApiKeySettingsModal: React.FC<ApiKeySettingsModalProps> = ({
  isOpen,
  currentApiKey,
  onClose,
  onSaveKey,
  showToast,
}) => {
  const [inputKey, setInputKey] = useState(currentApiKey);
  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    status: 'idle' | 'ok' | 'error';
    message: string;
  }>({ status: 'idle', message: '' });

  useEffect(() => {
    if (isOpen) {
      setInputKey(currentApiKey);
      setTestResult({ status: 'idle', message: '' });
    }
  }, [isOpen, currentApiKey]);

  if (!isOpen) return null;

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSaveKey(inputKey.trim());
      showToast(
        inputKey.trim()
          ? 'Đã lưu Gemini API Key an toàn cho những lần sử dụng tiếp theo!'
          : 'Đã xóa Gemini API Key cá nhân khỏi trình duyệt.',
        'success'
      );
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Không thể lưu cài đặt API Key.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult({ status: 'idle', message: '' });
    try {
      const keyToTest = inputKey.trim();
      const res = await fetch('/api/test-key', {
        method: 'POST',
        headers: buildApiHeaders(keyToTest),
        body: JSON.stringify({ apiKey: keyToTest }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Kết nối thất bại. Vui lòng kiểm tra lại API Key.');
      }
      setTestResult({
        status: 'ok',
        message: 'Kết nối Gemini Vision AI thành công! Sẵn sàng quét đề PDF chuẩn xác 100%.',
      });
      // Automatically save verified key for convenience
      if (keyToTest) {
        await onSaveKey(keyToTest);
      }
    } catch (err: any) {
      setTestResult({
        status: 'error',
        message: err?.message || 'Không thể kết nối tới Gemini API.',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleClearKey = async () => {
    setInputKey('');
    setTestResult({ status: 'idle', message: '' });
    await onSaveKey('');
    showToast('Đã xóa API Key đã lưu.', 'warning');
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border-2 border-emerald-200 animate-pop"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-800 to-teal-800 px-6 py-4 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Settings className="w-5 h-5 text-amber-300" />
            <div>
              <h3 className="font-display font-extrabold text-xl">
                Cài Đặt Gemini API Key
              </h3>
              <p className="text-xs text-emerald-100">
                Tự động lưu cục bộ trong trình duyệt cho những lần sử dụng tiếp theo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-emerald-700/80 hover:bg-emerald-600 text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          <div className="space-y-2">
            <label
              htmlFor="gemini-api-key-input"
              className="block text-xs font-extrabold text-slate-700 uppercase tracking-wide"
            >
              Khóa API Google Gemini của bạn
            </label>
            <div className="relative">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-emerald-700">
                <KeyRound className="w-4 h-4" />
              </div>
              <input
                id="gemini-api-key-input"
                type={showKey ? 'text' : 'password'}
                value={inputKey}
                onChange={(e) => setInputKey(e.target.value)}
                placeholder="Dán mã khóa bắt đầu bằng AIzaSy..."
                autoComplete="off"
                className="w-full pl-10 pr-11 py-3 rounded-2xl border-2 border-slate-300 focus:border-emerald-600 focus:outline-none font-mono text-sm text-slate-900 bg-slate-50 focus:bg-white transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
                title={showKey ? 'Ẩn API Key' : 'Hiện API Key'}
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-600 pt-0.5">
              <span>
                Trạng thái hiện tại:{' '}
                <strong className={currentApiKey ? 'text-emerald-700' : 'text-amber-700'}>
                  {currentApiKey ? 'Đã lưu khóa cá nhân' : 'Chưa nhập khóa cá nhân'}
                </strong>
              </span>
              {currentApiKey && (
                <button
                  type="button"
                  onClick={handleClearKey}
                  className="text-rose-600 hover:text-rose-800 font-bold flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa khóa</span>
                </button>
              )}
            </div>
          </div>

          {/* Test Connection Result Banner */}
          {testResult.status !== 'idle' && (
            <div
              className={`rounded-2xl p-3.5 text-xs font-bold flex items-start gap-2.5 border ${
                testResult.status === 'ok'
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                  : 'bg-rose-50 text-rose-900 border-rose-300'
              }`}
            >
              {testResult.status === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          {/* Privacy & Auto Model Info */}
          <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-1.5 text-xs text-slate-700 leading-relaxed">
            <div className="flex items-center gap-1.5 font-extrabold text-amber-950">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <span>Bảo mật cục bộ & Tự động tối ưu mô hình</span>
            </div>
            <p>
              • Khóa API được lưu trữ vĩnh viễn trong <strong>IndexedDB</strong> trên trình duyệt của riêng bạn và tự động nạp lại mỗi khi mở ứng dụng.
            </p>
            <p>
              • Hệ thống sử dụng duy nhất 01 mô hình <strong>gemini-3-flash-preview</strong> kết hợp nén ảnh <strong>HD</strong> cho mọi tác vụ (OCR Tiếng Việt, cắt ảnh gốc, hoàn thiện & kiểm chứng đáp án) để tiết kiệm tối đa quota API Key.
            </p>
            <p>
              • Bạn có thể tạo Gemini API Key miễn phí tại{' '}
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-emerald-700 font-extrabold underline hover:text-emerald-900"
              >
                aistudio.google.com/apikey
              </a>
              .
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={isTesting}
              className="btn-3d-white px-4 py-2.5 rounded-2xl font-display font-bold text-xs sm:text-sm text-emerald-900 flex items-center gap-1.5 whitespace-nowrap"
            >
              {isTesting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              )}
              <span>{isTesting ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-2xl font-display font-bold text-sm text-slate-600 hover:bg-slate-100"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={isSaving}
                className="btn-3d-emerald px-5 py-2.5 rounded-2xl font-display font-extrabold text-sm text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                <span>{isSaving ? 'Đang lưu...' : 'Lưu Cài Đặt'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
