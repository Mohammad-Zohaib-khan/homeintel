import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import multer from 'multer';
import { AppError } from '../utils/AppError.js';
import { documentInput } from './documents.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fields: 6, fieldSize: 640, fileSize: 2 * 1024 * 1024, parts: 8 },
}).single('file');
const metadata = documentInput.omit({ text: true });
let active = 0;
async function extract(bytes) {
  if (active >= 2) throw new AppError(503, 'PDF_BUSY', 'PDF processing is busy. Try again shortly.');
  const worker = new Worker(new URL('./pdfWorker.js', import.meta.url), {
    workerData: new Uint8Array(bytes), resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16 },
    stdout: true, stderr: true, env: {},
  });
  active++;
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(reject, 6000);
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', reject);
    });
  } catch {
    throw AppError.badRequest('Use an unencrypted text PDF with at most 20 pages and 24,000 characters.');
  } finally {
    clearTimeout(timer);
    await worker.terminate();
    active--;
  }
}

export async function pdfInput(req, res) {
  await new Promise((resolve, reject) => upload(req, res, (error) => {
    if (!error) return resolve();
    reject(error.code === 'LIMIT_FILE_SIZE' ? new AppError(413, 'FILE_TOO_LARGE', 'PDF exceeds 2 MiB.') :
      AppError.badRequest('Attach one PDF with its source details.'));
  }));
  const file = req.file;
  if (!file || file.mimetype !== 'application/pdf' || !/\.pdf$/i.test(file.originalname)
    || !/^%PDF-\d\.\d/.test(file.buffer.subarray(0, 8).toString('latin1'))
    || !/%%EOF\s*$/.test(file.buffer.subarray(-1024).toString('latin1'))) {
    throw new AppError(415, 'INVALID_PDF', 'Attach a valid PDF file.');
  }
  const fields = metadata.safeParse({ ...req.body, synthetic: req.body.synthetic === 'true' ? true :
    req.body.synthetic === 'false' ? false : undefined });
  if (!fields.success) throw AppError.badRequest('Check the document source, date and permission fields.');
  const result = documentInput.safeParse({ ...fields.data, text: await extract(file.buffer) });
  if (!result.success) throw AppError.badRequest('Could not extract usable plain text. Try pasting the text instead.');
  return { ...result.data, fileHash: createHash('sha256').update(file.buffer).digest('hex') };
}
