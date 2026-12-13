import React from 'react';
import arabicBoldFontUrl from '../assets/fonts/Tajawal-Bold.ttf';
import arabicFontUrl from '../assets/fonts/Tajawal-Regular.ttf';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FinancialReportData } from '../components/Reports/FinancialReport';
import { ReportSummary, reportDate } from '../components/Reports/FinancialReport';

/** Render each physical page separately so Arabic shaping stays native and rows never get sliced. */
export async function exportFinancialReportPDF(report: FinancialReportData) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  // Isolate print layout from legacy global !important theme/compact overrides.
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:absolute;left:-20000px;top:0;width:1280px;height:900px;border:0;';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.srcdoc = '<!doctype html><html lang="ar" dir="rtl"><head></head><body></body></html>';
  const ready = new Promise<void>(resolve => { frame.onload = () => resolve(); });
  document.body.appendChild(frame);
  await ready;
  const printDocument = frame.contentDocument!;
  const css = Array.from(document.styleSheets).flatMap(sheet => {
    try { return Array.from(sheet.cssRules).filter(rule => /financial-report/.test(rule.cssText)).map(rule => rule.cssText); }
    catch { return []; } // External font stylesheets are irrelevant; the report font is local.
  }).join('\n');
  const style = printDocument.createElement('style');
  const fontUrl = new URL(arabicFontUrl, window.location.href).href;
  const boldFontUrl = new URL(arabicBoldFontUrl, window.location.href).href;
  style.textContent = `@font-face { font-family: 'Fund Report Arabic'; src: url("${fontUrl}") format('truetype'); font-weight: 400; } @font-face { font-family: 'Fund Report Arabic'; src: url("${boldFontUrl}") format('truetype'); font-weight: 700; } body { margin: 0; } ${css}`;
  printDocument.head.appendChild(style);
  const host = printDocument.createElement('div');
  printDocument.body.appendChild(host);
  try {
    await Promise.all([printDocument.fonts.load('16px "Fund Report Arabic"'), printDocument.fonts.load('700 16px "Fund Report Arabic"')]);
    await printDocument.fonts.ready;
    const issuedAt = reportDate(new Date().toISOString());
    const createPage = (first: boolean) => {
      const container = printDocument.createElement('div');
      container.innerHTML = renderToStaticMarkup(
        <article className="financial-report-pdf" lang="ar" dir="rtl">
          <header className="financial-report-pdf-header">
            <div className="financial-report-pdf-brand">صندوق عائلة شعيل العنزي</div>
            <h1>{report.title}</h1>
            {report.subtitle && <p>{report.subtitle}</p>}
          </header>
          {first && <ReportSummary metrics={report.metrics} progress={report.progress} />}
          <h2>{report.tableTitle} <span>({report.rows.length})</span></h2>
          {first && report.note && <p style={{ marginBottom: 10 }}>{report.note}</p>}
          <table><colgroup>{report.columns.map(column => <col key={column} style={column === 'الاسم' || column === 'اسم العضو' ? { width: '26%' } : undefined} />)}</colgroup><thead><tr>{report.columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody /></table>
          <footer><span>تاريخ إصدار التقرير: {issuedAt}</span><span className="report-page-number" /></footer>
        </article>
      );
      const page = container.firstElementChild as HTMLElement;
      host.appendChild(page);
      return page;
    };
    const pages: HTMLElement[] = [createPage(true)];
    let page = pages[0];
    let tbody = page.querySelector('tbody')!;
    const fits = () => tbody.getBoundingClientRect().bottom <= page.getBoundingClientRect().top + 727;
    if (!report.rows.length) {
      const row = tbody.insertRow();
      const cell = row.insertCell();
      cell.colSpan = report.columns.length;
      cell.textContent = 'لا توجد سجلات ضمن هذا التقرير';
    }
    for (const values of report.rows) {
      const row = printDocument.createElement('tr');
      for (const value of values) {
        const cell = printDocument.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      }
      tbody.appendChild(row);
      if (!fits()) {
        row.remove();
        page = createPage(false);
        pages.push(page);
        tbody = page.querySelector('tbody')!;
        tbody.appendChild(row);
        if (!fits()) throw new Error('Report row is too tall for one page');
      }
    }
    // Avoid a mostly empty final page containing only one or two records.
    if (pages.length > 1) {
      const lastBody = pages[pages.length - 1].querySelector('tbody')!;
      const previousBody = pages[pages.length - 2].querySelector('tbody')!;
      while (lastBody.rows.length < 3 && previousBody.rows.length > 3) {
        const row = previousBody.lastElementChild!;
        lastBody.insertBefore(row, lastBody.firstChild);
        const lastPage = pages[pages.length - 1];
        if (lastBody.getBoundingClientRect().bottom > lastPage.getBoundingClientRect().top + 727) {
          previousBody.appendChild(row);
          break;
        }
      }
    }
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    pdf.setProperties({ title: report.title, author: 'صندوق عائلة شعيل العنزي' });
    for (let index = 0; index < pages.length; index += 1) {
      pages[index].querySelector('.report-page-number')!.textContent = `صفحة ${index + 1} من ${pages.length}`;
      const canvas = await html2canvas(pages[index], { scale: 2, backgroundColor: '#ffffff', windowWidth: 1280, logging: false });
      if (index) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 297, 210);
      canvas.width = 0;
      canvas.height = 0;
    }
    pdf.save(report.filename);
  } finally {
    frame.remove();
  }
}
