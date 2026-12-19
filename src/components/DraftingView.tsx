import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileEdit,
  FileSignature,
  Loader2,
  Upload,
} from 'lucide-react';
import { saveLocalDocumentFiles } from '../lib/idb';
import { groupLocalExtractedTexts, groupOcrStepResults, prepareUploadedFiles } from '../lib/docExtract';
import type {
  DraftingPath,
  LegalCase,
  ServerTask,
  ServerTaskType,
  UploadedDocMeta,
  VaultProfile,
} from '../types';
import { ResultChat } from './ResultChat';
import { LegalOutputAudit } from './LegalOutputAudit';
import { VoiceMicButton } from './VoiceInputTools';

const SUGGESTED_WORK_TYPES = [
  'صحيفة دعوى',
  'مذكرة دفاع',
  'مذكرة ختامية',
  'مذكرة رد وتعقيب',
  'إنذار على يد محضر',
  'مرافعة جنائية شفوية',
  'صحيفة استئناف',
  'مذكرة نقض',
  'حافظة مستندات',
  'إعلان صيغة تنفيذية',
];

interface DraftingViewProps {
  activeCase: LegalCase;
  pathMode: DraftingPath;
  onChangePathMode: (mode: DraftingPath) => void;
  vaultProfile: VaultProfile | null;
  tasks: ServerTask[];
  onUpdateCase: (updater: (prev: LegalCase) => LegalCase) => void;
  onTransferToEditor: (draftText: string, workType: string) => void;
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

export const DraftingView: React.FC<DraftingViewProps> = ({
  activeCase,
  pathMode,
  onChangePathMode,
  vaultProfile,
  tasks,
  onUpdateCase,
  onTransferToEditor,
  startTask,
}) => {
  const [freeWorkType, setFreeWorkType] = useState(
    activeCase.draftWorkType || ''
  );
  const [freeFacts, setFreeFacts] = useState(activeCase.facts || '');
  const [freeRequests, setFreeRequests] = useState(activeCase.requests || '');
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const appliedTaskIdsRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync free fields when active case changes
  useEffect(() => {
    setFreeFacts(activeCase.facts || '');
    setFreeRequests(activeCase.requests || '');
    if (activeCase.draftWorkType) {
      setFreeWorkType(activeCase.draftWorkType);
    }
  }, [activeCase.id, activeCase.facts, activeCase.requests, activeCase.draftWorkType]);

  const liveOcrTask = tasks.find(
    (t) =>
      t.type === 'ocr_batch' &&
      t.caseId === activeCase.id &&
      t.payload?.target === 'drafting' &&
      (t.status === 'queued' || t.status === 'running' || t.status === 'continuing')
  );

  const liveDraftTask = tasks.find(
    (t) =>
      t.type === 'drafting' &&
      t.caseId === activeCase.id &&
      (t.status === 'queued' || t.status === 'running' || t.status === 'continuing')
  );

  const liveReviewTask = tasks.find(
    (t) =>
      t.type === 'draft_review' &&
      t.caseId === activeCase.id &&
      (t.status === 'queued' || t.status === 'running' || t.status === 'continuing')
  );

  // Apply completed OCR for free drafting path
  useEffect(() => {
    const completedOcr = tasks.find(
      (t) =>
        t.type === 'ocr_batch' &&
        t.caseId === activeCase.id &&
        t.payload?.target === 'drafting' &&
        t.status === 'completed' &&
        !appliedTaskIdsRef.current.has(t.id)
    );
    if (!completedOcr) return;
    appliedTaskIdsRef.current.add(completedOcr.id);
    const resultDocuments = Array.isArray(completedOcr.result?.documents)
      ? completedOcr.result.documents as Array<{ id: string; name: string; kind: 'image' | 'pdf'; text: string; localFileId?: string }>
      : groupOcrStepResults(completedOcr.steps);
    const newDocs: UploadedDocMeta[] = resultDocuments
      .filter((document) => document.text?.trim())
      .map((document) => ({
        id: document.id,
        name: document.name,
        kind: document.kind === 'pdf' ? 'pdf_page' : 'image',
        extractedText: document.text,
        localFileId: document.localFileId,
        createdAt: completedOcr.updatedAt || new Date().toISOString(),
      }));
    if (!newDocs.length) return;

    onUpdateCase((prev) => {
      const existingIds = new Set(prev.uploadedFiles.map((file) => file.id));
      const unseen = newDocs.filter((file) => !existingIds.has(file.id));
      if (!unseen.length) return prev;
      const block = unseen.map((file) => `--- ${file.name} ---\\n${file.extractedText}`).join('\\n\\n');
      return {
        ...prev,
        facts: prev.facts ? `${prev.facts}\\n\\n${block}` : block,
        uploadedFiles: [...prev.uploadedFiles, ...unseen],
      };
    });
  }, [tasks, activeCase.id, onUpdateCase]);

  // Apply completed Drafting task result
  useEffect(() => {
    const completedDraft = tasks.find(
      (t) =>
        t.type === 'drafting' &&
        t.caseId === activeCase.id &&
        t.status === 'completed' &&
        !appliedTaskIdsRef.current.has(t.id)
    );
    if (!completedDraft) return;
    appliedTaskIdsRef.current.add(completedDraft.id);
    const res = completedDraft.result || {};
    const draftText = String(res.draftText || '');
    const workType = String(res.workType || '');
    const factAudit = res.factAudit as LegalCase['draftFactAudit'];
    const qualityIssues = Array.isArray(res.qualityIssues) ? res.qualityIssues.map(String) : [];

    onUpdateCase((prev) => ({
      ...prev,
      draftText,
      draftWorkType: workType || prev.draftWorkType,
      draftFactAudit: factAudit,
      draftQualityIssues: qualityIssues,
      history: [
        ...prev.history,
        {
          id: `h_${Date.now()}`,
          timestamp: new Date().toISOString(),
          kind: 'drafting',
          title: `صياغة قانونية (${workType || 'مستند قضائي'})`,
          summarySnippet: draftText.slice(0, 220),
        },
      ],
    }));
  }, [tasks, activeCase.id, onUpdateCase]);

  useEffect(() => {
    const completedReview = tasks
      .filter((t) =>
        t.type === 'draft_review' &&
        t.caseId === activeCase.id &&
        t.status === 'completed' &&
        !appliedTaskIdsRef.current.has(t.id)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .pop();
    if (!completedReview) return;
    appliedTaskIdsRef.current.add(completedReview.id);
    const recommendation = String(completedReview.result?.recommendation || '');
    const reviewReport = String(completedReview.result?.reviewReport || recommendation);
    const reviewedDraft = String(completedReview.result?.reviewedDraft || '');
    onUpdateCase((prev) => ({
      ...prev,
      draftReviewRecommendation: recommendation,
      draftReviewReport: reviewReport,
      draftReviewedText: reviewedDraft,
      history: [
        ...prev.history,
        {
          id: `h_${completedReview.id}`,
          timestamp: completedReview.updatedAt || new Date().toISOString(),
          kind: 'draft_review',
          title: 'مراجعة وتحسين المسودة القانونية',
          summarySnippet: (recommendation || reviewReport).slice(0, 220),
        },
      ],
    }));
  }, [tasks, activeCase.id, onUpdateCase]);

  const handleFreeUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setError(null);
    setUploading(true);
    setUploadStatus(`تم اختيار ${files.length} ملف. جاري حفظ الملفات محلياً...`);

    try {
      // Persist every original file on this device before extraction or network transfer.
      const savedLocalFiles = await saveLocalDocumentFiles(activeCase.id, files);
      setUploadStatus(`تم حفظ ${savedLocalFiles.length} ملف محلياً. جاري تجهيز النصوص والصور...`);
      const prepared = await prepareUploadedFiles(files, savedLocalFiles.map((item) => item.id), { includeVisionData: false });
      const visionDocumentIds = new Set(prepared.visionImages.map((image) => image.documentId));
      const localDocuments = groupLocalExtractedTexts(prepared.localExtractedTexts, visionDocumentIds);
      if (localDocuments.length > 0) {
        const metas: UploadedDocMeta[] = localDocuments.map((document) => ({
          id: document.id,
          name: document.name,
          kind: document.kind,
          extractedText: document.text,
          localFileId: document.localFileId,
          createdAt: new Date().toISOString(),
        }));
        onUpdateCase((prev) => {
          const existingIds = new Set(prev.uploadedFiles.map((file) => file.id));
          const unseen = metas.filter((file) => !existingIds.has(file.id));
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
          const stepId = `docr_${Date.now()}_${i}`;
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
        setUploadStatus(`تم حفظ ${savedLocalFiles.length} ملف محلياً. جاري استخراج ${steps.length} صورة/صفحة بالتتابع...`);
        await startTask({
          type: 'ocr_batch',
          title: `استخراج نصوص الصياغة الحرة (${steps.length} ملف/صفحة)`,
          caseId: activeCase.id,
          payload: { target: 'drafting' },
          steps,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر قراءة الملفات');
    } finally {
      setUploading(false);
      setUploadStatus(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleGenerateDraft = async () => {
    setError(null);
    if (pathMode === 'refutation') {
      if (!activeCase.refutationDraftingPrompt && !activeCase.refutationAnalysis) {
        setError('لا توجد رسالة موجّهة من التفنيد بعد؛ يمكنك تنفيذ التفنيد أولاً أو استخدام مسار الصياغة الحرة.');
        return;
      }
      try {
        const task = await startTask({
          type: 'drafting',
          title: `صياغة (${activeCase.refutationWorkType || 'مسار التفنيد'}) — ${activeCase.name}`,
          caseId: activeCase.id,
          payload: {
            mode: 'refutation',
            workType: activeCase.refutationWorkType,
            refutationPrompt: activeCase.refutationDraftingPrompt,
            refutationAnalysis: activeCase.refutationAnalysis,
            facts: activeCase.facts,
            requests: activeCase.requests,
            styleProfile: vaultProfile?.styleSummary || '',
            caseSummary: activeCase.summaryReport || '',
          },
        });
        if (task.status === 'failed') {
          setError(task.error || 'تعذر إتمام الصياغة');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر بدء الصياغة');
      }
      return;
    }

    // Free Path
    if (!freeFacts.trim()) {
      setError('يرجى إدخال الوقائع أو رفع أوراق القضية في مسار الصياغة الحرة.');
      return;
    }
    try {
      const task = await startTask({
        type: 'drafting',
        title: `صياغة حرة (${freeWorkType || 'مستند قضائي'}) — ${activeCase.name}`,
        caseId: activeCase.id,
        payload: {
          mode: 'free',
          workType: freeWorkType.trim() || 'مستند قانوني',
          facts: freeFacts,
          requests: freeRequests,
          styleProfile: vaultProfile?.styleSummary || '',
          caseSummary: activeCase.summaryReport || '',
        },
      });
      if (task.status === 'failed') {
        setError(task.error || 'تعذر إتمام الصياغة');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر بدء الصياغة');
    }
  };

  const handleReviewDraft = async () => {
    if (!activeCase.draftText.trim()) {
      setError('لا توجد مسودة محفوظة لمراجعتها.');
      return;
    }
    setError(null);
    try {
      const task = await startTask({
        type: 'draft_review',
        title: `مراجعة المسودة القانونية: ${activeCase.name}`,
        caseId: activeCase.id,
        payload: {
          draftText: activeCase.draftText,
          workType: activeCase.draftWorkType || activeCase.refutationWorkType || 'مستند قانوني',
          facts: activeCase.facts,
          requests: activeCase.requests,
          caseContext: activeCase.summaryReport || activeCase.refutationAnalysis || '',
          styleProfile: vaultProfile?.styleSummary || '',
          enhancementType: 'auditCheck',
        },
      });
      if (task.status === 'failed') setError(task.error || 'تعذرت مراجعة المسودة.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر بدء مراجعة المسودة.');
    }
  };

  const isOcrBusy =
    uploading ||
    (liveOcrTask &&
      (liveOcrTask.status === 'queued' ||
        liveOcrTask.status === 'running' ||
        liveOcrTask.status === 'continuing'));

  const isDraftBusy =
    liveDraftTask &&
    (liveDraftTask.status === 'queued' ||
      liveDraftTask.status === 'running' ||
      liveDraftTask.status === 'continuing');

  const isReviewBusy =
    liveReviewTask &&
    (liveReviewTask.status === 'queued' ||
      liveReviewTask.status === 'running' ||
      liveReviewTask.status === 'continuing');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div>
          <h2 className="text-lg font-bold text-[#0F2942]">الصياغة القانونية</h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            {vaultProfile?.styleSummary
              ? 'مرتبطة ببصمة أسلوبك في خزينة النماذج السابقة (دون الترويسة)'
              : 'يمكنك إضافة نماذجك في الخزينة لمحاكاة أسلوبك الشخصي'}
            {' · '}القضية: {activeCase.name}
          </p>
        </div>

        {/* Two Paths Switcher */}
        <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg self-start">
          <button
            type="button"
            onClick={() => onChangePathMode('refutation')}
            className={`min-h-[38px] px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              pathMode === 'refutation'
                ? 'bg-white text-[#0F2942] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            مسار التفنيد
          </button>
          <button
            type="button"
            onClick={() => onChangePathMode('free')}
            className={`min-h-[38px] px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              pathMode === 'free'
                ? 'bg-white text-[#0F2942] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            مسار الصياغة الحرة
          </button>
        </div>
      </div>

      {pathMode === 'refutation' ? (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-[#E2E8F0]">
            <div>
              <span className="text-xs text-[#64748B]">نوع العمل المعتمد من التفنيد</span>
              <h3 className="text-base font-bold text-[#0F2942]">
                {activeCase.refutationWorkType || 'لم يُحدد من التفنيد بعد'}
              </h3>
            </div>
            <button
              type="button"
              disabled={Boolean(isDraftBusy)}
              onClick={() => void handleGenerateDraft()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F2942] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#173A5E] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isDraftBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileSignature className="w-4 h-4" />
              )}
              <span>
                {isDraftBusy ? 'جاري الصياغة والاستكمال...' : 'تنفيذ الصياغة وفق مسار التفنيد'}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div>
              <div className="text-xs font-bold text-[#334155] mb-1.5">
                الرسالة الموجّهة من التفنيد (التزام حرفي دون إعادة تحليل)
              </div>
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-sm text-[#0F172A] leading-relaxed whitespace-pre-wrap min-h-[120px]">
                {activeCase.refutationDraftingPrompt ||
                  'أرسل القضية من واجهة التفنيد أولاً أو اكتب التوجيه هنا.'}
              </div>
            </div>
            <div>
              <div className="text-xs font-bold text-[#334155] mb-1.5">
                الوقائع والطلبات المعتمدة
              </div>
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-sm text-[#334155] leading-relaxed whitespace-pre-wrap max-h-[180px] overflow-y-auto">
                {activeCase.facts
                  ? `${activeCase.facts.slice(0, 900)}${activeCase.facts.length > 900 ? '...' : ''}`
                  : 'لا توجد وقائع مسجلة بعد.'}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A]">
                الصياغة الحرة لجميع الأعمال القضائية في مصر
              </h3>
              <p className="text-xs text-[#64748B]">
                أدخل أي نوع عمل قضائي أو اختر من المقترحات، وارفع أوراقك مباشرة
              </p>
            </div>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.pdf,.docx,.txt"
                onChange={(e) => void handleFreeUpload(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={Boolean(isOcrBusy)}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#0F2942] hover:bg-[#F1F5F9] cursor-pointer"
              >
                {isOcrBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>رفع ورق (صور · PDF · Word)</span>
              </button>
            </div>
          </div>

          {(uploadStatus || liveOcrTask) && (
            <div className="rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-xs text-[#0F2942] flex items-center gap-2">
              {isOcrBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
              )}
              <span>
                {uploadStatus ||
                  (liveOcrTask
                    ? `استخراج النصوص: ${Math.round((liveOcrTask.steps.filter((s) => s.status === 'completed').length / Math.max(1, liveOcrTask.steps.length)) * 100)}% — ${
                         liveOcrTask.steps.filter((s) => s.status === 'completed').length
                       } من ${liveOcrTask.steps.length}`
                    : '')}
              </span>
            </div>
          )}

          {/* Open Egyptian judicial work type input */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="free-work-type"
                className="text-xs font-bold text-[#334155]"
              >
                نوع العمل / المستند القضائي المطلوب (مفتوح وغير محصور)
              </label>
              <VoiceMicButton
                onAppendText={(chunk) => {
                  const next = freeWorkType ? `${freeWorkType} ${chunk}` : chunk;
                  setFreeWorkType(next);
                  onUpdateCase((prev) => ({ ...prev, draftWorkType: next }));
                }}
              />
            </div>
            <input
              id="free-work-type"
              type="text"
              value={freeWorkType}
              onChange={(e) => {
                setFreeWorkType(e.target.value);
                onUpdateCase((prev) => ({ ...prev, draftWorkType: e.target.value }));
              }}
              placeholder="اكتب أي نوع عمل قضائي في مصر (مثل: دعوى صحة ونفاذ، تظلم من أمر وقتي، إشكال تنفيذ، جنحة مباشرة...)"
              className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F2942]"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {SUGGESTED_WORK_TYPES.map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => {
                    setFreeWorkType(w);
                    onUpdateCase((prev) => ({ ...prev, draftWorkType: w }));
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs border transition-colors cursor-pointer ${
                    freeWorkType === w
                      ? 'bg-[#0F2942] text-white border-[#0F2942]'
                      : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="free-facts"
                  className="text-xs font-bold text-[#334155]"
                >
                  الوقائع والأوراق
                </label>
                <VoiceMicButton
                  onAppendText={(chunk) => {
                    const next = freeFacts ? `${freeFacts} ${chunk}` : chunk;
                    setFreeFacts(next);
                    onUpdateCase((prev) => ({ ...prev, facts: next }));
                  }}
                />
              </div>
              <textarea
                id="free-facts"
                rows={8}
                value={freeFacts}
                onChange={(e) => {
                  setFreeFacts(e.target.value);
                  onUpdateCase((prev) => ({ ...prev, facts: e.target.value }));
                }}
                placeholder="أدخل أو أملِ وقائع الموضوع أو ارفع الأوراق لاستخراجها..."
                className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] leading-relaxed focus:outline-none focus:border-[#0F2942]"
              />
            </div>

            <div className="lg:col-span-4 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="free-requests"
                    className="text-xs font-bold text-[#334155]"
                  >
                    الطلبات
                  </label>
                  <VoiceMicButton
                    onAppendText={(chunk) => {
                      const next = freeRequests ? `${freeRequests} ${chunk}` : chunk;
                      setFreeRequests(next);
                      onUpdateCase((prev) => ({ ...prev, requests: next }));
                    }}
                  />
                </div>
                <textarea
                  id="free-requests"
                  rows={5}
                  value={freeRequests}
                  onChange={(e) => {
                    setFreeRequests(e.target.value);
                    onUpdateCase((prev) => ({ ...prev, requests: e.target.value }));
                  }}
                  placeholder="الطلبات الختامية المطلوبة..."
                  className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] leading-relaxed focus:outline-none focus:border-[#0F2942]"
                />
              </div>

              <button
                type="button"
                disabled={Boolean(isDraftBusy || isOcrBusy)}
                onClick={() => void handleGenerateDraft()}
                className="w-full min-h-[48px] rounded-lg bg-[#0F2942] text-white text-sm font-semibold hover:bg-[#173A5E] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {isDraftBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileSignature className="w-4 h-4" />
                )}
                <span>{isDraftBusy ? 'جاري الصياغة...' : 'إنشاء الصياغة القانونية'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {isDraftBusy && liveDraftTask?.partialText && (
        <div className="bg-white border border-[#CBD5E1] rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs text-[#64748B] mb-2">
            <span>جاري توليد الصياغة في الخلفية وحفظ التقدم تلقائياً...</span>
            <span className="font-mono-num">
              استكمال رقم {liveDraftTask.continuationCount + 1}
            </span>
          </div>
          <div className="font-legal text-[16px] text-[#334155] whitespace-pre-wrap leading-loose max-h-[260px] overflow-y-auto">
            {liveDraftTask.partialText}
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* Final Draft Output + One-Click Transfer to Editor */}
      {activeCase.draftText && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
            <div>
              <div className="text-xs text-[#64748B]">الصياغة القانونية النهائية</div>
              <h3 className="text-base font-bold text-[#0F2942] mt-0.5">
                {activeCase.draftWorkType || activeCase.refutationWorkType || 'مستند قانوني'}
              </h3>
            </div>

            <button
              type="button"
              onClick={() =>
                onTransferToEditor(
                  activeCase.draftText,
                  activeCase.draftWorkType || activeCase.refutationWorkType || 'مستند قانوني'
                )
              }
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#9A7B2C] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#826622] transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileEdit className="w-4 h-4" />
              <span>نقل إلى محرر المستندات</span>
            </button>
            <button
              type="button"
              disabled={Boolean(isReviewBusy || isDraftBusy)}
              onClick={() => void handleReviewDraft()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-[#0F2942] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F2942] hover:bg-[#F1F5F9] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isReviewBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              <span>{isReviewBusy ? 'جاري المراجعة...' : 'مراجعة وتحسين المسودة'}</span>
            </button>
          </div>

          <div className="font-legal text-[17px] text-[#0F172A] leading-loose whitespace-pre-wrap bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-5">
            {activeCase.draftText}
          </div>
          <LegalOutputAudit
            factAudit={activeCase.draftFactAudit}
            qualityIssues={activeCase.draftQualityIssues}
          />
        </div>
      )}

      {isReviewBusy && liveReviewTask?.partialText && (
        <div className="bg-white border border-[#CBD5E1] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#64748B] mb-2">جاري التدقيق القانوني للمسودة في الخلفية وحفظ التقدم تلقائياً...</div>
          <div className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed max-h-[240px] overflow-y-auto">{liveReviewTask.partialText}</div>
        </div>
      )}

      {activeCase.draftReviewReport && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-6 space-y-4">
          <div>
            <div className="text-xs text-[#64748B]">مراجعة مستقلة للمسودة</div>
            <h3 className="text-base font-bold text-[#0F2942] mt-1">نتيجة التدقيق والتوصية</h3>
          </div>
          <div className="text-sm text-[#0F172A] leading-7 whitespace-pre-wrap">
            {activeCase.draftReviewReport}
          </div>
          {activeCase.draftReviewedText && (
            <>
              <details className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <summary className="cursor-pointer text-sm font-semibold text-[#0F2942]">عرض النسخة القانونية المنقحة</summary>
                <div className="mt-3 font-legal text-[16px] text-[#0F172A] leading-loose whitespace-pre-wrap">{activeCase.draftReviewedText}</div>
              </details>
              {activeCase.draftReviewedText !== activeCase.draftText && (
                <button
                  type="button"
                  onClick={() => onUpdateCase((prev) => ({
                    ...prev,
                    draftText: activeCase.draftReviewedText || prev.draftText,
                    history: [
                      ...prev.history,
                      {
                        id: `h_${Date.now()}`,
                        timestamp: new Date().toISOString(),
                        kind: 'draft_review',
                        title: 'اعتماد النسخة المنقحة من مراجعة المسودة',
                        summarySnippet: (activeCase.draftReviewRecommendation || 'تم اعتماد النسخة المنقحة').slice(0, 220),
                      },
                    ],
                  }))}
                  className="min-h-[44px] rounded-lg bg-[#0F2942] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#173A5E] transition-colors cursor-pointer"
                >
                  اعتماد النسخة المنقحة واستبدال المسودة الحالية
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Interactive 3-function Chat after result */}
      {activeCase.draftText && (
        <ResultChat
          contextType="draft"
          currentResult={activeCase.draftText}
          facts={activeCase.facts}
          caseId={activeCase.id}
          startTask={startTask}
          onApplyEditedResult={(updatedText, editSummary) => {
            onUpdateCase((prev) => ({
              ...prev,
              draftText: updatedText,
              history: [
                ...prev.history,
                {
                  id: `h_${Date.now()}`,
                  timestamp: new Date().toISOString(),
                  kind: 'chat_edit',
                  title: 'تعديل الصياغة عبر الشات',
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
