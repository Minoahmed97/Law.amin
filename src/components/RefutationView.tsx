import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  Loader2,
  Scale,
  Upload,
} from 'lucide-react';
import { groupLocalExtractedTexts, groupOcrStepResults, prepareUploadedFiles } from '../lib/docExtract';
import { saveLocalDocumentFiles } from '../lib/idb';
import type {
  LegalCase,
  ServerTask,
  ServerTaskType,
  UploadedDocMeta,
} from '../types';
import { ResultChat } from './ResultChat';
import { LegalOutputAudit } from './LegalOutputAudit';
import { VoiceMicButton } from './VoiceInputTools';

interface RefutationViewProps {
  activeCase: LegalCase;
  tasks: ServerTask[];
  onUpdateCase: (updater: (prev: LegalCase) => LegalCase) => void;
  onSendToDrafting: (params: {
    workType: string;
    draftingPrompt: string;
    analysis: string;
    facts: string;
    requests: string;
  }) => void;
  startTask: (params: {
    type: ServerTaskType;
    title: string;
    caseId?: string;
    payload: Record<string, unknown>;
    steps?: Array<{
      id: string; label: string; fileId?: string; localFileId?: string; mimeType?: string;
      documentId?: string; documentName?: string; documentKind?: 'image' | 'pdf';
      pageNumber?: number; initialText?: string;
    }>;
  }) => Promise<ServerTask>;
}

export const RefutationView: React.FC<RefutationViewProps> = ({
  activeCase,
  tasks,
  onUpdateCase,
  onSendToDrafting,
  startTask,
}) => {
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [activeOcrTaskId, setActiveOcrTaskId] = useState<string | null>(null);
  const [activeRefTaskId, setActiveRefTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const appliedTaskIdsRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Recover any running/completed refutation or OCR task for this case after Refresh
  const liveOcrTask = tasks.find(
    (t) =>
      t.type === 'ocr_batch' &&
      t.caseId === activeCase.id &&
      (t.id === activeOcrTaskId ||
        t.status === 'queued' ||
        t.status === 'running' ||
        t.status === 'continuing')
  );

  const liveRefTask = tasks.find(
    (t) =>
      t.type === 'refutation' &&
      t.caseId === activeCase.id &&
      (t.id === activeRefTaskId ||
        t.status === 'queued' ||
        t.status === 'running' ||
        t.status === 'continuing')
  );

  const liveQualificationTask = tasks.find(
    (t) =>
      t.type === 'legal_qualification' &&
      t.caseId === activeCase.id &&
      (t.status === 'queued' || t.status === 'running' || t.status === 'continuing')
  );

  // Apply every saved OCR result, including successful files from a partially failed batch.
  // Rebuild from per-file steps when the aggregate result is missing.
  useEffect(() => {
    const candidates = tasks
      .filter(
        (t) =>
          t.type === 'ocr_batch' &&
          t.caseId === activeCase.id &&
          t.payload?.target === 'refutation' &&
          (t.status === 'completed' || t.status === 'failed') &&
          !appliedTaskIdsRef.current.has(t.id)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    for (const ocrTask of candidates) {
      const resultDocuments = Array.isArray(ocrTask.result?.documents)
        ? ocrTask.result.documents as Array<{ id: string; name: string; kind: 'image' | 'pdf'; text: string; localFileId?: string }>
        : groupOcrStepResults(ocrTask.steps);
      const newDocs: UploadedDocMeta[] = resultDocuments
        .filter((document) => document.text?.trim())
        .map((document) => ({
          id: document.id,
          name: document.name,
          kind: document.kind === 'pdf' ? 'pdf_page' : 'image',
          extractedText: document.text,
          localFileId: document.localFileId,
          createdAt: ocrTask.updatedAt || new Date().toISOString(),
        }));

      // Leave empty tasks eligible for recovery after a refresh.
      if (!newDocs.length) continue;

      appliedTaskIdsRef.current.add(ocrTask.id);
      onUpdateCase((prev) => {
        const existingIds = new Set(prev.uploadedFiles.map((file) => file.id));
        const unseenDocs = newDocs.filter((file) => !existingIds.has(file.id));
        if (unseenDocs.length === 0) return prev;
        const unseenText = unseenDocs
          .map((file) => `--- ${file.name} ---\n${file.extractedText}`)
          .join('\n\n');
        return {
          ...prev,
          facts: prev.facts ? `${prev.facts}\n\n${unseenText}` : unseenText,
          uploadedFiles: [...prev.uploadedFiles, ...unseenDocs],
          history: [
            ...prev.history,
            {
              id: `h_${ocrTask.id}`,
              timestamp: new Date().toISOString(),
              kind: 'ocr',
              title: 'استخراج نصوص مستندات التفنيد',
              summarySnippet: `تم حفظ نصوص ${unseenDocs.length} ملف/صفحة من مسار الصور.`,
            },
          ],
        };
      });
    }
  }, [tasks, activeCase.id, onUpdateCase]);

  // Sync completed Refutation task result into case (survives page Refresh!)
  useEffect(() => {
    const completedRef = tasks.find(
      (t) =>
        t.type === 'refutation' &&
        t.caseId === activeCase.id &&
        t.status === 'completed' &&
        !appliedTaskIdsRef.current.has(t.id)
    );
    if (!completedRef) return;

    appliedTaskIdsRef.current.add(completedRef.id);
    const res = completedRef.result || {};
    const analysis = String(res.analysis || '');
    const workType = String(res.workType || 'مذكرة دفاع');
    const draftingPrompt = String(res.draftingPrompt || '');
    const factAudit = res.factAudit as LegalCase['refutationFactAudit'];
    const qualityIssues = Array.isArray(res.qualityIssues) ? res.qualityIssues.map(String) : [];

    onUpdateCase((prev) => ({
      ...prev,
      refutationAnalysis: analysis,
      refutationWorkType: workType,
      refutationDraftingPrompt: draftingPrompt,
      refutationFactAudit: factAudit,
      refutationQualityIssues: qualityIssues,
      history: [
        ...prev.history,
        {
          id: `h_${Date.now()}`,
          timestamp: new Date().toISOString(),
          kind: 'refutation',
          title: `تفنيد قانوني (${workType})`,
          summarySnippet: analysis.slice(0, 220),
        },
      ],
    }));
  }, [tasks, activeCase.id, onUpdateCase]);

  const handleStudyPosition = async () => {
    if (!activeCase.facts.trim()) {
      setError('يرجى إدخال تفاصيل النزاع أو رفع المستندات أولاً قبل دراسة الموقف.');
      return;
    }
    setError(null);
    try {
      const task = await startTask({
        type: 'legal_qualification',
        title: `دراسة الموقف قبل التقاضي: ${activeCase.name}`,
        caseId: activeCase.id,
        payload: {
          facts: activeCase.facts,
          requests: activeCase.requests,
          clientGoals: activeCase.requests,
          caseSummary: activeCase.summaryReport || '',
        },
      });
      if (task.status === 'failed') setError(task.error || 'تعذر إتمام دراسة الموقف.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر بدء دراسة الموقف.');
    }
  };

  useEffect(() => {
    const completed = tasks
      .filter((t) =>
        t.type === 'legal_qualification' &&
        t.caseId === activeCase.id &&
        t.status === 'completed' &&
        !appliedTaskIdsRef.current.has(t.id)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .pop();
    if (!completed) return;
    appliedTaskIdsRef.current.add(completed.id);
    const recommendation = String(completed.result?.recommendation || '');
    const report = String(completed.result?.report || completed.partialText || '');
    onUpdateCase((prev) => ({
      ...prev,
      qualificationRecommendation: recommendation,
      qualificationReport: report,
      history: [
        ...prev.history,
        {
          id: `h_${completed.id}`,
          timestamp: completed.updatedAt || new Date().toISOString(),
          kind: 'qualification',
          title: 'دراسة الموقف القانوني قبل التقاضي',
          summarySnippet: (recommendation || report).slice(0, 220),
        },
      ],
    }));
  }, [tasks, activeCase.id, onUpdateCase]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setError(null);
    setUploadingFiles(true);
    setUploadStatus(`تم اختيار ${files.length} ملف. جاري حفظ الملفات محلياً...`);

    try {
      // Persist every original file on this device before extraction or network transfer.
      const savedLocalFiles = await saveLocalDocumentFiles(activeCase.id, files);
      setUploadStatus(`تم حفظ ${savedLocalFiles.length} ملف محلياً. جاري تجهيز النصوص والصور...`);
      const prepared = await prepareUploadedFiles(files, savedLocalFiles.map((item) => item.id), { includeVisionData: false });
      const visionDocumentIds = new Set(prepared.visionImages.map((image) => image.documentId));
      const localDocuments = groupLocalExtractedTexts(prepared.localExtractedTexts, visionDocumentIds);

      if (localDocuments.length > 0) {
        const localMetas: UploadedDocMeta[] = localDocuments.map((document) => ({
          id: document.id,
          name: document.name,
          kind: document.kind,
          extractedText: document.text,
          localFileId: document.localFileId,
          createdAt: new Date().toISOString(),
        }));
        onUpdateCase((prev) => {
          const existingIds = new Set(prev.uploadedFiles.map((file) => file.id));
          const unseen = localMetas.filter((file) => !existingIds.has(file.id));
          if (!unseen.length) return prev;
          const block = unseen.map((file) => `--- ${file.name} ---\\n${file.extractedText}`).join('\\n\\n');
          return {
            ...prev,
            facts: prev.facts ? `${prev.facts}\\n\\n${block}` : block,
            uploadedFiles: [...prev.uploadedFiles, ...unseen],
          };
        });
      }

      if (prepared.visionImages.length > 0) {
        const steps: Array<{
          id: string;
          label: string;
          fileId?: string;
          localFileId?: string;
          mimeType?: string;
          documentId?: string;
          documentName?: string;
          documentKind?: 'image' | 'pdf';
          pageNumber?: number;
          initialText?: string;
        }> = prepared.localExtractedTexts
          .filter((item) => visionDocumentIds.has(item.documentId))
          .map((item) => ({
            id: `${item.documentId}_page_${item.pageNumber || 1}`,
            label: item.name,
            documentId: item.documentId,
            documentName: item.documentName,
            localFileId: item.localFileId,
            documentKind: 'pdf' as const,
            pageNumber: item.pageNumber,
            initialText: item.text,
          }));

        for (let i = 0; i < prepared.visionImages.length; i++) {
          const img = prepared.visionImages[i];
          const stepId = `ocr_${Date.now()}_${i}`;
          steps.push({
            id: stepId,
            label: img.name,
            localFileId: img.localFileId,
            mimeType: img.mimeType,
            documentId: img.documentId,
            documentName: img.documentName,
            documentKind: img.documentKind,
            pageNumber: img.pageNumber,
          });
          setUploadStatus(
            `تم حفظ الأصل محلياً وتجهيز صفحة ${i + 1} من ${prepared.visionImages.length} لإرسالها إلى سير المعالجة...`
          );
          img.base64Data = '';
        }

        setUploadStatus(
          `تم حفظ ${steps.length} صورة/صفحة، وجاري استخراج النصوص بالتتابع عبر مسار الصور...`
        );

        setUploadStatus(`تم حفظ ${savedLocalFiles.length} ملف محلياً. جاري استخراج ${steps.length} صورة/صفحة بالتتابع...`);
        const completedTask = await startTask({
          type: 'ocr_batch',
          title: `استخراج نصوص (${steps.length} صورة/صفحة) — ${activeCase.name}`,
          caseId: activeCase.id,
          payload: { target: 'refutation' },
          steps,
        });
        setActiveOcrTaskId(completedTask.id);
        if (completedTask.status === 'failed') {
          setError(completedTask.error || 'تعذر استخراج النصوص');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر قراءة الملفات المرفوعة');
    } finally {
      setUploadingFiles(false);
      setUploadStatus(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAnalyze = async () => {
    if (!activeCase.facts.trim()) {
      setError('يرجى رفع الأوراق أو إدخال الوقائع أولاً قبل بدء التفنيد.');
      return;
    }
    setError(null);
    try {
      const task = await startTask({
        type: 'refutation',
        title: `تفنيد القضية: ${activeCase.name}`,
        caseId: activeCase.id,
        payload: {
          facts: activeCase.facts,
          requests: activeCase.requests,
          caseSummary: activeCase.summaryReport || '',
        },
      });
      setActiveRefTaskId(task.id);
      if (task.status === 'failed') {
        setError(task.error || 'تعذر إتمام التفنيد');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر بدء التفنيد');
    }
  };

  const isOcrBusy =
    uploadingFiles ||
    (liveOcrTask &&
      (liveOcrTask.status === 'queued' ||
        liveOcrTask.status === 'running' ||
        liveOcrTask.status === 'continuing'));

  const isRefBusy =
    liveRefTask &&
    (liveRefTask.status === 'queued' ||
      liveRefTask.status === 'running' ||
      liveRefTask.status === 'continuing');

  const isQualificationBusy =
    liveQualificationTask &&
    (liveQualificationTask.status === 'queued' ||
      liveQualificationTask.status === 'running' ||
      liveQualificationTask.status === 'continuing');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div>
          <h2 className="text-lg font-bold text-[#0F2942]">
            التفنيد القانوني للقضية
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            الأساس التحليلي · القضية النشطة: {activeCase.name}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={Boolean(isOcrBusy)}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#0F2942] hover:bg-[#F1F5F9] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isOcrBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>رفع مستندات (صور · PDF · Word)</span>
          </button>
        </div>
      </div>

      {(uploadStatus || liveOcrTask) && (
        <div className="rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-3.5 text-xs text-[#0F2942] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {isOcrBusy ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
            )}
            <span>
              {uploadStatus ||
                (liveOcrTask
                  ? `معالجة مسار الصور (OCR): ${Math.round((liveOcrTask.steps.filter((s) => s.status === 'completed').length / Math.max(1, liveOcrTask.steps.length)) * 100)}% — خطوة ${
                       liveOcrTask.steps.filter((s) => s.status === 'completed').length
                     } من ${liveOcrTask.steps.length} — مستمرة في الخلفية`
                  : '')}
            </span>
          </div>
          <span className="font-mono-num text-[#64748B]">
            {liveOcrTask ? `محاولات استكمال: ${liveOcrTask.continuationCount}` : ''}
          </span>
        </div>
      )}

      {activeCase.uploadedFiles.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#64748B]">
          <span className="font-semibold text-[#334155]">الملفات المستخرجة:</span>
          {activeCase.uploadedFiles.map((f, idx) => (
            <span key={f.id} className="inline-flex items-center gap-1">
              <FileText className="w-3.5 h-3.5 text-[#0F2942]" />
              <span>{f.name}</span>
              {idx < activeCase.uploadedFiles.length - 1 && (
                <span aria-hidden="true">·</span>
              )}
            </span>
          ))}
        </div>
      )}

      {/* Main Facts & Requests Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <label
              htmlFor="refutation-facts"
              className="text-sm font-bold text-[#0F172A]"
            >
              الوقائع
            </label>
            <VoiceMicButton
              onAppendText={(chunk) =>
                onUpdateCase((prev) => ({
                  ...prev,
                  facts: prev.facts ? `${prev.facts} ${chunk}` : chunk,
                }))
              }
            />
          </div>
          <textarea
            id="refutation-facts"
            rows={11}
            value={activeCase.facts}
            onChange={(e) => {
              const val = e.target.value;
              onUpdateCase((prev) => ({ ...prev, facts: val }));
            }}
            placeholder="تُجمع هنا النصوص المستخرجة من الصور وملفات PDF وWord، أو يمكنك كتابة وإملاء الوقائع مباشرة..."
            className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-3 text-sm text-[#0F172A] leading-relaxed focus:outline-none focus:border-[#0F2942]"
          />
        </div>

        <div className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <label
                htmlFor="refutation-requests"
                className="text-sm font-bold text-[#0F172A]"
              >
                الطلبات
              </label>
              <VoiceMicButton
                onAppendText={(chunk) =>
                  onUpdateCase((prev) => ({
                    ...prev,
                    requests: prev.requests ? `${prev.requests} ${chunk}` : chunk,
                  }))
                }
              />
            </div>
            <textarea
              id="refutation-requests"
              rows={8}
              value={activeCase.requests}
              onChange={(e) => {
                const val = e.target.value;
                onUpdateCase((prev) => ({ ...prev, requests: val }));
              }}
              placeholder="اكتب ما تريده من الطلبات، أو اتركها فارغة ليحدد النظام ما يلزم قانوناً..."
              className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-3 text-sm text-[#0F172A] leading-relaxed focus:outline-none focus:border-[#0F2942]"
            />
          </div>

          <button
            type="button"
            disabled={Boolean(isRefBusy || isOcrBusy)}
            onClick={() => void handleAnalyze()}
            className="w-full min-h-[48px] rounded-lg bg-[#0F2942] text-white text-sm font-semibold hover:bg-[#173A5E] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {isRefBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Scale className="w-4 h-4" />
            )}
            <span>{isRefBusy ? 'جاري التفنيد والاستكمال...' : 'بدء التفنيد القانوني'}</span>
          </button>
          <button
            type="button"
            disabled={Boolean(isQualificationBusy || isOcrBusy || !activeCase.facts.trim())}
            onClick={() => void handleStudyPosition()}
            className="w-full min-h-[44px] rounded-lg border border-[#9A7B2C] bg-white text-[#7A6123] text-sm font-semibold hover:bg-[#FBF8EF] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {isQualificationBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            <span>{isQualificationBusy ? 'جاري دراسة الموقف قبل التقاضي...' : 'دراسة الموقف قبل التقاضي'}</span>
          </button>
        </div>
      </div>

      {isQualificationBusy && liveQualificationTask?.partialText && (
        <div className="bg-white border border-[#CBD5E1] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#64748B] mb-2">جاري إعداد دراسة الموقف في الخلفية وحفظ التقدم تلقائياً...</div>
          <div className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed max-h-[220px] overflow-y-auto">{liveQualificationTask.partialText}</div>
        </div>
      )}

      {activeCase.qualificationReport && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-6 space-y-4">
          <div>
            <div className="text-xs text-[#64748B]">دراسة مستقلة قبل التقاضي</div>
            <h3 className="text-base font-bold text-[#0F2942] mt-1">الموقف القانوني والبدائل المتاحة</h3>
          </div>
          {activeCase.qualificationRecommendation && (
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm leading-7 whitespace-pre-wrap">
              {activeCase.qualificationRecommendation}
            </div>
          )}
          <div className="font-legal text-[16px] text-[#0F172A] leading-loose whitespace-pre-wrap">
            {activeCase.qualificationReport}
          </div>
        </div>
      )}

      {isRefBusy && liveRefTask?.partialText && (
        <div className="bg-white border border-[#CBD5E1] rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs text-[#64748B] mb-2">
            <span>جاري التحليل في الخلفية وحفظ التقدم تلقائياً...</span>
            <span className="font-mono-num">
              دفعة رقم {liveRefTask.continuationCount + 1}
            </span>
          </div>
          <div className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed max-h-[260px] overflow-y-auto">
            {liveRefTask.partialText}
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* Refutation Result + Ready Prompt + Direct Send to Drafting */}
      {activeCase.refutationAnalysis && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-[#E2E8F0]">
            <div>
              <div className="text-xs text-[#64748B]">
                العمل القانوني المحدد تلقائياً · جاهز للإرسال إلى الصياغة
              </div>
              <h3 className="text-base font-bold text-[#0F2942] mt-1">
                {activeCase.refutationWorkType || 'مذكرة دفاع'}
              </h3>
            </div>

            <button
              type="button"
              onClick={() =>
                onSendToDrafting({
                  workType: activeCase.refutationWorkType || 'مذكرة دفاع',
                  draftingPrompt: activeCase.refutationDraftingPrompt,
                  analysis: activeCase.refutationAnalysis,
                  facts: activeCase.facts,
                  requests: activeCase.requests,
                })
              }
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#9A7B2C] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#826622] transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>إرسال إلى واجهة الصياغة القانونية</span>
              <ArrowLeft className="w-4 h-4" />
            </button>
          </div>

          <div>
            <h4 className="text-xs font-bold text-[#475569] mb-2">
              التقرير التحليلي والتفنيد والثغرات القانونية
            </h4>
            <div className="font-legal text-[17px] text-[#0F172A] leading-loose whitespace-pre-wrap bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4 sm:p-5">
              {activeCase.refutationAnalysis}
            </div>
          </div>

          <LegalOutputAudit
            factAudit={activeCase.refutationFactAudit}
            qualityIssues={activeCase.refutationQualityIssues}
          />

          <div>
            <h4 className="text-xs font-bold text-[#475569] mb-2">
              رسالة التوجيه المجهزة للصياغة القانونية
            </h4>
            <textarea
              rows={4}
              value={activeCase.refutationDraftingPrompt}
              onChange={(e) => {
                const val = e.target.value;
                onUpdateCase((prev) => ({ ...prev, refutationDraftingPrompt: val }));
              }}
              className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] leading-relaxed focus:outline-none focus:border-[#0F2942]"
            />
          </div>
        </div>
      )}

      {/* Interactive 3-function Chat after result */}
      {activeCase.refutationAnalysis && (
        <ResultChat
          contextType="refutation"
          currentResult={activeCase.refutationAnalysis}
          facts={activeCase.facts}
          caseId={activeCase.id}
          startTask={startTask}
          onApplyEditedResult={(updatedText, editSummary) => {
            onUpdateCase((prev) => ({
              ...prev,
              refutationAnalysis: updatedText,
              history: [
                ...prev.history,
                {
                  id: `h_${Date.now()}`,
                  timestamp: new Date().toISOString(),
                  kind: 'chat_edit',
                  title: 'تعديل نتيجة التفنيد عبر الشات',
                  summarySnippet: editSummary,
                },
              ],
            }));
          }}
        />
      )}
    </div>
  );
};
