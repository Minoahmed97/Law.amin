import React, { useState } from 'react';
import {
  Check,
  Edit3,
  FileSignature,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Scale,
  Trash2,
} from 'lucide-react';
import type { LegalCase, ServerTask, ServerTaskType, WorkspaceTab } from '../types';
import { VoiceMicButton } from './VoiceInputTools';

interface CasesViewProps {
  cases: LegalCase[];
  activeCaseId: string;
  onSelectAndRecallCase: (caseId: string, destination: WorkspaceTab) => void;
  onCreateNewCase: (name: string) => Promise<void>;
  onRenameCase: (caseId: string, newName: string) => Promise<void>;
  onDeleteCase: (caseId: string) => Promise<void>;
  onUpdateCaseSummary: (caseId: string, summaryReport: string) => Promise<void>;
  startTask: (params: {
    type: ServerTaskType;
    title: string;
    caseId?: string;
    payload: Record<string, unknown>;
  }) => Promise<ServerTask>;
}

export const CasesView: React.FC<CasesViewProps> = ({
  cases,
  activeCaseId,
  onSelectAndRecallCase,
  onCreateNewCase,
  onRenameCase,
  onDeleteCase,
  onUpdateCaseSummary,
  startTask,
}) => {
  const [newCaseName, setNewCaseName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [summarizingId, setSummarizingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCaseName.trim();
    if (!clean) return;
    await onCreateNewCase(clean);
    setNewCaseName('');
  };

  const handleRefreshSummary = async (c: LegalCase) => {
    setError(null);
    setSummarizingId(c.id);
    try {
      const task = await startTask({
        type: 'case_summary',
        title: `تحديث تقرير التلخيص: ${c.name}`,
        caseId: c.id,
        payload: {
          caseName: c.name,
          facts: c.facts,
          requests: c.requests,
          latestRefutation: c.refutationAnalysis,
          latestDraft: c.draftText,
          prevSummary: c.summaryReport,
        },
      });
      if (task.status === 'failed') {
        throw new Error(task.error || 'تعذر إنشاء تقرير التلخيص');
      }
      const summary = String(task.result?.summary || '').trim();
      if (summary) {
        await onUpdateCaseSummary(c.id, summary);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث التلخيص');
    } finally {
      setSummarizingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div>
          <h2 className="text-lg font-bold text-[#0F2942]">
            سجل القضايا المتداولة (محلي بالكامل)
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            حفظ تلقائي للوقائع والتفنيد والصياغات · استدعاء مباشر · تقرير تلخيص لتفادي تضخم المدخلات
          </p>
        </div>

        <form onSubmit={handleCreate} className="flex items-center gap-2">
          <input
            type="text"
            value={newCaseName}
            onChange={(e) => setNewCaseName(e.target.value)}
            placeholder="اسم قضية جديدة..."
            className="min-h-[42px] w-48 sm:w-56 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-sm focus:outline-none focus:border-[#0F2942]"
          />
          <VoiceMicButton
            onAppendText={(c) => setNewCaseName((p) => (p ? `${p} ${c}` : c))}
          />
          <button
            type="submit"
            disabled={!newCaseName.trim()}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#173A5E] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>فتح قضية</span>
          </button>
        </form>
      </div>

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      <div className="space-y-4">
        {cases.map((c) => {
          const isCurrent = c.id === activeCaseId;
          const isEditing = editingId === c.id;
          const isSumLoading = summarizingId === c.id;

          return (
            <div
              key={c.id}
              className={`bg-white rounded-xl border p-5 space-y-4 ${
                isCurrent ? 'border-[#0F2942]' : 'border-[#E2E8F0]'
              }`}
            >
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {isEditing ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        className="min-h-[40px] rounded-lg border border-[#0F2942] px-3 py-1.5 text-sm font-bold text-[#0F2942]"
                      />
                      <VoiceMicButton
                        onAppendText={(chunk) =>
                          setEditingName((p) => (p ? `${p} ${chunk}` : chunk))
                        }
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (editingName.trim()) {
                            await onRenameCase(c.id, editingName.trim());
                          }
                          setEditingId(null);
                        }}
                        className="min-h-[40px] inline-flex items-center gap-1 rounded-lg bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        <span>حفظ الاسم</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <FolderOpen className="w-5 h-5 text-[#0F2942] shrink-0" />
                      <h3 className="text-base font-bold text-[#0F172A] truncate">
                        {c.name}
                      </h3>
                      {isCurrent && (
                        <span className="text-xs font-semibold text-[#9A7B2C]">
                          · القضية النشطة حالياً
                        </span>
                      )}
                    </div>
                  )}

                  <div className="mt-1 text-xs text-[#64748B] flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono-num">
                      آخر تحديث: {new Date(c.updatedAt).toLocaleString('ar-EG')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num">
                      مستندات: {c.uploadedFiles.length}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num">
                      خطوات السجل: {c.history.length}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelectAndRecallCase(c.id, 'refutation')}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0F2942] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#173A5E] cursor-pointer"
                  >
                    <Scale className="w-3.5 h-3.5" />
                    <span>استدعاء للتفنيد</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectAndRecallCase(c.id, 'drafting')}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#0F2942] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F2942] hover:bg-[#F1F5F9] cursor-pointer"
                  >
                    <FileSignature className="w-3.5 h-3.5" />
                    <span>استدعاء للصياغة</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(c.id);
                      setEditingName(c.name);
                    }}
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
                    title="تغيير اسم القضية"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>

                  {cases.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void onDeleteCase(c.id)}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                      title="حذف القضية"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Concise Summary Report (تقرير التلخيص لتجنب تضخم المدخلات) */}
              <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3.5">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-xs font-bold text-[#0F2942]">
                    تقرير التلخيص المعتمد للمتابعة (بديلاً عن إرسال كامل الحجم المتضخم)
                  </span>
                  <button
                    type="button"
                    disabled={isSumLoading}
                    onClick={() => void handleRefreshSummary(c)}
                    className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0F2942] hover:bg-[#F1F5F9] disabled:opacity-50 cursor-pointer"
                  >
                    {isSumLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>تحديث التلخيص</span>
                  </button>
                </div>
                <p className="text-xs text-[#334155] leading-relaxed whitespace-pre-wrap">
                  {c.summaryReport ||
                    'لم يُنشأ تقرير تلخيص بعد؛ اضغط «تحديث التلخيص» أو أكمل خطوة في التفنيد/الصياغة ليُبنى تلقائياً.'}
                </p>
              </div>

              {c.history.length > 0 && (
                <div className="text-xs text-[#475569] space-y-1">
                  <div className="font-semibold text-[#334155]">أحدث الخطوات المحفوظة:</div>
                  {c.history.slice(-3).reverse().map((h) => (
                    <div key={h.id} className="flex items-center gap-2 truncate">
                      <span className="font-mono-num text-[#64748B]">
                        {new Date(h.timestamp).toLocaleTimeString('ar-EG', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#0F172A]">{h.title}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
