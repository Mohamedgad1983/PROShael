import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const LEGAL_PDF_ARABIC_FONT_PATH = path.resolve(
  __dirname,
  '../../assets/fonts/NotoNaskhArabic-Regular.ttf',
);

const ARABIC_FONT = 'NotoNaskhArabic';
const LATIN_FONT = 'NotoNaskhArabicLatin';
const MARGIN = 48;
const TOP = 94;
// Keep a generous footer gap. PDFKit may auto-flow text onto a fresh page when
// a baseline approaches its internal bottom boundary; staying above 720 keeps
// every page transition under Flow's control so headers are never skipped.
const BOTTOM = 720;
const COLORS = Object.freeze({
  navy: '#16324A',
  gold: '#B28B42',
  ink: '#1D2935',
  muted: '#657482',
  line: '#D9E1E7',
  pale: '#F6F8FA',
  green: '#276749',
  white: '#FFFFFF',
});

function display(value) {
  if (value === null || value === undefined || value === '') { return '-'; }
  return String(value);
}

function hasArabic(value) {
  return /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/u.test(display(value));
}

// PDFKit/fontkit shapes Arabic glyphs correctly but lays whitespace-delimited
// runs left-to-right. Reverse the run order (never the letters) so the visual
// right-to-left reading order matches the original Arabic sentence.
function pdfText(value) {
  const text = display(value);
  return hasArabic(text) ? text.split(/\s+/u).reverse().join(' ') : text;
}

function renderedLineWidth(doc, value) {
  if (!hasArabic(value)) { return doc.widthOfString(display(value)); }
  const words = pdfText(value).split(/\s+/u);
  return words.reduce((sum, word) => sum + doc.widthOfString(word), 0)
    + (words.length - 1) * (doc.widthOfString(' ') + 1);
}

// PDFKit's right alignment excludes wordSpacing. Position the shaped words
// explicitly so Arabic lines remain inside the requested right edge.
function drawArabicLine(doc, value, x, y, width) {
  doc.text(pdfText(value), x + width - renderedLineWidth(doc, value), y,
    { lineBreak: false, wordSpacing: 1 });
}

// Wrap in logical reading order FIRST. Reversing a complete paragraph before
// PDFKit wraps it puts the last sentence on the first line of an Arabic PDF.
export function wrapLegalPdfLines(doc, value, width) {
  const lines = [];
  for (const paragraph of display(value).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/u)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && renderedLineWidth(doc, candidate) > width) {
        lines.push(line);
        line = word;
      } else { line = candidate; }
    }
    lines.push(line);
  }
  return lines;
}

function setFont(doc, value, size, color = COLORS.ink) {
  return doc
    .font(hasArabic(value) ? ARABIC_FONT : LATIN_FONT)
    .fontSize(size)
    .fillColor(color);
}

function formatDate(value) {
  if (!value) { return '-'; }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? display(value) : new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function formatAmount(amount, currency) {
  const number = Number(amount);
  if (!Number.isFinite(number)) { return '-'; }
  return `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(number)} ${currency || ''}`;
}

function nestedValue(source, fieldPath) {
  return String(fieldPath || '').split('.').filter(Boolean).reduce(
    (value, key) => (value && typeof value === 'object' ? value[key] : undefined),
    source,
  );
}

function drawHeader(doc, instance) {
  const width = doc.page.width - (MARGIN * 2);
  doc.rect(0, 0, doc.page.width, 76).fill(COLORS.navy);
  doc.rect(0, 76, doc.page.width, 3).fill(COLORS.gold);
  doc.font(ARABIC_FONT).fontSize(18).fillColor(COLORS.white).text(
    pdfText('صندوق عائلة شعيل العنزي'),
    MARGIN,
    18,
    { width, align: 'right', lineBreak: false, wordSpacing: 1 },
  );
  doc.font(ARABIC_FONT).fontSize(10).fillColor('#DDE7EE').text(
    pdfText(instance.payload_snapshot?.title_ar || 'وثيقة إلكترونية'),
    MARGIN,
    48,
    { width: width * 0.68, align: 'right', lineBreak: false, wordSpacing: 1 },
  );
  doc.font(LATIN_FONT).fontSize(8).fillColor('#DDE7EE').text(
    display(instance.document_number),
    MARGIN,
    50,
    { width: width * 0.3, align: 'left', lineBreak: false },
  );
}

function drawFooters(doc, _instance) {
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    const width = doc.page.width - (MARGIN * 2);
    const y = doc.page.height - 42;
    doc.moveTo(MARGIN, y - 8).lineTo(doc.page.width - MARGIN, y - 8)
      .lineWidth(0.5).strokeColor(COLORS.line).stroke();
    doc.font(LATIN_FONT).fontSize(7.5).fillColor(COLORS.muted).text(
      pdfText('وثيقة إلكترونية — ترتبط القبولات بالنسخة والبصمة الموضحتين'),
      MARGIN,
      y,
      { width: width * 0.72, align: 'right', lineBreak: false, wordSpacing: 1 },
    );
    doc.font(ARABIC_FONT).fontSize(7.5).fillColor(COLORS.muted).text(
      `${index - range.start + 1} / ${range.count}`,
      MARGIN,
      y,
      { width: width * 0.2, align: 'left', lineBreak: false },
    );
  }
}

class Flow {
  constructor(doc, instance) {
    this.doc = doc;
    this.instance = instance;
    this.y = TOP;
  }

  page() {
    this.doc.addPage();
    drawHeader(this.doc, this.instance);
    this.y = TOP;
  }

  ensure(height) {
    if (this.y + height > BOTTOM) { this.page(); }
  }

  title(text) {
    this.ensure(34);
    const width = this.doc.page.width - (MARGIN * 2);
    this.doc.font(ARABIC_FONT).fontSize(13).fillColor(COLORS.navy).text(
      pdfText(text),
      MARGIN,
      this.y,
      { width, align: 'right', lineBreak: false, wordSpacing: 1 },
    );
    this.doc.moveTo(MARGIN, this.y + 26).lineTo(this.doc.page.width - MARGIN, this.y + 26)
      .lineWidth(0.8).strokeColor(COLORS.gold).stroke();
    this.y += 34;
  }

  paragraph(text) {
    const width = this.doc.page.width - (MARGIN * 2);
    setFont(this.doc, text, 11.5);
    const lines = wrapLegalPdfLines(this.doc, text, width - 28);
    const lineHeight = this.doc.currentLineHeight(true) + 4;
    while (lines.length) {
      this.ensure(lineHeight + 22);
      const count = Math.max(1, Math.floor((BOTTOM - this.y - 22) / lineHeight));
      const chunk = lines.splice(0, count);
      const height = chunk.length * lineHeight + 22;
      this.doc.roundedRect(MARGIN, this.y, width, height, 5).fillAndStroke(COLORS.pale, COLORS.line);
      chunk.forEach((line, index) => {
        setFont(this.doc, line, 11.5);
        const y = this.y + 10 + index * lineHeight;
        if (hasArabic(line)) { drawArabicLine(this.doc, line, MARGIN + 12, y, width - 24); }
        else { this.doc.text(display(line), MARGIN + 12, y, {lineBreak:false}); }
      });
      this.y += height + 8;
    }
  }

  row(label, value) {
    const width = this.doc.page.width - (MARGIN * 2);
    const labelWidth = width * 0.34;
    const valueWidth = width - labelWidth;
    const valueIsArabic = hasArabic(value);
    const valueAlign = valueIsArabic ? 'right' : 'left';
    setFont(this.doc, value, 10.5);
    const valueLines = valueIsArabic ? wrapLegalPdfLines(this.doc, value, valueWidth - 18) : null;
    const valueLineHeight = this.doc.currentLineHeight(true) + 2;
    const valueHeight = valueLines ? valueLines.length * valueLineHeight : this.doc.heightOfString(display(value), {
      width: valueWidth - 18,
      align: valueAlign,
      lineGap: 2,
      wordSpacing: valueIsArabic ? 1 : 0,
    });
    const height = Math.max(34, valueHeight + 16);
    this.ensure(height);
    this.doc.rect(MARGIN, this.y, width, height).strokeColor(COLORS.line).stroke();
    this.doc.moveTo(MARGIN + valueWidth, this.y).lineTo(MARGIN + valueWidth, this.y + height)
      .strokeColor(COLORS.line).stroke();
    this.doc.font(ARABIC_FONT).fontSize(9).fillColor(COLORS.muted).text(
      pdfText(label),
      MARGIN + valueWidth + 9,
      this.y + 9,
      { width: labelWidth - 18, height: height - 18, align: 'right', wordSpacing: 1 },
    );
    setFont(this.doc, value, 10.5);
    if (valueLines) {
      valueLines.forEach((line, index) => drawArabicLine(this.doc, line,
        MARGIN + 9, this.y + 8 + index * valueLineHeight, valueWidth - 18));
    } else { this.doc.text(
      pdfText(value),
      MARGIN + 9,
      this.y + 8,
      {
        width: valueWidth - 18,
        height: height - 16,
        align: valueAlign,
        lineGap: 2,
        wordSpacing: valueIsArabic ? 1 : 0,
      },
    ); }
    this.y += height;
  }
}

function renderTemplateSections(flow, instance) {
  const content = instance.payload_snapshot?.content_json || {};
  const data = instance.payload_snapshot?.data || {};
  const sections = Array.isArray(content.sections) ? content.sections : [];
  for (const section of sections) {
    const paragraphs = section.paragraphs || [];
    const fields = section.fields || [];
    const clauses = section.clauses || [];
    flow.ensure(110);
    flow.title(section.heading_ar || section.title_ar || section.heading || '');
    for (const paragraph of paragraphs) {
      flow.paragraph(paragraph.text_ar || paragraph.text || paragraph);
    }
    for (const field of fields) {
      const fieldPath = field.path || field.key;
      const value = nestedValue(data, fieldPath);
      flow.row(field.label_ar || field.label || field.key, /(?:_date|_at|date_of_birth)$/.test(fieldPath) ? formatDate(value) : value);
    }
    for (const clause of clauses) {
      flow.paragraph(clause.text_ar || clause.text || clause);
    }
  }
  if (sections.length === 0) {
    flow.paragraph('هذا المستند مُنشأ من حزمة قانونية معتمدة محفوظة في الخادم.');
  }
}

function renderParticipants(flow, participants, acceptances) {
  const roles = { beneficiary: 'المستفيد', applicant: 'مقدم الطلب', declarant: 'المقر',
    witness_1: 'الشاهد الأول', witness_2: 'الشاهد الثاني', committee_chair: 'رئيس اللجنة',
    fund_representative: 'ممثل الصندوق', approver: 'المعتمد' };
  const acceptanceByParticipant = new Map(
    (acceptances || []).map((acceptance) => [String(acceptance.participant_id), acceptance]),
  );
  flow.ensure(110);
  flow.title('الأطراف والقبولات الإلكترونية');
  for (const participant of participants || []) {
    const acceptance = acceptanceByParticipant.get(String(participant.id));
    const status = acceptance
      ? `تم القبول إلكترونيًا بتاريخ ${formatDate(acceptance.accepted_at)}`
      : 'بانتظار القبول';
    flow.row(
      `${participant.signing_order}. ${roles[participant.role] || participant.role}`,
      `${display(participant.display_name_snapshot)} — ${status}`,
    );
    if (acceptance) {
      flow.row('إيصال القبول', acceptance.receipt_number);
    }
  }
}

/** Generate deterministic document content except for PDF metadata timestamps. */
export function generateLegalDocumentPdfBuffer(instance) {
  if (!fs.existsSync(LEGAL_PDF_ARABIC_FONT_PATH)) {
    const error = new Error('Bundled Arabic PDF font is missing');
    error.code = 'LEGAL_PDF_FONT_MISSING';
    throw error;
  }
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        autoFirstPage: false,
        bufferPages: true,
        size: 'A4',
        margin: 0,
        info: {
          Title: display(instance.payload_snapshot?.title_ar || instance.document_number),
          Author: 'Al-Shuail Family Fund',
          Subject: 'Versioned electronic legal document',
        },
      });
      const buffers = [];
      doc.on('data', (buffer) => buffers.push(buffer));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', reject);
      doc.registerFont(ARABIC_FONT, LEGAL_PDF_ARABIC_FONT_PATH);
      doc.registerFont(LATIN_FONT, LEGAL_PDF_ARABIC_FONT_PATH);
      doc.on('pageAdded', () => {
        drawHeader(doc, instance);
        doc.x = 0;
        doc.y = TOP;
      });
      const flow = new Flow(doc, instance);
      flow.page();

      flow.title('بيانات الوثيقة');
      flow.row('رقم الوثيقة', instance.document_number);
      flow.row('نوع الوثيقة', instance.payload_snapshot?.title_ar || 'وثيقة إلكترونية');
      flow.row('النسخة', instance.template_version);
      flow.row('تاريخ الإصدار', formatDate(instance.issued_at));
      flow.row('الحالة', { draft:'مسودة',awaiting_acceptance:'بانتظار القبول',fully_accepted:'اكتمل القبول',completed:'مكتملة',superseded:'مستبدلة',voided:'ملغاة' }[instance.status] || instance.status);
      if (instance.amount !== null && instance.amount !== undefined) {
        flow.row('المبلغ رقمًا', formatAmount(instance.amount, instance.currency));
        flow.row('المبلغ كتابةً', instance.amount_words_ar);
      }

      renderTemplateSections(flow, instance);
      renderParticipants(flow, instance.participants, instance.acceptances);
      flow.ensure(150);
      flow.title('بصمة الوثيقة');
      flow.row('SHA-256', instance.document_hash);
      flow.row('بصمة القالب', instance.template_content_hash);
      drawFooters(doc, instance);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

export async function streamLegalDocumentPdf(instance, res) {
  const buffer = await generateLegalDocumentPdfBuffer(instance);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader(
    'Content-Disposition',
    `inline; filename="legal-document-${instance.document_number}.pdf"`,
  );
  res.end(buffer);
}

export default { generateLegalDocumentPdfBuffer, streamLegalDocumentPdf };
