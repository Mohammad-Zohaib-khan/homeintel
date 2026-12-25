import { parentPort, workerData } from 'node:worker_threads';
import { getDocumentProxy } from 'unpdf';

// Only parse local bytes. Do not render pages, run actions or resolve embedded URLs.
const pdf = await getDocumentProxy(workerData, {
  isEvalSupported: false, useWasm: false, disableFontFace: true, maxImageSize: 1,
  stopAtErrors: true, verbosity: 0, useSystemFonts: false,
});
if (pdf.numPages > 20 || await pdf.hasJSActions() || await pdf.getAttachments()) throw new Error('Unsupported PDF');
const pages = [];
for (let i = 1; i <= pdf.numPages; i++) {
  const page = await pdf.getPage(i);
  const content = await page.getTextContent();
  pages.push(content.items.map(item => item.str).join(' ').replace(/\s+/gu, ' ').trim());
  if (pages.join('\n').length > 24000) throw new Error('Text limit');
  page.cleanup();
}
parentPort.postMessage(pages.join('\n'));
