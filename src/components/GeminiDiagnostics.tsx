import React, { useState } from 'react';
import { Activity, CheckCircle2, Loader2, RefreshCw, X, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';

type ModelDiagnosticItem = {
  model: string;
  success: boolean;
  durationMs: number;
  stage: 'request_started' | 'waiting_for_provider' | 'response_received' | 'text_received' | 'completed';
  statusCode?: number;
  error?: string;
};

type DiagnosticItem = {
  pool: 'general' | 'vision';
  keyLabel: string;
  success: boolean;
  modelUsed: string | null;
  durationMs: number;
  models: ModelDiagnosticItem[];
};

type PoolResult = {
  configuredKeys: number;
  successfulKeys: number;
  results: DiagnosticItem[];
};

type DiagnosticResponse = {
  checkedAt: string;
  general: PoolResult;
  vision: PoolResult;
};

interface GeminiDiagnosticsProps {
  onClose: () => void;
}

export const GeminiDiagnostics: React.FC<GeminiDiagnosticsProps> = ({ onClose }) => {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<DiagnosticResponse | null>(null);
  const [error, setError] = useState('');

  const runTest = async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiFetch<DiagnosticResponse>('/api/diagnostics/gemini', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ الاختبار');
    } finally {
      setLoading(false);
    }
  };

  const stageLabel = (stage: ModelDiagnosticItem['stage']) => ({
    request_started: 'بدأ إرسال الطلب',
    waiting_for_provider: 'أُرسل الطلب؛ ننتظر رد Google',
    response_received: 'وصل رد HTTP من Google',
    text_received: 'وصل نص من النموذج',
    completed: 'اكتمل الاختبار',
  }[stage]);

  const renderPool = (title: string, pool: PoolResult | undefined) => (
    <section className="rounded-lg border border-[#E2E8F0] p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-bold text-sm text-[#0F2942]">{title}</h4>
        <span className="text-xs text-[#475569]">
          {pool ? `${pool.successfulKeys} / ${pool.configuredKeys} مفاتيح بها نموذج ناجح على الأقل` : 'لم يُختبر'}
        </span>
      </div>
      {!pool || pool.results.length === 0 ? (
        <p className="text-xs text-[#64748B]">لا توجد مفاتيح مضبوطة لهذا المسار.</p>
      ) : (
        <div className="space-y-2">
          {pool.results.map((item) => (
            <div key={item.keyLabel} className="rounded-md border border-[#E2E8F0] p-2 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#0F172A]">{item.keyLabel}</span>
                <span className={item.success ? "text-emerald-700" : "text-red-700"}>
                  {item.success ? `نجح ${item.models.filter((model) => model.success).length} نموذج` : 'لم ينجح أي نموذج في الاختبار'}
                </span>
              </div>
              {item.models.map((modelResult) => (
                <div key={modelResult.model} className="flex items-start gap-2 text-xs pr-2">
                  {modelResult.success ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-[#334155]">
                      {modelResult.model}
                      <span className="font-normal text-[#64748B]"> · {modelResult.durationMs} ms</span>
                    </div>
                    <p className={modelResult.success ? "text-emerald-700" : "text-[#64748B]"}>
                      المرحلة: {stageLabel(modelResult.stage)}
                    </p>
                    {!modelResult.success && (
                      <p className="text-red-700 break-words">
                        {modelResult.statusCode ? `HTTP ${modelResult.statusCode}: ` : ''}{modelResult.error || 'تعذر الاتصال'}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3 sm:p-4">
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-4 sm:p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-[#0F2942]" />
            <div>
              <h3 className="font-bold text-[#0F2942]">فحص اتصال Gemini</h3>
              <p className="text-[11px] text-[#64748B]">اختبار فعلي للمفاتيح العامة ومفاتيح الصور من الخادم</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center hover:bg-[#F1F5F9]" aria-label="إغلاق">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3 text-xs text-[#475569] leading-relaxed">
          الاختبار يرسل طلباً نصياً للمفاتيح العامة وطلباً يتضمن صورة اختبار صغيرة لمفاتيح Vision. لا يعرض المفاتيح أو يغيّر إعداداتها.
        </div>

        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}

        {report && (
          <div className="space-y-3">
            {renderPool('الذكاء الاصطناعي العام', report.general)}
            {renderPool('الصور واستخراج النص OCR', report.vision)}
            <p className="text-[10px] text-[#94A3B8]">وقت الاختبار: {new Date(report.checkedAt).toLocaleString('ar-EG')}</p>
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row gap-2">
          <button type="button" onClick={onClose} className="flex-1 min-h-[42px] rounded-lg border border-[#CBD5E1] text-sm font-semibold text-[#334155]">إغلاق</button>
          <button type="button" onClick={() => void runTest()} disabled={loading} className="flex-1 min-h-[42px] rounded-lg bg-[#0F2942] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            {loading ? 'جارٍ اختبار الاتصال...' : report ? 'إعادة الاختبار' : 'ابدأ الفحص'}
          </button>
        </div>
      </div>
    </div>
  );
};
