import React, { useRef, useState } from 'react';
import { BookOpen, Eye, Loader2, Plus, Sparkles, Trash2, Upload } from 'lucide-react';
import { extractWordTextLocally } from '../lib/docExtract';
import type { ServerTask, ServerTaskType, VaultProfile, VaultSample } from '../types';
import { VoiceMicButton } from './VoiceInputTools';

interface VaultViewProps {
  samples: VaultSample[];
  styleProfile: VaultProfile | null;
  onAddSample: (sample: VaultSample) => Promise<void>;
  onDeleteSample: (id: string) => Promise<void>;
  onSaveStyleProfile: (profile: VaultProfile) => Promise<void>;
  startTask: (params: {
    type: ServerTaskType;
    title: string;
    payload: Record<string, unknown>;
  }) => Promise<ServerTask>;
}

export const VaultView: React.FC<VaultViewProps> = ({
  samples,
  styleProfile,
  onAddSample,
  onDeleteSample,
  onSaveStyleProfile,
  startTask,
}) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('مذكرة دفاع');
  const [templateHeader, setTemplateHeader] = useState('');
  const [content, setContent] = useState('');
  const [isTemplate, setIsTemplate] = useState(true);
  const [viewingSample, setViewingSample] = useState<VaultSample | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wordInputRef = useRef<HTMLInputElement | null>(null);

  const handleUploadWord = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const text = file.name.toLowerCase().endsWith('.docx')
          ? await extractWordTextLocally(file)
          : (await file.text()).trim();
        if (!text) continue;
        const sample: VaultSample = {
          id: `vs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          title: file.name.replace(/\.(docx|txt)$/i, ''),
          category: 'نموذج مرفوع',
          content: text,
          isTemplate: true,
          templateHeader: '',
          createdAt: new Date().toISOString(),
        };
        await onAddSample(sample);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر قراءة ملف Word');
    } finally {
      if (wordInputRef.current) wordInputRef.current.value = '';
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      setError('يرجى إدخال عنوان النموذج ومحتواه.');
      return;
    }
    setError(null);
    const sample: VaultSample = {
      id: `vs_${Date.now()}`,
      title: title.trim(),
      category: category.trim() || 'صيغة قانونية',
      content: content.trim(),
      isTemplate,
      templateHeader: templateHeader.trim(),
      createdAt: new Date().toISOString(),
    };
    await onAddSample(sample);
    setTitle('');
    setTemplateHeader('');
    setContent('');
  };

  const handleAnalyzeStyle = async () => {
    if (samples.length === 0) {
      setError('أضف نموذجاً واحداً على الأقل أولاً لتحليل أسلوبك.');
      return;
    }
    setError(null);
    setAnalyzing(true);
    try {
      const task = await startTask({
        type: 'style_analysis',
        title: 'تحليل بصمة أسلوب المحامي من الخزينة',
        payload: {
          samples: samples.slice(0, 6).map((s) => ({
            title: s.title,
            content: s.content,
          })),
        },
      });
      if (task.status === 'failed') {
        throw new Error(task.error || 'تعذر تحليل الأسلوب');
      }
      const styleSummary = String(task.result?.styleProfile || '').trim();
      if (styleSummary) {
        await onSaveStyleProfile({
          id: 'default_profile',
          styleSummary,
          updatedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحليل الأسلوب');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div>
          <h2 className="text-lg font-bold text-[#0F2942]">خزينة النماذج السابقة</h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            إدارة الصيغ والقوالب الشخصية · استخلاص الأسلوب مع استثناء ترويسة المكتب
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={wordInputRef}
            type="file"
            multiple
            accept=".docx,.txt,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(e) => void handleUploadWord(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => wordInputRef.current?.click()}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F2942] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>رفع ملفات Word</span>
          </button>

          <button
            type="button"
            disabled={analyzing || samples.length === 0}
            onClick={() => void handleAnalyzeStyle()}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#173A5E] disabled:opacity-50 cursor-pointer"
          >
            {analyzing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>{analyzing ? 'جاري تحليل الأسلوب...' : 'تحليل الأسلوب لمحاكاته'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {styleProfile && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0]">
            <h3 className="text-sm font-bold text-[#0F2942]">
              بصمة الأسلوب المعتمدة في الصياغة (دون الترويسة)
            </h3>
            <span className="text-xs text-[#64748B] font-mono-num">
              {new Date(styleProfile.updatedAt).toLocaleDateString('ar-EG')}
            </span>
          </div>
          <p className="mt-3 text-sm text-[#334155] leading-relaxed whitespace-pre-wrap">
            {styleProfile.styleSummary}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Add New Sample / Template Form */}
        <form
          onSubmit={handleSaveManual}
          className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5 space-y-3.5"
        >
          <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
            <Plus className="w-4 h-4 text-[#0F2942]" />
            <span>إضافة صيغة أو قالب جديد</span>
          </h3>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-[#334155]">
                اسم النموذج / القالب
              </label>
              <VoiceMicButton
                onAppendText={(c) => setTitle((p) => (p ? `${p} ${c}` : c))}
              />
            </div>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: مذكرة دفاع مدني - قالب المكتب"
              className="w-full min-h-[42px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm focus:outline-none focus:border-[#0F2942]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#334155] mb-1">
              التصنيف
            </label>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="صحيفة دعوى / مذكرة دفاع / إنذار..."
              className="w-full min-h-[42px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm focus:outline-none focus:border-[#0F2942]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#334155] mb-1">
              ترويسة المكتب بالقالب (اختياري — تُستبعد من محاكاة الأسلوب ولا تتكرر بالمحرر)
            </label>
            <textarea
              rows={2}
              value={templateHeader}
              onChange={(e) => setTemplateHeader(e.target.value)}
              placeholder="مكتب الأستاذ / ... المحامي بالنقض والإدارية العليا..."
              className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs focus:outline-none focus:border-[#0F2942]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-[#334155]">
                نص الصيغة القانونية
              </label>
              <VoiceMicButton
                onAppendText={(c) => setContent((p) => (p ? `${p}\n${c}` : c))}
              />
            </div>
            <textarea
              rows={6}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="الصق أو اكتب نص الصيغة القانونية السابقة هنا..."
              className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm leading-relaxed focus:outline-none focus:border-[#0F2942]"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isTemplate}
              onChange={(e) => setIsTemplate(e.target.checked)}
              className="w-4 h-4 accent-[#0F2942]"
            />
            <span>حفظه أيضاً كـ «قالب قابل للاختيار» داخل محرر المستندات</span>
          </label>

          <button
            type="submit"
            className="w-full min-h-[44px] rounded-lg bg-[#0F2942] text-white text-sm font-semibold hover:bg-[#173A5E] transition-colors cursor-pointer"
          >
            حفظ في الخزينة
          </button>
        </form>

        {/* Saved Vault Samples & Templates List */}
        <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5">
          <h3 className="text-sm font-bold text-[#0F172A] mb-3 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#0F2942]" />
            <span>النماذج والقوالب المحفوظة ({samples.length})</span>
          </h3>

          {samples.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#64748B]">
              لا توجد نماذج محفوظة بعد. ارفع ملفات Word السابقة أو أضف صيغة يدوياً.
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {samples.map((s) => (
                <div
                  key={s.id}
                  className="py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] truncate">
                      {s.title}
                    </div>
                    <div className="text-xs text-[#64748B] mt-0.5">
                      {s.category}
                      {s.isTemplate ? ' · متاح كقالب بالمحرر' : ''}
                      {' · '}
                      <span className="font-mono-num">
                        {new Date(s.createdAt).toLocaleDateString('ar-EG')}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewingSample(s)}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E8F0] text-[#0F2942] hover:bg-[#F1F5F9] cursor-pointer"
                      title="عرض"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteSample(s.id)}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E8F0] text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                      title="حذف"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Preview Modal */}
      {viewingSample && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl bg-white rounded-xl border border-[#E2E8F0] p-5 sm:p-6 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0]">
              <div>
                <h3 className="text-base font-bold text-[#0F2942]">
                  {viewingSample.title}
                </h3>
                <p className="text-xs text-[#64748B]">{viewingSample.category}</p>
              </div>
              <button
                type="button"
                onClick={() => setViewingSample(null)}
                className="min-h-[40px] px-3 rounded-lg bg-[#F1F5F9] text-xs font-semibold text-[#0F172A] cursor-pointer"
              >
                إغلاق
              </button>
            </div>
            <div className="mt-4 overflow-y-auto flex-1 space-y-3">
              {viewingSample.templateHeader && (
                <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3 text-xs text-[#475569] whitespace-pre-wrap">
                  <strong className="block text-[#0F2942] mb-1">ترويسة القالب:</strong>
                  {viewingSample.templateHeader}
                </div>
              )}
              <div className="font-legal text-[16px] text-[#0F172A] leading-loose whitespace-pre-wrap">
                {viewingSample.content}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
