import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
} from 'docx';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import type { EditorDocumentState } from '../types';

function mapAlignment(align: EditorDocumentState['textAlign']) {
  switch (align) {
    case 'center':
      return AlignmentType.CENTER;
    case 'left':
      return AlignmentType.LEFT;
    case 'justify':
      return AlignmentType.JUSTIFIED;
    default:
      return AlignmentType.RIGHT;
  }
}

function htmlToDocxParagraphs(
  html: string,
  defaultFont: string,
  defaultSizePt: number,
  defaultAlign: EditorDocumentState['textAlign']
): Paragraph[] {
  const container = document.createElement('div');
  container.innerHTML = html;

  const paragraphs: Paragraph[] = [];
  const halfPtSize = defaultSizePt * 2;

  function extractRuns(
    node: Node,
    style: { bold?: boolean; italics?: boolean; underline?: boolean }
  ): TextRun[] {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || '';
      if (!text) return [];
      return [
        new TextRun({
          text,
          font: defaultFont,
          size: halfPtSize,
          bold: style.bold,
          italics: style.italics,
          underline: style.underline ? { type: UnderlineType.SINGLE } : undefined,
          rightToLeft: true,
        }),
      ];
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return [];
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'br') {
      return [new TextRun({ break: 1, rightToLeft: true })];
    }

    const nextStyle = {
      bold: style.bold || tag === 'b' || tag === 'strong' || el.style.fontWeight === 'bold',
      italics: style.italics || tag === 'i' || tag === 'em' || el.style.fontStyle === 'italic',
      underline:
        style.underline ||
        tag === 'u' ||
        el.style.textDecoration.includes('underline'),
    };

    const runs: TextRun[] = [];
    el.childNodes.forEach((child) => {
      runs.push(...extractRuns(child, nextStyle));
    });
    return runs;
  }

  const blockNodes = Array.from(container.childNodes);
  if (blockNodes.length === 0) {
    return [new Paragraph({ bidirectional: true, children: [] })];
  }

  let inlineBuffer: TextRun[] = [];
  const flushInline = () => {
    if (inlineBuffer.length > 0) {
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: mapAlignment(defaultAlign),
          spacing: { after: 140, line: 340 },
          children: inlineBuffer,
        })
      );
      inlineBuffer = [];
    }
  };

  for (const node of blockNodes) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (['p', 'div', 'h1', 'h2', 'h3', 'h4', 'li'].includes(tag)) {
        flushInline();
        const elAlign = (el.style.textAlign as EditorDocumentState['textAlign']) || defaultAlign;
        const runs = extractRuns(el, {});
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: mapAlignment(elAlign),
            spacing: { after: 140, line: 340 },
            children: runs,
          })
        );
        continue;
      }
    }
    inlineBuffer.push(...extractRuns(node, {}));
  }
  flushInline();

  return paragraphs.length > 0
    ? paragraphs
    : [new Paragraph({ bidirectional: true, children: [] })];
}

export async function exportEditorToWord(docState: EditorDocumentState): Promise<void> {
  const mainParagraphs = htmlToDocxParagraphs(
    docState.htmlContent,
    docState.fontFamily,
    docState.fontSizePt,
    docState.textAlign
  );

  let children: Array<Paragraph | Table> = mainParagraphs;

  if (docState.hasSideMargin) {
    const marginParagraphs = docState.sideMarginText
      .split('\n')
      .map(
        (line) =>
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { after: 100 },
            children: [
              new TextRun({
                text: line,
                font: docState.fontFamily,
                size: Math.max(18, (docState.fontSizePt - 2) * 2),
                rightToLeft: true,
              }),
            ],
          })
      );

    const sidePct = Math.min(35, Math.max(18, Math.round((docState.sideMarginWidthMm / 190) * 100)));
    const mainPct = 100 - sidePct;

    const layoutTable = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      visuallyRightToLeft: true,
      borders: {
        top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        insideVertical: { style: BorderStyle.SINGLE, size: 6, color: '64748B' },
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: sidePct, type: WidthType.PERCENTAGE },
              margins: { left: 160, right: 80, top: 80, bottom: 80 },
              children:
                marginParagraphs.length > 0
                  ? marginParagraphs
                  : [new Paragraph({ bidirectional: true, children: [] })],
            }),
            new TableCell({
              width: { size: mainPct, type: WidthType.PERCENTAGE },
              margins: { left: 80, right: 180, top: 80, bottom: 80 },
              children: mainParagraphs,
            }),
          ],
        }),
      ],
    });
    children = [layoutTable];
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906, // A4 width in twips (210mm)
              height: 16838, // A4 height in twips (297mm)
            },
            margin: {
              top: 1134, // 20mm
              bottom: 1134,
              left: 1134,
              right: 1134,
            },
          },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(docState.title || 'مستند_قانوني').replace(/[^\w\u0600-\u06FF_-]+/g, '_')}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function exportEditorToPdf(
  sheetElement: HTMLElement,
  title: string
): Promise<void> {
  const dataUrl = await toPng(sheetElement, {
    pixelRatio: 2,
    backgroundColor: '#ffffff',
  });

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('تعذر تجهيز صفحة PDF'));
    img.src = dataUrl;
  });

  const pageWidthMm = 210;
  const pageHeightMm = 297;
  const renderedHeightMm = (img.height * pageWidthMm) / img.width;

  let heightLeft = renderedHeightMm;
  let position = 0;

  pdf.addImage(dataUrl, 'PNG', 0, position, pageWidthMm, renderedHeightMm);
  heightLeft -= pageHeightMm;

  while (heightLeft > 2) {
    position = heightLeft - renderedHeightMm;
    pdf.addPage();
    pdf.addImage(dataUrl, 'PNG', 0, position, pageWidthMm, renderedHeightMm);
    heightLeft -= pageHeightMm;
  }

  const safeTitle = (title || 'مستند_قانوني').replace(/[^\w\u0600-\u06FF_-]+/g, '_');
  pdf.save(`${safeTitle}.pdf`);
}
