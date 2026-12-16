// 通过 Electron 启动本文件，从主进程驱动应用窗口并验证真实的保存 IPC。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, dialog } = require('electron');
const lib = require('../lib/pdf-lib.min.js');

const output = path.join(__dirname, 'out', 'repair-electron');
const target = path.join(output, 'saved.pdf');
const report = path.join(output, 'result.json');
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(report, JSON.stringify({ running: true }));
app.setPath('userData', path.join(output, 'profile'));
app.commandLine.appendSwitch('disable-background-timer-throttling');

let saveName;
let cancel = true;
dialog.showSaveDialog = async (_win, options) => {
  saveName = path.basename(options.defaultPath);
  if (cancel) return { canceled: true };
  return { canceled: false, filePath: target };
};

async function waitFor(check, label) {
  const until = Date.now() + 20000;
  do {
    if (await check()) return;
    await delay(100);
  } while (Date.now() < until);
  throw new Error('超时，' + label);
}

async function verify(win) {
  const run = (fn, ...args) => win.webContents.executeJavaScript(
    `(${fn.toString()})(...${JSON.stringify(args)})`
  );
  const click = (selector) => run((selector) => document.querySelector(selector).click(), selector);
  const drop = (name, base64) => run((name, base64) => {
    const data = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], name, { type: 'application/pdf' }));
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, name, base64);

  const doc = await lib.PDFDocument.create();
  for (let i = 0; i < 96; i++) {
    const page = doc.addPage(i === 0 ? [12, 3000] : [300, 200]);
    page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: lib.rgb(1, 0, 0) });
  }
  const fixture = Buffer.from(await doc.save()).toString('base64');
  await drop('测试.pdf', fixture);
  await waitFor(() => run(() => !!document.querySelector('#origThumbs .thumb[data-idx="0"] canvas')), '首页缩略图');
  assert(await run(() => getComputedStyle(document.getElementById('origThumbs')).gridTemplateColumns.split(' ').length > 1));
  assert.equal(await run(() => document.querySelector('#origThumbs canvas').height), 480);

  await run(() => document.querySelector('#origThumbs .thumb[data-idx="92"]').scrollIntoView({ block: 'center' }));
  await waitFor(() => run(() => !!document.querySelector('#origThumbs .thumb[data-idx="92"] canvas')), '末段缩略图');
  assert.equal(await run(() => !!document.querySelector('#origThumbs .thumb[data-idx="0"] canvas')), false);

  await click('[data-dir="right"]');
  await click('[data-style="dots"]');
  assert(await run(() => {
    const button = document.querySelector('aside .settings-actions #genBtn + #downloadBtn');
    return button?.disabled && !document.querySelector('#resultCard #downloadBtn');
  }));
  await click('#genBtn');
  await waitFor(() => run(() => !!document.querySelector('#resultThumbs canvas')), '后台生成和结果预览');
  assert(await run(() => {
    const button = document.getElementById('downloadBtn');
    const rect = button.getBoundingClientRect();
    return !button.disabled && rect.top >= 0 && rect.bottom <= innerHeight;
  }), '显示结果时可直接使用左侧保存按钮');

  await click('[data-dir="left"]');
  assert.equal(await run(() => document.getElementById('downloadBtn').disabled), true);
  assert.match(await run(() => document.getElementById('resultStatus').textContent), /重新生成/);
  await click('[data-dir="right"]');
  assert.equal(await run(() => document.getElementById('downloadBtn').disabled), false);

  await drop('损坏.pdf', Buffer.from('invalid').toString('base64'));
  await waitFor(() => run(() => document.getElementById('toast').textContent.includes('无法读取')), '损坏文件提示');
  assert.equal(await run(() => document.getElementById('fileName').textContent), '测试.pdf');
  assert.equal(await run(() => document.getElementById('downloadBtn').disabled), false);

  fs.writeFileSync(target, 'replacement fixture');
  await click('#downloadBtn');
  await waitFor(() => saveName && run(() => !document.getElementById('downloadBtn').disabled), '取消保存');
  assert.equal(saveName, '测试-扩页.pdf');
  assert.equal(fs.readFileSync(target, 'utf8'), 'replacement fixture');

  cancel = false;
  await click('#downloadBtn');
  await waitFor(() => run(() => document.getElementById('toast').textContent.includes('已保存到')), '保存成功');
  const saved = await lib.PDFDocument.load(fs.readFileSync(target));
  assert.equal(saved.getPageCount(), 96);
  assert.equal(saved.getPage(95).getWidth(), 600);
  assert.equal(fs.readdirSync(output).some((name) => name.startsWith('.pdf-kuoye-')), false);

  assert.equal(await run((base64) => {
    const data = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], '测试.pdf', { type: 'application/pdf' }));
    const input = document.getElementById('fileInput');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
    return input.files.length;
  }, fixture), 0);
  await waitFor(() => run(() => document.querySelector('#resultThumbs').childElementCount === 0), '重新导入同名文件');
  assert.equal(await run(() => document.getElementById('downloadBtn').disabled), true);
}

app.on('browser-window-created', (_event, win) => {
  win.setSize(940, 640);
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', () => {
    verify(win).then(() => {
      fs.writeFileSync(report, JSON.stringify({ ok: true }));
      app.exit(0);
    }).catch((error) => {
      fs.writeFileSync(report, JSON.stringify({ ok: false, error: error.stack }));
      app.exit(1);
    });
  });
});

require('../main.js');
