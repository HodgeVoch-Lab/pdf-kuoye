const assert = require('node:assert/strict');
const { createCanvas, DOMMatrix, Path2D } = require('@napi-rs/canvas');
globalThis.DOMMatrix ??= DOMMatrix;
globalThis.Path2D ??= Path2D;
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
const lib = require('../lib/pdf-lib.min.js');
const { expandPDF } = require('../expandCore.js');
const name = lib.PDFName.of;

const canvasFactory = {
  create(width, height) {
    const canvas = createCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  },
  reset({ canvas }, width, height) {
    canvas.width = width;
    canvas.height = height;
  },
  destroy({ canvas }) {
    canvas.width = canvas.height = 0;
  },
};

async function render(bytes, index, scale = 1) {
  const doc = await pdfjs.getDocument({
    data: bytes.slice(), isEvalSupported: false, canvasFactory,
  }).promise;
  try {
    const page = await doc.getPage(index + 1);
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    await page.render({ canvasContext: context, viewport }).promise;
    return context;
  } finally {
    await doc.destroy();
  }
}

function pixel(context, x, y) {
  return [...context.getImageData(x, y, 1, 1).data];
}

async function verifyCropAndNavigation() {
  const doc = await lib.PDFDocument.create();
  doc.setTitle('Retained title');
  const page = doc.addPage([300, 200]);
  const target = doc.addPage([300, 200]);
  page.setMediaBox(50, 70, 300, 200);
  page.setCropBox(100, 100, 180, 100);
  page.drawRectangle({ x: 50, y: 70, width: 300, height: 200, color: lib.rgb(1, 0, 0) });
  const originalContent = page.node.Contents().get(0);

  const rect = doc.context.register(doc.context.obj([120, 120, 150, 150]));
  page.node.addAnnot(doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: rect, Dest: [target.ref, 'XYZ', 30, 40, null],
  })));
  doc.catalog.set(name('Dests'), doc.context.obj({ Example: [page.ref, 'FitR', 120, 130, 150, 180] }));
  const outline = doc.context.obj({ Type: 'Outlines', Count: 1 });
  const outlineRef = doc.context.register(outline);
  const item = doc.context.register(doc.context.obj({
    Title: lib.PDFHexString.fromText('Chapter 2'), Parent: outlineRef,
    A: { S: 'GoTo', D: [target.ref, 'FitV', 40] },
  }));
  outline.set(name('First'), item);
  outline.set(name('Last'), item);
  doc.catalog.set(name('Outlines'), outlineRef);

  const bytes = await expandPDF(lib, await doc.save(), { dir: 'left', background: '#FFFF00' });
  const result = await lib.PDFDocument.load(bytes);
  const resultPage = result.getPage(0);
  assert.equal(result.getTitle(), 'Retained title');
  assert.deepEqual(resultPage.getCropBox(), { x: 0, y: 0, width: 360, height: 100 });
  assert(resultPage.node.Contents().asArray().some((ref) => ref === originalContent));

  const link = resultPage.node.Annots().lookup(0);
  assert.equal(String(link.lookup(name('Rect'))), '[ 200 20 230 50 ]');
  assert.equal(link.lookup(name('Dest')).get(0), result.getPage(1).ref);
  assert.equal(String(link.lookup(name('Dest')).get(2)), '330');
  assert.equal(String(result.catalog.lookup(name('Dests')).get(name('Example'))), `[ ${resultPage.ref} /FitR 200 30 230 80 ]`);
  const bookmark = result.catalog.lookup(name('Outlines')).lookup(name('First'));
  assert.equal(String(bookmark.lookup(name('A')).get(name('D'))), `[ ${result.getPage(1).ref} /FitV 340 ]`);

  const canvas = await render(bytes, 0);
  assert.deepEqual(pixel(canvas, 175, 50), [255, 255, 0, 255]);
  assert.deepEqual(pixel(canvas, 185, 50), [255, 0, 0, 255]);
}

async function verifyPatterns() {
  const doc = await lib.PDFDocument.create();
  for (const angle of [0, 90, 180, 270]) {
    doc.addPage([100, 100]).setRotation(lib.degrees(angle));
  }
  const bytes = await doc.save();
  for (const style of ['lines', 'grid', 'dots']) {
    const expanded = await expandPDF(lib, bytes, {
      dir: 'right', style, spacing: 5, patternColor: '#000', background: '#FFC',
    });
    for (let index = 0; index < 4; index++) {
      const ctx = await render(expanded, index, 2);
      assert.deepEqual(pixel(ctx, 180, 100), [255, 255, 255, 255]);
      const { data } = ctx.getImageData(205, 5, 190, 190);
      const columns = new Array(190).fill(0);
      let darkestRow = 0;
      let total = 0;
      for (let row = 0; row < 190; row++) {
        let count = 0;
        for (let column = 0; column < 190; column++) {
          if (data[(row * 190 + column) * 4] >= 205) continue;
          count++;
          columns[column]++;
        }
        total += count;
        darkestRow = Math.max(darkestRow, count);
      }
      assert(total > 50 && total < 18000, `${style} visible on rotated page ${index}`);
      if (style === 'lines') {
        assert(darkestRow > 150 && Math.max(...columns) < 50, `lines stay horizontal at ${index * 90}°`);
      }
    }
  }
}

(async () => {
  await verifyCropAndNavigation();
  await verifyPatterns();
  console.log('CropBox 渲染、矢量流、注释、书签/跳转、旋转纸张图案全部通过');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
