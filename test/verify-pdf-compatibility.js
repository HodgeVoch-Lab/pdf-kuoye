'use strict';

// Requires Python with pikepdf and PyMuPDF for strict PDF validation.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const PDFLib = require('../lib/pdf-lib.min.js');
const { expandPDF, normalizeIndirectReferences } = require('../expandCore.js');
const { expandFile } = require('../expand-file.js');

async function fixture(generation) {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([180, 240]);
  page.drawText('Incremental update regression', { x: 12, y: 100 });
  page.drawRectangle({ x: 5, y: 180, width: 75, height: 35, color: PDFLib.rgb(0.2, 0.7, 0.4) });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO/jRZkAAAAASUVORK5CYII=', 'base64');
  const image = await doc.embedPng(png);
  page.drawImage(image, { x: 95, y: 170, width: 40, height: 40 });
  const base = Buffer.from(await doc.save({ useObjectStreams: false }));
  const root = doc.context.trailerInfo.Root;
  const offset = base.length;
  const body = `${root.objectNumber} ${generation} obj\n${doc.context.lookup(root).toString()}\nendobj\n`;
  const xrefOffset = offset + Buffer.byteLength(body);
  const previousXref = Number(base.toString().match(/startxref\s+(\d+)/)[1]);
  const update = `xref\n${root.objectNumber} 1\n${String(offset).padStart(10, '0')} ${String(generation).padStart(5, '0')} n \ntrailer\n<< /Size ${doc.context.largestObjectNumber + 1} /Root ${root.objectNumber} ${generation} R /Prev ${previousXref} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.concat([base, Buffer.from(body + update)]);
}

function verifyReferenceRewrite() {
  const context = PDFLib.PDFContext.create();
  const old = PDFLib.PDFRef.of(85, 0);
  const current = PDFLib.PDFRef.of(85, 1);
  const streamRef = PDFLib.PDFRef.of(90, 1);
  context.assign(old, context.obj({ Old: true }));
  context.assign(current, context.obj({ Pages: [current] }));
  context.assign(streamRef, context.stream('test', { Parent: current }));
  context.trailerInfo.Root = current;
  assert.equal(normalizeIndirectReferences(PDFLib, context), 2);
  const root = context.trailerInfo.Root;
  assert.equal(root.generationNumber, 0);
  assert.notEqual(root.objectNumber, old.objectNumber);
  assert.equal(context.lookup(root).lookup(PDFLib.PDFName.of('Pages')).get(0), root);
  const stream = context.enumerateIndirectObjects().find(([, object]) => object instanceof PDFLib.PDFStream)[1];
  assert.equal(stream.dict.get(PDFLib.PDFName.of('Parent')), root);
  const refs = context.enumerateIndirectObjects().map(([ref]) => ref);
  assert.equal(new Set(refs.map(ref => ref.objectNumber)).size, refs.length);
  assert(refs.every(ref => ref.generationNumber === 0));
}

async function verifyCase(dir, label, generation) {
  const input = path.join(dir, `${label}-input.pdf`);
  const small = path.join(dir, `${label}-small.pdf`);
  const large = path.join(dir, `${label}-large.pdf`);
  const bytes = await fixture(generation);
  fs.writeFileSync(input, bytes);

  // Ensure the test actually exercises a duplicate object number in pdf-lib.
  const loaded = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
  const numbers = new Map();
  for (const [ref] of loaded.context.enumerateIndirectObjects()) {
    const generations = numbers.get(ref.objectNumber) || [];
    generations.push(ref.generationNumber);
    numbers.set(ref.objectNumber, generations);
  }
  if (generation > 0 && ![...numbers.values()].some(values => values.length > 1)) {
    throw new Error('测试样本未包含同号不同版本的对象');
  }

  fs.writeFileSync(small, await expandPDF(PDFLib, bytes, { dir: 'right', factor: 1 }));
  await expandFile(input, large, { dir: 'right', factor: 1 });
  const check = spawnSync('python', [path.join(__dirname, 'check-pdf-compatibility.py'), input, small, large], { encoding: 'utf8' });
  if (check.status !== 0) throw new Error(`${label}: ${check.stderr || check.stdout}`);
  console.log(`${label}: ${check.stdout.trim()}`);
}

async function main() {
  verifyReferenceRewrite();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-kuoye-compat-'));
  try {
    await verifyCase(dir, 'different-generation', 1);
    await verifyCase(dir, 'same-generation', 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
