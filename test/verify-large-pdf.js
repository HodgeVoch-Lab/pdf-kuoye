// Run with Electron. Fixture and results live under test/out/large-pdf.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { app, dialog } = require('electron');

const folder = path.join(__dirname, 'out', 'large-pdf');
const source = path.join(folder, '原始大文件.pdf');
const destination = path.join(folder, '扩页结果.pdf');
const temp = path.join(folder, 'temp');
const report = path.join(folder, 'result.json');
const pageCount = 88;
const oneGiB = 1024 ** 3;

function makeScanFixture() {
  const fd = fs.openSync(source, 'w');
  const offsets = [0];
  let position = 0;
  const write = (data) => {
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data, 'ascii');
    let offset = 0;
    while (offset < buffer.length) offset += fs.writeSync(fd, buffer, offset, buffer.length - offset);
    position += buffer.length;
  };
  const object = (id, ...parts) => {
    offsets[id] = position;
    write(`${id} 0 obj\n`);
    for (const part of parts) write(part);
    write('\nendobj\n');
  };

  try {
    write('%PDF-1.7\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    const kids = Array.from({ length: pageCount }, (_, i) => `${3 + i * 3} 0 R`).join(' ');
    object(2, `<< /Type /Pages /Count ${pageCount} /Kids [${kids}] >>`);
    const width = 2048;
    const height = 2000;
    const pixels = Buffer.alloc(width * height * 3, 174);
    const commands = 'q 300 0 0 200 0 0 cm /Scan Do Q';
    for (let i = 0; i < pageCount; i++) {
      const id = 3 + i * 3;
      pixels[0] = i;
      object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /XObject << /Scan ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
      object(id + 1, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`, pixels, '\nendstream');
      object(id + 2, `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`);
    }
    const xref = position;
    write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for (const offset of offsets.slice(1)) write(`${String(offset).padStart(10, '0')} 00000 n \n`);
    write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  } finally {
    fs.closeSync(fd);
  }
}

async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const data of fs.createReadStream(file, { highWaterMark: 1024 ** 2 })) hash.update(data);
  return hash.digest('hex');
}

async function verify(win) {
  const sender = win.webContents;
  const run = (fn) => sender.executeJavaScript(`(${fn.toString()})()`);
  async function selectFile(file) {
    sender.debugger.attach('1.3');
    try {
      const { root } = await sender.debugger.sendCommand('DOM.getDocument');
      const { nodeId } = await sender.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '#fileInput' });
      await sender.debugger.sendCommand('DOM.setFileInputFiles', { files: [file], nodeId });
    } finally {
      sender.debugger.detach();
    }
  }
  const waitFor = async (fn, label) => {
    const end = Date.now() + 60000;
    while (Date.now() < end) {
      if (await run(fn)) return;
      await delay(100);
    }
    const toast = await run(() => document.getElementById('toast').textContent);
    throw new Error(`${label}超时。界面提示 ${toast}`);
  };

  const sourceBytes = fs.statSync(source).size;
  assert(sourceBytes > oneGiB);
  const before = await hashFile(source);
  await selectFile(source);
  await waitFor(() => !!document.querySelector('#origThumbs canvas'), '导入并渲染大文件');
  assert.equal(await run(() => document.querySelector('#pageInfo').textContent), `共 ${pageCount} 页`);
  await run(() => {
    document.querySelector('[data-dir=right]').click();
    document.querySelector('[data-style=grid]').click();
    document.querySelector('#genBtn').click();
  });
  await waitFor(() => !!document.querySelector('#resultThumbs canvas'), '生成并渲染大文件');
  assert.match(await run(() => document.querySelector('#resultThumbs canvas').nextElementSibling.textContent), /212×70\.6 mm/);
  await run(() => document.querySelector('#downloadBtn').click());
  await waitFor(() => document.querySelector('#toast').textContent.includes('已保存到'), '写入大文件');
  const outputBytes = fs.statSync(destination).size;
  assert(outputBytes > oneGiB);
  assert.equal(await hashFile(source), before);
  const lib = require('../lib/pdf-lib.min.js');
  const small = await lib.PDFDocument.create();
  small.addPage();
  const next = path.join(folder, 'empty-page.pdf');
  fs.writeFileSync(next, await small.save());
  await selectFile(next);
  await waitFor(() => document.querySelector('#fileName').textContent === 'empty-page.pdf', '切换文件');
  for (let i = 0; i < 40 && fs.readdirSync(temp).length; i++) await delay(100);
  assert.deepEqual(fs.readdirSync(temp), [], '切换文档后清理临时结果');
  return { sourceBytes, outputBytes, pageCount, sourceUnchanged: true };
}

fs.mkdirSync(temp, { recursive: true });
fs.writeFileSync(report, JSON.stringify({ running: true }));
makeScanFixture();
app.setPath('userData', path.join(folder, 'profile'));
app.setPath('temp', temp);
app.commandLine.appendSwitch('disable-background-timer-throttling');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });

app.on('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', () => {
    verify(win).then((data) => {
      fs.writeFileSync(report, JSON.stringify({ ok: true, ...data }));
      app.exit(0);
    }).catch((error) => {
      fs.writeFileSync(report, JSON.stringify({ ok: false, error: error.stack }));
      app.exit(1);
    });
  });
});

require('../main.js');
