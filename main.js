const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { randomUUID } = require('crypto');
const { registerLargePDFHandlers, releaseLargePDFs, outputPath } = require('./large-pdf.js');

// 缩略图由 pdf.js 用 CPU 2D 画布绘制，不需要 GPU；
// 关闭硬件加速可规避部分显卡驱动/GPU 进程异常导致页面渲染卡住的问题。
app.disableHardwareAcceleration();

// 单实例：避免重复打开多个窗口
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

// 限制通过 IPC 传输的内容。大文件由主进程直接从临时文件复制。
const MAX_SAVE_BYTES = 512 * 1024 * 1024;

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 920,
    minHeight: 620,
    title: 'PDF扩页神器',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#f4f5f7',
    show: false, // 先隐藏，等 ready-to-show 再显示，避免白屏闪烁
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true, // 渲染进程沙箱，提升安全性
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  // 页面就绪后再显示，避免白屏
  win.once('ready-to-show', () => win.show());

  win.loadFile(path.join(__dirname, 'index.html'));
  const contents = win.webContents;
  contents.once('destroyed', () => releaseLargePDFs(contents));

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  // 渲染进程崩溃时提示并优雅恢复
  win.webContents.on('render-process-gone', (e, details) => {
    releaseLargePDFs(contents);
    console.error('[main] 渲染进程异常退出:', details.reason);
    if (details.reason !== 'clean-exit') {
      dialog.showMessageBox(win, {
        type: 'warning',
        title: '提示',
        message: '页面意外退出，正在重新加载…',
      }).finally(() => {
        if (!win.isDestroyed()) win.reload();
      });
    }
  });
}

app.whenReady().then(() => {
  registerLargePDFHandlers();
  // 保存 PDF：弹系统「另存为」对话框，由主进程写盘
  ipcMain.handle('save-pdf', async (event, { defaultName, bytes, fileId } = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender);

    if (!win || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, error: '保存窗口不可用' };
    }
    if (!fileId && (!(bytes instanceof Uint8Array) || bytes.byteLength === 0)) {
      return { ok: false, error: '数据为空' };
    }
    if (!fileId && bytes.byteLength > MAX_SAVE_BYTES) {
      return { ok: false, error: '文件过大，无法保存' };
    }

    // 文件名去掉 Windows 非法字符，并补 .pdf 后缀
    let suggested = String(defaultName || 'output.pdf').replace(/[\\/:*?"<>|]/g, '_');
    if (!/\.pdf$/i.test(suggested)) suggested += '.pdf';

    let stagedPath;
    let stagedFile;
    try {
      const diskSource = fileId ? outputPath(event.sender, fileId) : null;
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: '保存扩页后的 PDF',
        defaultPath: path.join(app.getPath('downloads'), suggested),
        filters: [{ name: 'PDF 文件', extensions: ['pdf'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };

      // 先写同目录临时文件，写入失败时保留用户原有的目标文件。
      const candidate = path.join(path.dirname(filePath), '.pdf-kuoye-' + randomUUID() + '.tmp');
      stagedFile = await fs.promises.open(candidate, 'wx');
      stagedPath = candidate;
      if (!diskSource) await stagedFile.writeFile(bytes);
      await stagedFile.close();
      stagedFile = null;
      if (diskSource) await fs.promises.copyFile(diskSource, stagedPath);
      await fs.promises.rename(stagedPath, filePath);
      stagedPath = null;
      return { ok: true, path: filePath };
    } catch (err) {
      console.error('[save-pdf] 写入失败:', err);
      return { ok: false, error: err.message };
    } finally {
      if (stagedFile) await stagedFile.close().catch(console.warn);
      if (stagedPath) await fs.promises.unlink(stagedPath).catch(console.warn);
    }
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 进程级兜底：捕获未处理的 promise 拒绝，避免静默崩溃
process.on('uncaughtException', (err) => {
  console.error('[main] 未捕获异常:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[main] 未处理的 Promise 拒绝:', reason);
});
