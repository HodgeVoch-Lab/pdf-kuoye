'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { app, ipcMain, utilityProcess } = require('electron');

const MAX_FILE_BYTES = 1536 * 1024 * 1024;
const MAX_RANGE_BYTES = 1024 * 1024;
const sessions = new WeakMap();

function removeTemporaryPDF(file) {
  if (!file?.tempDir) return;
  for (const [remove, target] of [[fs.unlinkSync, file.path], [fs.rmdirSync, file.tempDir]]) {
    try {
      remove(target);
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('无法清理扩页临时文件', error);
    }
  }
}

function releaseLargePDFs(sender) {
  const session = sessions.get(sender);
  if (!session) return;
  sessions.delete(sender);
  session.job?.child?.kill();
  for (const file of session.files.values()) removeTemporaryPDF(file);
}

function useFile(session, id, outputOnly = false) {
  const file = session.files.get(id);
  if (!file || (outputOnly && !file.tempDir)) throw new Error('该 PDF 已关闭，请重新导入或生成');
  return file;
}

function outputPath(sender, id) {
  const session = sessions.get(sender);
  if (!session) throw new Error('该 PDF 已关闭，请重新生成');
  return useFile(session, id, true).path;
}

function addFile(session, file) {
  const id = randomUUID();
  file.reads = new Set();
  session.files.set(id, file);
  return { id, size: file.size };
}

function handle(channel, action) {
  ipcMain.handle(channel, async (event, ...args) => {
    const sender = event.sender;
    if (sender.isDestroyed() || !event.senderFrame || event.senderFrame !== sender.mainFrame) {
      throw new Error('当前窗口不可用');
    }
    let session = sessions.get(sender);
    if (!session) {
      session = { files: new Map(), job: null };
      sessions.set(sender, session);
    }
    return action(sender, session, ...args);
  });
}

async function readRange(file, begin, end) {
  if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 ||
      end <= begin || end > file.size || end - begin > MAX_RANGE_BYTES) {
    throw new Error('PDF 预览读取范围无效');
  }
  const handle = await fs.promises.open(file.path, 'r');
  try {
    const chunk = Buffer.allocUnsafe(end - begin);
    let offset = 0;
    while (offset < chunk.length) {
      const { bytesRead } = await handle.read(chunk, offset, chunk.length - offset, begin + offset);
      if (!bytesRead) throw new Error('PDF 文件内容已更改，请重新导入');
      offset += bytesRead;
    }
    return chunk;
  } finally {
    await handle.close();
  }
}

function runExpansion(job, source, options) {
  return new Promise((resolve, reject) => {
    const child = job.child = utilityProcess.fork(path.join(__dirname, 'expand-file.js'), [], {
      serviceName: 'PDF 扩页',
    });
    child.once('message', (reply) => {
      if (reply?.ok) resolve();
      else reject(new Error(reply?.error || '后台扩页失败'));
      child.kill();
    });
    child.once('exit', () => reject(new Error('后台扩页进程已退出')));
    child.once('error', (error) => reject(error));
    child.postMessage({ source, output: job.file.path, options });
  });
}

function registerLargePDFHandlers() {
  handle('large-pdf:open', async (sender, session, selectedPath) => {
    if (typeof selectedPath !== 'string' || !path.isAbsolute(selectedPath)) {
      throw new Error('请选择保存在本机的 PDF 文件');
    }
    const stat = await fs.promises.stat(selectedPath);
    if (!stat.isFile() || stat.size < 1 || stat.size > MAX_FILE_BYTES) {
      throw new Error('请选择有效的 PDF 文件，桌面版单个文件上限为 1.5 GB');
    }
    if (sessions.get(sender) !== session) throw new Error('导入窗口已关闭');
    return addFile(session, { path: selectedPath, size: stat.size, modified: stat.mtimeMs });
  });

  handle('large-pdf:read', async (_sender, session, id, begin, end) => {
    const file = useFile(session, id);
    const pending = readRange(file, begin, end);
    file.reads.add(pending);
    try {
      return await pending;
    } finally {
      file.reads.delete(pending);
    }
  });

  handle('large-pdf:expand', async (sender, session, id, options) => {
    if (session.job) throw new Error('已有 PDF 正在扩页');
    const source = useFile(session, id);
    if (source.tempDir) throw new Error('请选择要扩页的原始 PDF');
    const job = { file: null, child: null };
    session.job = job;
    let retained = false;
    try {
      const stat = await fs.promises.stat(source.path);
      if (stat.size !== source.size || stat.mtimeMs !== source.modified) {
        throw new Error('原始 PDF 已更改，请重新导入');
      }
      const tempDir = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'pdf-kuoye-'));
      job.file = { tempDir, path: path.join(tempDir, 'expanded.pdf') };
      if (sessions.get(sender) !== session) throw new Error('生成窗口已关闭');
      await runExpansion(job, source.path, options);
      job.file.size = (await fs.promises.stat(job.file.path)).size;
      if (sessions.get(sender) !== session) throw new Error('生成窗口已关闭');
      const result = addFile(session, job.file);
      retained = true;
      return result;
    } finally {
      session.job = null;
      if (!retained) removeTemporaryPDF(job.file);
    }
  });

  handle('large-pdf:release', async (_sender, session, id) => {
    const file = session.files.get(id);
    if (!file) return;
    session.files.delete(id);
    await Promise.allSettled(file.reads);
    removeTemporaryPDF(file);
  });
}

module.exports = { registerLargePDFHandlers, releaseLargePDFs, outputPath };
