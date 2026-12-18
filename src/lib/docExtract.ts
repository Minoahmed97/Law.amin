import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';

// Use bundled worker via Vite URL import
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export interface PreparedDocumentResult {
  localExtractedTexts: Array<{ documentId: string; documentName: string; localFileId?: string; pageNumber?: number; name: string; text: string; kind: 'word' | 'pdf_text' }>;
  visionImages: Array<{ documentId: string; documentName: string; localFileId?: string; pageNumber?: number; documentKind: 'image' | 'pdf'; name: string; mimeType: string; base64Data: string; kind: 'image' | 'pdf_page' }>;
}

export async function extractWordTextLocally(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value.trim();
}

async function compressImageFileToBase64(file: File, includeVisionData = true): Promise<{
  mimeType: string;
  base64Data: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 2000;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('تعذر تجهيز الصورة'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = includeVisionData ? canvas.toDataURL('image/jpeg', 0.88) : '';
        resolve({
          mimeType: 'image/jpeg',
          base64Data: includeVisionData ? dataUrl.split(',')[1] || '' : '',
        });
      };
      img.onerror = () => reject(new Error(`تعذر قراءة الصورة: ${file.name}`));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error(`تعذر فتح الملف: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function processPdfFile(file: File, documentId: string, includeVisionData = true): Promise<{
  textPages: Array<{ documentId: string; documentName: string; pageNumber: number; name: string; text: string }>;
  imagePages: Array<{ documentId: string; documentName: string; pageNumber: number; name: string; mimeType: string; base64Data: string }>;
}> {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  const textPages: Array<{ documentId: string; documentName: string; pageNumber: number; name: string; text: string }> = [];
  const imagePages: Array<{ documentId: string; documentName: string; pageNumber: number; name: string; mimeType: string; base64Data: string }> = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const extracted = textContent.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    // If page has meaningful selectable text (>= 40 non-space chars), use direct text extraction
    if (extracted.replace(/\s/g, '').length >= 40) {
      textPages.push({
        documentId,
        documentName: file.name,
        pageNumber: pageNum,
        name: `${file.name} (صفحة ${pageNum})`,
        text: extracted,
      });
    } else {
      // Scanned/image-only PDF page -> render to JPEG for Vision OCR pipeline
      const viewport = page.getViewport({ scale: 1.8 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        const dataUrl = includeVisionData ? canvas.toDataURL('image/jpeg', 0.88) : '';
        imagePages.push({
          documentId,
          documentName: file.name,
          pageNumber: pageNum,
          name: `${file.name} (صفحة ${pageNum})`,
          mimeType: 'image/jpeg',
          base64Data: includeVisionData ? dataUrl.split(',')[1] || '' : '',
        });
      }
    }
  }

  return { textPages, imagePages };
}

export interface GroupedLocalDocument {
  id: string;
  name: string;
  kind: 'word' | 'pdf_text';
  text: string;
  localFileId?: string;
}

export function groupLocalExtractedTexts(
  items: PreparedDocumentResult['localExtractedTexts'],
  excludedDocumentIds: Set<string> = new Set(),
): GroupedLocalDocument[] {
  const grouped = new Map<string, typeof items>();
  for (const item of items) {
    if (excludedDocumentIds.has(item.documentId)) continue;
    grouped.set(item.documentId, [...(grouped.get(item.documentId) || []), item]);
  }
  return [...grouped.entries()].map(([id, pages]) => {
    const ordered = [...pages].sort((a, b) => (a.pageNumber || 0) - (b.pageNumber || 0));
    const first = ordered[0];
    const isPdf = ordered.some((item) => item.kind === 'pdf_text');
    const text = isPdf
      ? ordered.map((item) => `--- صفحة ${item.pageNumber || 1} ---\\n${item.text}`).join('\\n\\n')
      : ordered.map((item) => item.text).join('\\n\\n');
    return { id, name: first.documentName || first.name, kind: isPdf ? 'pdf_text' : 'word', text, localFileId: first.localFileId };
  });
}

export function groupOcrStepResults(steps: Array<{
  id: string; label: string; status: string; extractedText?: string;
  documentId?: string; documentName?: string; localFileId?: string; documentKind?: 'image' | 'pdf';
  pageNumber?: number; mimeType?: string;
}>): Array<{ id: string; name: string; kind: 'image' | 'pdf'; text: string; pageCount: number; localFileId?: string }> {
  const groups = new Map<string, {
    id: string; name: string; kind: 'image' | 'pdf'; localFileId?: string;
    pages: Array<{ pageNumber: number; text: string }>; texts: string[];
  }>();
  for (const step of steps) {
    const text = String(step.extractedText || '').trim();
    if (!text || step.status !== 'completed') continue;
    const id = step.documentId || step.id;
    const group = groups.get(id) || {
      id,
      name: step.documentName || step.label,
      kind: step.documentKind || 'image',
      localFileId: step.localFileId,
      pages: [],
      texts: [],
    };
    if (typeof step.pageNumber === 'number' && step.pageNumber > 0) group.pages.push({ pageNumber: step.pageNumber, text });
    else group.texts.push(text);
    groups.set(id, group);
  }
  return [...groups.values()].map((group) => {
    const pages = group.pages.sort((a, b) => a.pageNumber - b.pageNumber);
    const pageText = pages.map((page) => `--- صفحة ${page.pageNumber} ---\\n${page.text}`);
    return {
      id: group.id,
      name: group.name,
      kind: group.kind,
      text: [...pageText, ...group.texts].join('\\n\\n').trim(),
      pageCount: pages.length || group.texts.length,
      localFileId: group.localFileId,
    };
  });
}

export async function prepareUploadedFiles(
  files: FileList | File[],
  localFileIds: string[] = [],
  options: { includeVisionData?: boolean } = {},
): Promise<PreparedDocumentResult> {
  const includeVisionData = options.includeVisionData !== false;
  const list = Array.from(files);
  const localExtractedTexts: PreparedDocumentResult['localExtractedTexts'] = [];
  const visionImages: PreparedDocumentResult['visionImages'] = [];

  for (const [fileIndex, file] of list.entries()) {
    const localFileId = localFileIds[fileIndex];
    const documentId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith('.docx') || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      const text = await extractWordTextLocally(file);
      if (text) {
        localExtractedTexts.push({ documentId, documentName: file.name, localFileId, name: file.name, text, kind: 'word' });
      }
    } else if (lowerName.endsWith('.pdf') || file.type === 'application/pdf') {
      const pdfRes = await processPdfFile(file, documentId, includeVisionData);
      for (const tp of pdfRes.textPages) {
        localExtractedTexts.push({ documentId, documentName: file.name, localFileId, pageNumber: tp.pageNumber, name: tp.name, text: tp.text, kind: 'pdf_text' });
      }
      for (const ip of pdfRes.imagePages) {
        visionImages.push({
          documentId: ip.documentId,
          documentName: ip.documentName,
          localFileId,
          pageNumber: ip.pageNumber,
          documentKind: 'pdf',
          name: ip.name,
          mimeType: ip.mimeType,
          base64Data: ip.base64Data,
          kind: 'pdf_page',
        });
      }
    } else if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(lowerName)) {
      // Decode and validate the image now, but only encode payload bytes
      // when a caller explicitly needs to send the page to Gemini.
      const compressed = await compressImageFileToBase64(file, includeVisionData);
      visionImages.push({
        documentId,
        documentName: file.name,
        localFileId,
        documentKind: 'image',
        name: file.name,
        mimeType: compressed.mimeType,
        base64Data: compressed.base64Data,
        kind: 'image',
      });
    } else if (lowerName.endsWith('.txt')) {
      const text = (await file.text()).trim();
      if (text) {
        localExtractedTexts.push({ documentId, documentName: file.name, localFileId, name: file.name, text, kind: 'word' });
      }
    }
  }

  return { localExtractedTexts, visionImages };
}
