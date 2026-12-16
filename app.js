(function () {
  'use strict';

  const PDFJS = window.pdfjsLib;
  PDFJS.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';

  const $ = (id) => document.getElementById(id);
  const toast = $('toast');
  const desktop = window.desktopApp;

  let toastTimer = null;
  function showToast(msg, isErr) {
    toast.textContent = msg;
    toast.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.className = 'toast'; }, 2600);
  }

  // ---- 状态 ----
  const state = {
    dir: 'lr',
    factor: 1,
    bgColor: '#FFFFFF',
    style: 'solid',
    patternColor: '#D5DAE1',
    spacing: 5,
    source: null,
    srcDoc: null,
    result: null,
    outDoc: null,
    outSettings: '',
    fileName: '',
    origSizes: [], // 原页视觉尺寸（pt），用于设置变化时刷新"原→新"对照
    busy: false,
  };

  const IN_MEMORY_FILE_BYTES = 256 * 1024 * 1024;
  const MAX_DESKTOP_FILE_BYTES = 1536 * 1024 * 1024;
  const RANGE_BYTES = 1024 * 1024;
  // 单文件页数上限（2000 页），避免缩略图渲染拖垮进程
  const MAX_PAGES = 2000;

  const PT_TO_MM = 25.4 / 72;

  // ---- 扩页方向配置 ----
  const DIR_INFO = {
    lr: { hint: '原页居中，左右各扩出空白', blank: ['左', '右'] },
    left: { hint: '原页靠右，左侧扩出空白', blank: ['左'] },
    right: { hint: '原页靠左，右侧扩出空白', blank: ['右'] },
    tb: { hint: '原页居中，上下各扩出空白', blank: ['上', '下'] },
    top: { hint: '原页靠下，上方扩出空白', blank: ['上'] },
    bottom: { hint: '原页靠上，下方扩出空白', blank: ['下'] },
  };

  function renderSchematic() {
    const box = $('schematic');
    const d = state.dir;
    const vertical = d === 'tb' || d === 'top' || d === 'bottom';
    box.style.flexDirection = vertical ? 'column' : 'row';
    box.style.height = vertical ? '88px' : '64px';

    const mkBlank = () => {
      const el = document.createElement('div');
      el.className = 'box blank';
      el.textContent = `空白 ${state.factor}×`;
      el.style.flex = state.factor + ' 1 0';
      return el;
    };
    const mkContent = () => {
      const el = document.createElement('div');
      el.className = 'box content';
      el.textContent = '原页';
      el.style.flex = '1 1 0';
      return el;
    };

    box.innerHTML = '';
    if (state.factor > 0 && ['lr', 'left', 'tb', 'top'].includes(d)) box.appendChild(mkBlank());
    box.appendChild(mkContent());
    if (state.factor > 0 && ['lr', 'right', 'tb', 'bottom'].includes(d)) box.appendChild(mkBlank());

    $('dirHint').textContent = `${DIR_INFO[d].hint} · ${state.factor}×（与本页同宽/高）`;
  }

  // ---- 尺寸计算（用于缩略图说明） ----
  function expandedSize(origW, origH) {
    const f = state.factor;
    let w = origW, h = origH;
    if (state.dir === 'lr') w = origW * (1 + 2 * f);
    else if (state.dir === 'left' || state.dir === 'right') w = origW * (1 + f);
    else if (state.dir === 'tb') h = origH * (1 + 2 * f);
    else if (state.dir === 'top' || state.dir === 'bottom') h = origH * (1 + f);
    return { w, h };
  }
  const fmtMM = (pt) => (pt * PT_TO_MM).toFixed(pt * PT_TO_MM >= 100 ? 0 : 1);

  // 固定卡片高度，再按实际网格列数和滚动位置定位可见页。
  const thumbJobs = new Map();
  const THUMB_MARGIN = 1000;

  function renderThumbs(doc, containerId, showExpanded) {
    const container = $(containerId);
    const fragment = document.createDocumentFragment();
    const cards = [];
    for (let i = 0; i < doc.numPages; i++) {
      const card = document.createElement('div');
      card.className = 'thumb placeholder';
      card.dataset.idx = i;
      const cap = document.createElement('div');
      cap.className = 'cap';
      cap.textContent = `第 ${i + 1} 页`;
      card.appendChild(cap);
      cards.push(card);
      fragment.appendChild(card);
    }
    container.replaceChildren(fragment);
    thumbJobs.set(containerId, {
      doc, cards, showExpanded, wanted: new Set(), rendered: new Set(), failed: new Set(), running: false,
    });
    scheduleThumbs();
    setTimeout(updateVisibleThumbs, 100);
  }

  function visiblePages(container, cards) {
    if (!cards.length || !container.getClientRects().length) return [];
    const { top } = container.getBoundingClientRect();
    const grid = getComputedStyle(container);
    const columns = grid.gridTemplateColumns.split(' ').length;
    const pitch = cards[0].offsetHeight + parseFloat(grid.rowGap);
    const firstRow = Math.max(0, Math.floor((-top - THUMB_MARGIN) / pitch));
    const lastRow = Math.floor((innerHeight - top + THUMB_MARGIN) / pitch);
    const centerRow = Math.floor((innerHeight / 2 - top) / pitch);
    const end = Math.min(cards.length, (lastRow + 1) * columns);
    const pages = [];
    for (let i = firstRow * columns; i < end; i++) pages.push(i);
    return pages.sort((a, b) => (
      Math.abs(Math.floor(a / columns) - centerRow) - Math.abs(Math.floor(b / columns) - centerRow)
    ));
  }

  function updateVisibleThumbs() {
    for (const [id, job] of thumbJobs) {
      job.wanted = new Set(visiblePages($(id), job.cards));
      for (const index of job.rendered) {
        if (job.wanted.has(index)) continue;
        const card = job.cards[index];
        const canvas = card.querySelector('canvas');
        canvas.width = canvas.height = 0;
        canvas.remove();
        card.classList.add('placeholder');
        job.rendered.delete(index);
      }
      if (!job.running) renderWantedPages(id, job);
    }
  }

  let scheduled = false;
  function scheduleThumbs() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      updateVisibleThumbs();
    });
  }
  window.addEventListener('scroll', scheduleThumbs, { passive: true });
  window.addEventListener('resize', scheduleThumbs);

  async function renderWantedPages(id, job) {
    job.running = true;
    try {
      while (thumbJobs.get(id) === job) {
        const next = [...job.wanted].find((i) => !job.rendered.has(i) && !job.failed.has(i));
        if (next === undefined) break;
        await renderThumbPage(id, job, next);
      }
    } finally {
      job.running = false;
    }
  }

  async function renderThumbPage(id, job, i) {
    const card = job.cards[i];
    const current = () => thumbJobs.get(id) === job && job.wanted.has(i);
    let page;
    try {
      page = await job.doc.getPage(i + 1);
      if (!current()) return;
      const original = page.getViewport({ scale: 1 });
      const scale = Math.min(320 / original.width, 480 / original.height);
      const vp = page.getViewport({ scale });
      if (!Number.isFinite(scale) || scale <= 0) throw new Error('无效的页面尺寸');

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(vp.width));
      canvas.height = Math.max(1, Math.ceil(vp.height));
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      if (!current()) {
        canvas.width = canvas.height = 0;
        return;
      }

      const cap = card.querySelector('.cap');
      const w = original.width * page.userUnit;
      const h = original.height * page.userUnit;
      if (job.showExpanded) {
        cap.innerHTML = `第 ${i + 1} 页 · <b>${fmtMM(w)}×${fmtMM(h)} mm</b>`;
      } else {
        state.origSizes[i] = { w, h };
        cap.innerHTML = origCapText(i + 1, w, h);
      }
      card.prepend(canvas);
      card.classList.remove('placeholder');
      job.rendered.add(i);
    } catch (error) {
      if (current()) {
        card.querySelector('.cap').textContent = `第 ${i + 1} 页 · 预览失败`;
        job.failed.add(i);
        console.warn('缩略图渲染失败', error);
      }
    } finally {
      page?.cleanup();
    }
  }

  function origCapText(i, w, h) {
    const s = expandedSize(w, h);
    return `第 ${i} 页 · 原 ${fmtMM(w)}×${fmtMM(h)} → 新 ${fmtMM(s.w)}×${fmtMM(s.h)} mm`;
  }

  function updateOriginalCaps() {
    for (const card of thumbJobs.get('origThumbs')?.cards || []) {
      const i = Number(card.dataset.idx);
      const size = state.origSizes[i];
      if (size) card.querySelector('.cap').innerHTML = origCapText(i + 1, size.w, size.h);
    }
  }

  async function openDoc(file) {
    let task;
    let rangeFailure;
    let input;
    if (file instanceof Uint8Array) {
      // pdf.js 会将传入的缓冲区转移给自己的 worker。
      input = { data: file.slice() };
    } else {
      let rejectRange;
      let aborted = false;
      rangeFailure = new Promise((_resolve, reject) => { rejectRange = reject; });
      const range = new PDFJS.PDFDataRangeTransport(file.size, null);
      range.abort = () => { aborted = true; };
      range.requestDataRange = async (begin, end) => {
        try {
          const bytes = new Uint8Array(end - begin);
          for (let offset = begin; offset < end && !aborted; offset += RANGE_BYTES) {
            const chunk = await desktop.readLargePDF(file.id, offset, Math.min(offset + RANGE_BYTES, end));
            bytes.set(chunk, offset - begin);
          }
          if (!aborted) range.onDataRange(begin, bytes);
        } catch (error) {
          if (!aborted) {
            rejectRange(error);
            if (!task.destroyed) void task.destroy().catch(console.warn);
          }
        }
      };
      input = { range, rangeChunkSize: RANGE_BYTES };
    }
    task = PDFJS.getDocument({
      ...input,
      cMapUrl: 'lib/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'lib/standard_fonts/',
      disableAutoFetch: true,
      disableStream: true,
      isEvalSupported: false,
    });
    try {
      return await (rangeFailure ? Promise.race([task.promise, rangeFailure]) : task.promise);
    } catch (error) {
      if (!task.destroyed) await task.destroy().catch(console.warn);
      throw error;
    }
  }

  function currentSettings() {
    return {
      dir: state.dir, factor: state.factor, background: state.bgColor,
      style: state.style, patternColor: state.patternColor, spacing: state.spacing,
    };
  }

  function syncControls() {
    const stale = !!state.result && state.outSettings !== JSON.stringify(currentSettings());
    $('resultStatus').textContent = stale ? '设置已修改，请重新生成' : '✓ 已生成';
    $('resultStatus').classList.toggle('stale', stale);
    $('downloadBtn').disabled = state.busy || !state.result || stale;
    $('genBtn').disabled = state.busy || !state.srcDoc;
    $('pickBtn').disabled = state.busy;
    $('changeBtn').disabled = state.busy;
  }

  function setBusy(busy) {
    state.busy = busy;
    syncControls();
  }

  function disposePDF(doc, file) {
    if (doc) void doc.destroy().catch(console.warn);
    if (file?.id) void desktop.releaseLargePDF(file.id).catch(console.warn);
  }

  function errorMessage(error) {
    return (error.message || '未知错误').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  }

  async function loadFile(file) {
    if (!file) return;
    if (state.busy) { showToast('正在处理中，请稍候…', true); return; }
    const limit = desktop ? MAX_DESKTOP_FILE_BYTES : IN_MEMORY_FILE_BYTES;
    if (file.size > limit) {
      showToast(desktop ? '文件超过桌面版的 1.5 GB 上限' : '文件超过网页版的 256 MB 上限，请用桌面版打开', true);
      return;
    }

    setBusy(true);
    const useDisk = file.size > IN_MEMORY_FILE_BYTES;
    let candidate;
    let source;
    try {
      source = useDisk ? await desktop.openLargePDF(file) : new Uint8Array(await file.arrayBuffer());
      candidate = await openDoc(source);
      const pageCount = candidate.numPages;
      if (pageCount < 1 || pageCount > MAX_PAGES) {
        showToast(pageCount < 1 ? 'PDF 没有可预览的页面' : `页数过多（${pageCount} 页，上限 ${MAX_PAGES} 页）`, true);
        return;
      }

      const previousSource = state.srcDoc;
      const previousSourceFile = state.source;
      const previousResult = state.outDoc;
      const previousResultFile = state.result;
      state.source = source;
      state.srcDoc = candidate;
      source = null;
      candidate = null;
      state.fileName = file.name;
      state.origSizes = [];
      state.result = state.outDoc = null;
      state.outSettings = '';
      thumbJobs.delete('resultThumbs');
      $('resultThumbs').replaceChildren();
      $('resultCard').style.display = 'none';

      $('fileName').textContent = file.name;
      $('fileName').title = file.name;
      $('pageInfo').textContent = `共 ${pageCount} 页`;
      $('dropZone').style.display = 'none';
      $('layout').classList.add('show');
      renderThumbs(state.srcDoc, 'origThumbs', false);
      disposePDF(previousSource, previousSourceFile);
      disposePDF(previousResult, previousResultFile);
      window.scrollTo({ top: 0, behavior: 'instant' });
    } catch (error) {
      if (error.name === 'PasswordException') {
        showToast('该 PDF 需要密码，请先解除密码保护后重新导入', true);
      } else if (useDisk && error.name !== 'InvalidPDFException') {
        showToast('无法打开大文件，' + errorMessage(error), true);
      } else {
        showToast('无法读取该文件，请确认它是有效的 PDF', true);
      }
    } finally {
      disposePDF(candidate, source);
      setBusy(false);
    }
  }

  async function expandInWorker(bytes, options) {
    const worker = new Worker('expand-worker.js');
    try {
      return await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => {
          if (data.error) reject(new Error(data.error));
          else resolve(data.bytes);
        };
        worker.onerror = (event) => reject(new Error(event.message || '扩页进程意外退出'));
        worker.onmessageerror = () => reject(new Error('无法读取扩页结果'));
        worker.postMessage({ bytes, options });
      });
    } finally {
      worker.terminate();
    }
  }

  async function generate() {
    if (!state.srcDoc || state.busy) return;
    const options = currentSettings();
    setBusy(true);
    const btn = $('genBtn');
    const old = btn.textContent;
    btn.textContent = '生成中…';
    let out;
    let doc;
    try {
      out = state.source.id
        ? await desktop.expandLargePDF(state.source.id, options)
        : await expandInWorker(state.source, options);
      doc = await openDoc(out);

      const previous = state.outDoc;
      const previousFile = state.result;
      state.result = out;
      state.outDoc = doc;
      out = doc = null;
      state.outSettings = JSON.stringify(options);
      $('resultCard').style.display = 'block';
      renderThumbs(state.outDoc, 'resultThumbs', true);
      disposePDF(previous, previousFile);
      $('resultCard').scrollIntoView({ behavior: 'instant', block: 'start' });
      showToast('扩页完成！');
    } catch (error) {
      console.error(error);
      showToast('生成失败，' + errorMessage(error), true);
    } finally {
      disposePDF(doc, out);
      btn.textContent = old;
      setBusy(false);
    }
  }

  async function download() {
    if ($('downloadBtn').disabled) return;
    const name = state.fileName.replace(/\.pdf$/i, '') + '-扩页.pdf';

    // 桌面版：走系统「另存为」对话框
    if (desktop?.savePDF) {
      const btn = $('downloadBtn');
      const old = btn.textContent;
      setBusy(true);
      btn.textContent = '保存中…';
      try {
        const res = await desktop.savePDF(name, state.result.id ? null : state.result, state.result.id);
        if (res && res.ok) {
          showToast('已保存到：' + res.path);
        } else if (res && res.error) {
          showToast('保存失败：' + res.error, true);
        }
        // canceled 时静默返回
      } catch (e) {
        showToast('保存失败：' + (e && e.message ? e.message : '未知错误'), true);
      } finally {
        btn.textContent = old;
        setBusy(false);
      }
      return;
    }

    // 网页版：浏览器下载
    const blob = new Blob([state.result], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---- 事件绑定 ----
  const fileInput = $('fileInput');
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    loadFile(file);
  });

  const dz = $('dropZone');
  dz.addEventListener('click', (event) => {
    if (event.target !== fileInput && !state.busy) fileInput.click();
  });
  document.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = state.busy ? 'none' : 'copy';
    dz.classList.toggle('drag', !state.busy && dz.contains(e.target));
  });
  dz.addEventListener('dragleave', (event) => {
    if (!dz.contains(event.relatedTarget)) dz.classList.remove('drag');
  });
  document.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files[0];
    if (!f) return;
    e.preventDefault();
    dz.classList.remove('drag');
    loadFile(f);
  });

  $('changeBtn').addEventListener('click', () => fileInput.click());

  $('dirGrid').addEventListener('click', (e) => {
    const opt = e.target.closest('.dir-opt');
    if (!opt) return;
    document.querySelectorAll('.dir-opt').forEach((o) => o.classList.remove('active'));
    opt.classList.add('active');
    state.dir = opt.dataset.dir;
    renderSchematic();
    updateOriginalCaps();
    syncControls();
  });

  // 扩展倍数快捷按钮（注意：只作用于 #factorRow 内的 chip，
  // 否则会和"空白区风格"的 chip 互相干扰，把 factor 变成 NaN）
  $('factorRow').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip || chip.dataset.f === undefined) return;
    document.querySelectorAll('#factorRow .chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    state.factor = parseFloat(chip.dataset.f);
    $('factorInput').value = state.factor;
    renderSchematic();
    updateOriginalCaps();
    syncControls();
  });
  $('factorInput').addEventListener('input', () => {
    const value = $('factorInput').valueAsNumber;
    const v = Number.isFinite(value) && value >= 0 ? value : 1;
    state.factor = v;
    document.querySelectorAll('#factorRow .chip').forEach((c) => c.classList.toggle('active', Math.abs(parseFloat(c.dataset.f) - v) < 1e-9));
    renderSchematic();
    updateOriginalCaps();
    syncControls();
  });
  $('factorInput').addEventListener('blur', () => { $('factorInput').value = state.factor; });

  // 纸张底色：预设色板 + 自定义颜色，双向同步
  function syncBgSwatches() {
    const cur = String(state.bgColor || '').toUpperCase();
    let matchedName = null;
    document.querySelectorAll('#bgSwatches .swatch').forEach((s) => {
      const on = String(s.dataset.color).toUpperCase() === cur;
      s.classList.toggle('active', on);
      if (on) matchedName = s.getAttribute('title') || s.dataset.color;
    });
    const hint = $('bgColorHint');
    if (hint) hint.textContent = matchedName ? matchedName : `自定义 ${cur}`;
  }

  $('bgSwatches').addEventListener('click', (e) => {
    const sw = e.target.closest('.swatch');
    if (!sw) return;
    state.bgColor = sw.dataset.color;
    $('bgColor').value = sw.dataset.color;
    syncBgSwatches();
    syncControls();
  });

  $('bgColor').addEventListener('input', (e) => {
    state.bgColor = e.target.value.toUpperCase();
    syncBgSwatches();
    syncControls();
  });

  $('styleRow').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    document.querySelectorAll('#styleRow .chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    state.style = chip.dataset.style;
    $('patternFields').style.display = state.style === 'solid' ? 'none' : 'block';
    syncControls();
  });
  $('patternColor').addEventListener('input', (e) => {
    state.patternColor = e.target.value.toUpperCase();
    syncControls();
  });
  $('spacingInput').addEventListener('input', () => {
    const value = $('spacingInput').valueAsNumber;
    state.spacing = Number.isFinite(value) ? Math.min(50, Math.max(2, value)) : 5;
    syncControls();
  });
  $('spacingInput').addEventListener('blur', () => { $('spacingInput').value = state.spacing; });

  $('genBtn').addEventListener('click', generate);
  $('downloadBtn').addEventListener('click', download);
  $('backBtn').addEventListener('click', () => {
    $('resultCard').style.display = 'none';
    window.scrollTo({ top: 0, behavior: 'instant' });
    scheduleThumbs();
  });

  // 桌面版用系统「另存为」，按钮文案相应调整
  if (desktop?.savePDF) {
    $('downloadBtn').textContent = '💾 保存扩页后的 PDF';
  }

  renderSchematic();
  syncBgSwatches();
  syncControls();
})();
