// 验证新版 expandCore（copyPages 方案）与旧版（embedPage 方案，已验证正确）逐像素一致
const fs = require('fs');
const path = require('path');
const PDFLib = require('../lib/pdf-lib.min.js');
const oldCore = require('./expandCore.old.js');
const newCore = require('../expandCore.js');

const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
const { createCanvas } = require('@napi-rs/canvas');

const OUT = path.join(__dirname, 'out-verify');
fs.mkdirSync(OUT, { recursive: true });

async function makeTestPdf(rotation, w = 300, h = 200) {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([w, h]);
  const font = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);

  // 四个角落不同颜色 + 中心文字，方便判断方向
  page.drawRectangle({ x: 0, y: 0, width: 40, height: 40, color: PDFLib.rgb(1, 0, 0) });        // 左下 红
  page.drawRectangle({ x: w - 40, y: 0, width: 40, height: 40, color: PDFLib.rgb(0, 0.7, 0) }); // 右下 绿
  page.drawRectangle({ x: 0, y: h - 40, width: 40, height: 40, color: PDFLib.rgb(0, 0, 1) });   // 左上 蓝
  page.drawRectangle({ x: w - 40, y: h - 40, width: 40, height: 40, color: PDFLib.rgb(0, 0, 0) }); // 右上 黑
  page.drawText('CENTER', { x: w / 2 - 55, y: h / 2 - 8, size: 22, font, color: PDFLib.rgb(0.5, 0, 0.5) });

  if (rotation) page.setRotation(PDFLib.degrees(rotation));
  return await doc.save();
}

async function renderPage(bytes, pageIndex = 0, scale = 1.5) {
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes).slice(0),
    standardFontDataUrl: path.join(__dirname, '..', 'lib', 'standard_fonts/'),
    cMapUrl: path.join(__dirname, '..', 'lib', 'cmaps/'),
    cMapPacked: true,
  }).promise;
  const page = await doc.getPage(pageIndex + 1);
  const vp = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const w = canvas.width, h = canvas.height;
  await doc.destroy();
  return { data, w, h };
}

function diffPixels(a, b, tol = 12) {
  if (a.w !== b.w || a.h !== b.h) return { ok: false, reason: `尺寸不同 ${a.w}x${a.h} vs ${b.w}x${b.h}` };
  let bad = 0, maxd = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(
      Math.abs(a.data[i] - b.data[i]),
      Math.abs(a.data[i + 1] - b.data[i + 1]),
      Math.abs(a.data[i + 2] - b.data[i + 2])
    );
    if (d > maxd) maxd = d;
    if (d > tol) bad++;
  }
  return { ok: bad === 0, bad, maxd, total: a.w * a.h };
}

(async () => {
  const rotations = [0, 90, 180, 270];
  const dirs = ['lr', 'left', 'right', 'tb', 'top', 'bottom'];
  let pass = 0, fail = 0;
  const failures = [];

  for (const rot of rotations) {
    const src = await makeTestPdf(rot);
    for (const dir of dirs) {
      const opts = { dir, factor: 1, background: '#FFFFFF' };
      const oldBytes = await oldCore.expandPDF(PDFLib, Buffer.from(src), opts);
      const newBytes = await newCore.expandPDF(PDFLib, Buffer.from(src), opts);

      const a = await renderPage(oldBytes);
      const b = await renderPage(newBytes);
      const d = diffPixels(a, b);

      const sizeRatio = (newBytes.length / oldBytes.length).toFixed(2);
      if (d.ok) {
        pass++;
        console.log(`✓ rot=${String(rot).padStart(3)} dir=${dir.padEnd(6)} 尺寸 ${b.w}x${b.h} 一致 | 体积比 新/旧 = ${sizeRatio}`);
      } else {
        fail++;
        failures.push(`rot=${rot} dir=${dir}: ${d.reason || (`${d.bad}/${d.total} 像素不同, maxdiff=${d.maxd}`)}`);
        console.log(`✗ rot=${String(rot).padStart(3)} dir=${dir.padEnd(6)} ${d.reason || (`${d.bad}/${d.total}像素不同 maxdiff=${d.maxd}`)} | 体积比 ${sizeRatio}`);
        // 存图便于排查
        fs.writeFileSync(path.join(OUT, `old_${rot}_${dir}.png`), (await require('@napi-rs/canvas').loadImage(
          (() => { const c = createCanvas(a.w, a.h); const cx = c.getContext('2d'); const id = cx.createImageData(a.w, a.h); id.data.set(a.data); cx.putImageData(id, 0, 0); return c.toBuffer('image/png'); })()
        )).width ? Buffer.alloc(0) : Buffer.alloc(0));
      }
    }
  }

  console.log('');
  console.log(`结果: 通过 ${pass} / ${pass + fail}`);
  if (fail) {
    console.log('失败项:');
    failures.forEach((f) => console.log('  - ' + f));
    process.exitCode = 1;
  }
})();
