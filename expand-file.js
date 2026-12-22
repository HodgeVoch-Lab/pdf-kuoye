'use strict';

const fs = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const PDFLib = require('./lib/pdf-lib.min.js');
const { expandDocument, normalizeIndirectReferences } = require('./expandCore.js');

function objectBytes(object) {
  const bytes = Buffer.alloc(object.sizeInBytes());
  const written = object.copyBytesInto(bytes, 0);
  if (written !== bytes.length) throw new Error('PDF 对象写入长度不正确');
  return bytes;
}

function* pdfChunks(plan) {
  yield objectBytes(plan.header);
  yield '\n\n';
  for (const [ref, object] of plan.indirectObjects) {
    yield `${ref.objectNumber} ${ref.generationNumber} obj\n`;
    if (object instanceof PDFLib.PDFStream) {
      // Offset calculation is provided by pdf-lib. Write stream payloads directly
      // from their backing buffers instead of allocating a full-size output array.
      yield objectBytes(object.dict);
      yield '\nstream\n';
      const contents = object.getContents();
      const chunkSize = 8 * 1024 * 1024;
      for (let begin = 0; begin < contents.length; begin += chunkSize) {
        yield contents.subarray(begin, begin + chunkSize);
      }
      yield '\nendstream';
    } else {
      yield objectBytes(object);
    }
    yield '\nendobj\n\n';
  }
  yield objectBytes(plan.trailer);
}

async function expandFile(source, output, options) {
  // With a Node Buffer, pdf-lib's raw source streams use Buffer.slice views,
  // so parsed images and attachments share the input allocation.
  const bytes = await fs.promises.readFile(source);
  const doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
  expandDocument(PDFLib, doc, options);
  await doc.flush();
  normalizeIndirectReferences(PDFLib, doc.context);

  const plan = await PDFLib.PDFStreamWriter.forContext(doc.context, 50).computeBufferSize();
  const target = fs.createWriteStream(output, { flags: 'wx' });
  await pipeline(Readable.from(pdfChunks(plan), { objectMode: false }), target);
  if (target.bytesWritten !== plan.size) throw new Error('生成文件的写入长度不正确');
}

if (process.parentPort) {
  process.parentPort.once('message', async ({ data: { source, output, options } }) => {
    try {
      await expandFile(source, output, options);
      process.parentPort.postMessage({ ok: true });
    } catch (error) {
      const message = error.name === 'EncryptedPDFError' ? '请先解除 PDF 的加密保护' : error.message;
      process.parentPort.postMessage({ error: message });
    }
  });
}

module.exports = { expandFile };
