import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  FileDown,
  Italic,
  LayoutTemplate,
  Loader2,
  Minus,
  PanelRight,
  Plus,
  Printer,
  Rows3,
  Underline,
} from 'lucide-react';
import { exportEditorToPdf, exportEditorToWord } from '../lib/exportDoc';
import type { EditorDocumentState, VaultSample } from '../types';
import { VoiceMicButton } from './VoiceInputTools';

interface EditorViewProps {
  docState: EditorDocumentState;
  templates: VaultSample[];
  onChangeDocState: (
    updater: (prev: EditorDocumentState) => EditorDocumentState
  ) => void;
}

const JUDICIAL_MARGIN_KEYWORDS = [
  'إعلان',
  'اعلان',
  'إنذار',
  'انذار',
  'صيغة تنفيذية',
  'محضر',
  'محضرين',
  'دعوى',
  'صحيفة',
  'الأسرة',
  'أسرة',
  'محكمة',
];

function sanitizeEditorHtml(rawHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  const allowedTags = new Set([
    'P',
    'DIV',
    'BR',
    'B',
    'STRONG',
    'I',
    'EM',
    'U',
    'SPAN',
    'H1',
    'H2',
    'H3',
    'UL',
    'OL',
    'LI',
  ]);

  function cleanNode(node: Node): Node | null {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    const out = document.createElement(allowedTags.has(tag) ? tag.toLowerCase() : 'span');
    if (el.getAttribute('data-amin-header') === 'true') {
      out.setAttribute('data-amin-header', 'true');
    }
    if (el.style.textAlign) {
      out.style.textAlign = el.style.textAlign;
    }
    el.childNodes.forEach((child) => {
      const cleanedChild = cleanNode(child);
      if (cleanedChild) out.appendChild(cleanedChild);
    });
    return out;
  }

  const wrapper = document.createElement('div');
  doc.body.childNodes.forEach((c) => {
    const cleaned = cleanNode(c);
    if (cleaned) wrapper.appendChild(cleaned);
  });
  return wrapper.innerHTML;
}

function stripDuplicateOfficeHeader(html: string): string {
  const container = document.createElement('div');
  container.innerHTML = html;

  // Remove any previously injected header block
  container.querySelectorAll('[data-amin-header="true"]').forEach((el) => el.remove());

  // Also strip leading paragraphs that look like an office letterhead if user applies a template
  const firstChild = container.firstElementChild;
  if (firstChild) {
    const txt = (firstChild.textContent || '').trim();
    if (/^(مكتب\s+الأستاذ|مكتب\s+المحامي|ترويسة)/.test(txt) && txt.length < 240) {
      firstChild.remove();
    }
  }
  return container.innerHTML;
}

export const EditorView: React.FC<EditorViewProps> = ({
  docState,
  templates,
  onChangeDocState,
}) => {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const a4SheetRef = useRef<HTMLDivElement | null>(null);
  const [exportingWord, setExportingWord] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [exportError, setExportError] = useState<string | null>(null);

  // Responsive automatic A4 fit on small mobile screens
  useEffect(() => {
    const updateScale = () => {
      const vw = window.innerWidth;
      if (vw < 840) {
        setZoomScale(Math.max(0.42, (vw - 36) / 794));
      } else {
        setZoomScale(1);
      }
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, []);

  // Sync external state changes (e.g. transfer from Drafting or Template pick) into contentEditable
  useEffect(() => {
    if (!editorRef.current) return;
    if (editorRef.current.innerHTML !== docState.htmlContent) {
      editorRef.current.innerHTML = docState.htmlContent;
    }
  }, [docState.htmlContent]);

  const plainTextPreview = (() => {
    const d = document.createElement('div');
    d.innerHTML = docState.htmlContent;
    return d.textContent || '';
  })();

  const suggestsSideMargin = JUDICIAL_MARGIN_KEYWORDS.some(
    (kw) => docState.title.includes(kw) || plainTextPreview.slice(0, 600).includes(kw)
  );

  const execFormat = (cmd: 'bold' | 'italic' | 'underline' | 'justifyRight' | 'justifyCenter' | 'justifyLeft' | 'justifyFull') => {
    editorRef.current?.focus();
    document.execCommand(cmd, false);
    if (editorRef.current) {
      const cleaned = sanitizeEditorHtml(editorRef.current.innerHTML);
      onChangeDocState((prev) => ({
        ...prev,
        htmlContent: cleaned,
        updatedAt: new Date().toISOString(),
      }));
    }
  };

  const handleApplyTemplate = (templateId: string) => {
    if (!templateId) {
      onChangeDocState((prev) => ({
        ...prev,
        selectedTemplateId: '',
        updatedAt: new Date().toISOString(),
      }));
      return;
    }

    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl) return;

    // Ignore / do not duplicate office header when applying template
    const bodyWithoutDuplicateHeader = stripDuplicateOfficeHeader(docState.htmlContent);
    const hasHeaderInBody = /مكتب\s+(الأستاذ|المحامي)/.test(
      plainTextPreview.slice(0, 200)
    );

    let nextHtml = bodyWithoutDuplicateHeader;
    if (tpl.templateHeader && !hasHeaderInBody) {
      const safeHeader = tpl.templateHeader
        .split('\n')
        .map((line) => line.replace(/</g, '&lt;').replace(/>/g, '&gt;'))
        .join('<br/>');
      nextHtml = `<div data-amin-header="true" style="text-align: right; margin-bottom: 14px; padding-bottom: 8px; border-bottom: 1px solid #cbd5e1;"><strong>${safeHeader}</strong></div>${bodyWithoutDuplicateHeader}`;
    } else if (!bodyWithoutDuplicateHeader.trim() && tpl.content) {
      // If page is currently empty, insert template body cleanly (without duplicating letterhead)
      const paragraphs = tpl.content
        .split(/\n+/)
        .map((p) => `<p>${p.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
        .join('');
      nextHtml = paragraphs;
    }

    onChangeDocState((prev) => ({
      ...prev,
      selectedTemplateId: templateId,
      htmlContent: nextHtml,
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleExportWord = async () => {
    setExportError(null);
    setExportingWord(true);
    try {
      await exportEditorToWord(docState);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'تعذر تصدير ملف Word');
    } finally {
      setExportingWord(false);
    }
  };

  const handleExportPdf = async () => {
    if (!a4SheetRef.current) return;
    setExportError(null);
    setExportingPdf(true);
    try {
      await exportEditorToPdf(a4SheetRef.current, docState.title);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'تعذر تصدير ملف PDF');
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-4">
      {/* Editor Header + Export Actions */}
      <div className="no-print flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={docState.title}
              onChange={(e) => {
                const val = e.target.value;
                onChangeDocState((prev) => ({
                  ...prev,
                  title: val,
                  updatedAt: new Date().toISOString(),
                }));
              }}
              placeholder="عنوان المستند القانوني..."
              className="w-full max-w-md min-h-[40px] rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-sm font-bold text-[#0F2942] focus:outline-none focus:border-[#0F2942]"
            />
            <VoiceMicButton
              onAppendText={(chunk) =>
                onChangeDocState((prev) => ({
                  ...prev,
                  title: prev.title ? `${prev.title} ${chunk}` : chunk,
                  updatedAt: new Date().toISOString(),
                }))
              }
            />
          </div>
          <p className="text-xs text-[#64748B] mt-1">
            ورقة A4 كاملة (210 × 297 مم) · تنسيق وطباعة وتصدير Word / PDF
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exportingWord}
            onClick={() => void handleExportWord()}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-lg bg-[#0F2942] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#173A5E] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {exportingWord ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileDown className="w-4 h-4" />
            )}
            <span>تصدير Word</span>
          </button>

          <button
            type="button"
            disabled={exportingPdf}
            onClick={() => void handleExportPdf()}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-lg border border-[#0F2942] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F2942] hover:bg-[#F1F5F9] disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {exportingPdf ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileDown className="w-4 h-4" />
            )}
            <span>تصدير PDF</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة مباشرة</span>
          </button>
        </div>
      </div>

      {/* Formatting Toolbar */}
      <div className="no-print bg-white border border-[#E2E8F0] rounded-xl p-3 flex flex-wrap items-center gap-2">
        {/* Font Family */}
        <select
          aria-label="نوع الخط"
          value={docState.fontFamily}
          onChange={(e) =>
            onChangeDocState((prev) => ({
              ...prev,
              fontFamily: e.target.value as EditorDocumentState['fontFamily'],
              updatedAt: new Date().toISOString(),
            }))
          }
          className="min-h-[38px] rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#0F172A]"
        >
          <option value="Amiri">خط أميري القضائي (Amiri)</option>
          <option value="Noto Naskh Arabic">خط نسخ عربي (Noto Naskh)</option>
          <option value="Cairo">خط القاهرة (Cairo)</option>
        </select>

        {/* Font Size Controls */}
        <div className="inline-flex items-center border border-[#CBD5E1] rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() =>
              onChangeDocState((prev) => ({
                ...prev,
                fontSizePt: Math.max(10, prev.fontSizePt - 1),
                updatedAt: new Date().toISOString(),
              }))
            }
            className="min-h-[38px] min-w-[36px] flex items-center justify-center hover:bg-[#F1F5F9] cursor-pointer"
            title="تصغير الخط"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="px-2.5 text-xs font-semibold font-mono-num text-[#0F172A]">
            {docState.fontSizePt}pt
          </span>
          <button
            type="button"
            onClick={() =>
              onChangeDocState((prev) => ({
                ...prev,
                fontSizePt: Math.min(28, prev.fontSizePt + 1),
                updatedAt: new Date().toISOString(),
              }))
            }
            className="min-h-[38px] min-w-[36px] flex items-center justify-center hover:bg-[#F1F5F9] cursor-pointer"
            title="تكبير الخط"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Bold / Italic / Underline */}
        <div className="inline-flex items-center border border-[#CBD5E1] rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => execFormat('bold')}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center hover:bg-[#F1F5F9] cursor-pointer"
            title="عريض"
          >
            <Bold className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execFormat('italic')}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center border-r border-[#E2E8F0] hover:bg-[#F1F5F9] cursor-pointer"
            title="خط مائل"
          >
            <Italic className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execFormat('underline')}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center border-r border-[#E2E8F0] hover:bg-[#F1F5F9] cursor-pointer"
            title="تسطير (خط تحته سطر)"
          >
            <Underline className="w-4 h-4" />
          </button>
        </div>

        {/* Alignment */}
        <div className="inline-flex items-center border border-[#CBD5E1] rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => {
              onChangeDocState((p) => ({ ...p, textAlign: 'right' }));
              execFormat('justifyRight');
            }}
            className={`min-h-[38px] min-w-[38px] flex items-center justify-center cursor-pointer ${
              docState.textAlign === 'right' ? 'bg-[#0F2942] text-white' : 'hover:bg-[#F1F5F9]'
            }`}
            title="محاذاة من اليمين"
          >
            <AlignRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeDocState((p) => ({ ...p, textAlign: 'center' }));
              execFormat('justifyCenter');
            }}
            className={`min-h-[38px] min-w-[38px] flex items-center justify-center border-r border-[#E2E8F0] cursor-pointer ${
              docState.textAlign === 'center' ? 'bg-[#0F2942] text-white' : 'hover:bg-[#F1F5F9]'
            }`}
            title="توسيط في منتصف الصفحة"
          >
            <AlignCenter className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeDocState((p) => ({ ...p, textAlign: 'left' }));
              execFormat('justifyLeft');
            }}
            className={`min-h-[38px] min-w-[38px] flex items-center justify-center border-r border-[#E2E8F0] cursor-pointer ${
              docState.textAlign === 'left' ? 'bg-[#0F2942] text-white' : 'hover:bg-[#F1F5F9]'
            }`}
            title="اتجاه لليسار"
          >
            <AlignLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeDocState((p) => ({ ...p, textAlign: 'justify' }));
              execFormat('justifyFull');
            }}
            className={`min-h-[38px] min-w-[38px] flex items-center justify-center border-r border-[#E2E8F0] cursor-pointer ${
              docState.textAlign === 'justify' ? 'bg-[#0F2942] text-white' : 'hover:bg-[#F1F5F9]'
            }`}
            title="ضبط كامل"
          >
            <AlignJustify className="w-4 h-4" />
          </button>
        </div>

        {/* Lined Page Toggle */}
        <button
          type="button"
          onClick={() =>
            onChangeDocState((prev) => ({
              ...prev,
              linedPage: !prev.linedPage,
              updatedAt: new Date().toISOString(),
            }))
          }
          className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold cursor-pointer ${
            docState.linedPage
              ? 'bg-[#0F2942] text-white border-[#0F2942]'
              : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F1F5F9]'
          }`}
        >
          <Rows3 className="w-4 h-4" />
          <span>تسطير الصفحة</span>
        </button>

        {/* Side Margin Toggle */}
        <button
          type="button"
          onClick={() =>
            onChangeDocState((prev) => ({
              ...prev,
              hasSideMargin: !prev.hasSideMargin,
              sideMarginText:
                prev.sideMarginText ||
                'محضر إعلان / تأشيرات المحضرين:\nإنه في يوم ........ الموافق / / 202\nالساعة ........ بناءً على طلب...',
              updatedAt: new Date().toISOString(),
            }))
          }
          className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold cursor-pointer ${
            docState.hasSideMargin
              ? 'bg-[#9A7B2C] text-white border-[#9A7B2C]'
              : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F1F5F9]'
          }`}
        >
          <PanelRight className="w-4 h-4" />
          <span>هامش جانبي قضائي</span>
        </button>

        {docState.hasSideMargin && (
          <label className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
            <span>عرض الهامش:</span>
            <input
              type="range"
              min={32}
              max={68}
              value={docState.sideMarginWidthMm}
              onChange={(e) =>
                onChangeDocState((prev) => ({
                  ...prev,
                  sideMarginWidthMm: Number(e.target.value),
                  updatedAt: new Date().toISOString(),
                }))
              }
              className="w-20 accent-[#0F2942]"
            />
            <span className="font-mono-num">{docState.sideMarginWidthMm}مم</span>
          </label>
        )}

        {/* Template Picker from Vault */}
        <div className="inline-flex items-center gap-1.5">
          <LayoutTemplate className="w-4 h-4 text-[#0F2942]" />
          <select
            aria-label="اختيار قالب من الخزينة"
            value={docState.selectedTemplateId}
            onChange={(e) => handleApplyTemplate(e.target.value)}
            className="min-h-[38px] rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#0F172A]"
          >
            <option value="">قالب من الخزينة (دون تكرار الترويسة)...</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </div>

        {/* Voice Dictation directly into Editor */}
        <VoiceMicButton
          onAppendText={(chunk) => {
            if (!editorRef.current) return;
            const current = editorRef.current.innerHTML;
            const appended = `${current}<p>${chunk.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`;
            const cleaned = sanitizeEditorHtml(appended);
            onChangeDocState((prev) => ({
              ...prev,
              htmlContent: cleaned,
              updatedAt: new Date().toISOString(),
            }));
          }}
        />
      </div>

      {/* Smart Judicial Side Margin Helper Banner */}
      {suggestsSideMargin && !docState.hasSideMargin && (
        <div className="no-print rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#0F2942]">
          <span>
            يبدو أن هذا المستند (إعلان / إنذار / صيغة تنفيذية / صحيفة دعوى) قد يتطلب هامشاً جانبياً للمحضرين.
          </span>
          <button
            type="button"
            onClick={() =>
              onChangeDocState((prev) => ({
                ...prev,
                hasSideMargin: true,
                sideMarginText:
                  prev.sideMarginText ||
                  'محضر إعلان:\nإنه في يوم ........ الموافق / / 202\nبناءً على طلب السيد / ............',
                updatedAt: new Date().toISOString(),
              }))
            }
            className="min-h-[34px] px-3 py-1 rounded-md bg-[#0F2942] text-white font-semibold hover:bg-[#173A5E] cursor-pointer self-start sm:self-auto"
          >
            تفعيل الهامش الجانبي الآن
          </button>
        </div>
      )}

      {exportError && (
        <div className="no-print rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#B91C1C]">
          {exportError}
        </div>
      )}

      {/* Full A4 Paper Canvas */}
      <div className="overflow-x-auto pb-8 flex justify-center">
        <div
          style={{
            width: `${Math.round(794 * zoomScale)}px`,
            minHeight: `${Math.round(1123 * zoomScale)}px`,
          }}
        >
          <div
            ref={a4SheetRef}
            style={{
              width: '794px',
              minHeight: '1123px',
              backgroundColor: '#ffffff',
              color: '#0f172a',
              transform: `scale(${zoomScale})`,
              transformOrigin: 'top right',
              fontFamily: `"${docState.fontFamily}", serif`,
              fontSize: `${docState.fontSizePt}pt`,
              textAlign: docState.textAlign,
            }}
            className="print-only-sheet border border-[#CBD5E1] shadow-md flex flex-row"
          >
            {/* Optional Judicial Side Margin Column (on the right side in RTL) */}
            {docState.hasSideMargin && (
              <div
                style={{
                  width: `${Math.round((docState.sideMarginWidthMm / 210) * 794)}px`,
                  borderLeft: '1.5px solid #475569',
                  padding: '56px 14px 56px 10px',
                  backgroundColor: '#ffffff',
                }}
                className="shrink-0 flex flex-col"
              >
                <div className="no-print text-[10px] text-[#64748B] mb-2 select-none">
                  الهامش الجانبي (قابل للتحرير)
                </div>
                <textarea
                  value={docState.sideMarginText}
                  onChange={(e) => {
                    const val = e.target.value;
                    onChangeDocState((prev) => ({
                      ...prev,
                      sideMarginText: val,
                      updatedAt: new Date().toISOString(),
                    }));
                  }}
                  style={{
                    fontFamily: `"${docState.fontFamily}", serif`,
                    fontSize: `${Math.max(10, docState.fontSizePt - 2)}pt`,
                    lineHeight: 1.7,
                  }}
                  className="w-full flex-1 resize-none border-0 bg-transparent text-[#0F172A] focus:outline-none"
                />
              </div>
            )}

            {/* Main Editable A4 Document Area */}
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              onInput={(e) => {
                const cleaned = sanitizeEditorHtml(
                  (e.currentTarget as HTMLDivElement).innerHTML
                );
                onChangeDocState((prev) => ({
                  ...prev,
                  htmlContent: cleaned,
                  updatedAt: new Date().toISOString(),
                }));
              }}
              style={{
                padding: '56px 52px',
                lineHeight: docState.linedPage ? '30px' : 1.85,
              }}
              className={`flex-1 min-h-[1123px] focus:outline-none ${
                docState.linedPage ? 'a4-lined-surface' : ''
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
