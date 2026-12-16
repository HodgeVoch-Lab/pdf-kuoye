/**
 * PDF 批量扩页脚本
 *
 * 用法:
 *   node --max-old-space-size=8192 --expose-gc batch-expand.js <源目录> <输出目录> [方向] [倍数] [风格]
 *
 * 例:
 *   node --max-old-space-size=8192 --expose-gc batch-expand.js "C:\in" "C:\out" right 1 solid
 *
 * - 支持断点续跑：输出目录里已存在的同名文件会跳过
 * - 逐个小文件处理，每本处理完主动 GC，避免大 PDF 累积占用内存
 */
const fs = require('fs');
const path = require('path');
const PDFLib = require('./lib/pdf-lib.min.js');
const { expandPDF } = require('./expandCore.js');

const SRC_DIR = process.argv[2];
const OUT_DIR = process.argv[3];
const DIR = process.argv[4] || 'right';
const FACTOR = parseFloat(process.argv[5] || '1');
const STYLE = process.argv[6] || 'solid';
const FORCE = process.argv[7] === 'force' || process.env.FORCE === '1';

if (!SRC_DIR || !OUT_DIR) {
  console.error('用法: node batch-expand.js <源目录> <输出目录> [方向] [倍数] [风格]');
  process.exit(1);
}

const log = (...a) => {
  const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  console.log(`[${ts}]`, ...a);
};

const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1024).toFixed(0) + ' KB');
const fmtDur = (ms) => (ms >= 60000 ? Math.floor(ms / 60000) + '分' + Math.round((ms % 60000) / 1000) + '秒' : (ms / 1000).toFixed(1) + '秒');

(async () => {
  if (!fs.existsSync(SRC_DIR)) {
    console.error('源目录不存在:', SRC_DIR);
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 收集所有 PDF（按名称排序，体积从小到大，先跑小的便于尽早发现问题）
  let files = fs.readdirSync(SRC_DIR)
    .filter((f) => /\.pdf$/i.test(f))
    .map((f) => {
      const p = path.join(SRC_DIR, f);
      return { name: f, path: p, size: fs.statSync(p).size };
    })
    .sort((a, b) => a.size - b.size);

  const total = files.length;
  log(`共发现 ${total} 个 PDF，总大小 ${fmtSize(files.reduce((s, f) => s + f.size, 0))}`);
  log(`设置: 方向=${DIR} 倍数=${FACTOR} 风格=${STYLE}`);
  log(`输出到: ${OUT_DIR}`);
  log('');

  const done = [];
  const skipped = [];
  const failed = [];
  const t0 = Date.now();

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const outPath = path.join(OUT_DIR, f.name);
    const idx = `[${i + 1}/${total}]`;

    if (!FORCE && fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
      log(`${idx} 跳过（已存在）: ${f.name}`);
      skipped.push(f.name);
      continue;
    }

    log(`${idx} 处理中 (${fmtSize(f.size)}): ${f.name}`);
    const ft = Date.now();
    try {
      const srcBytes = fs.readFileSync(f.path);
      const outBytes = await expandPDF(PDFLib, srcBytes, {
        dir: DIR,
        factor: FACTOR,
        style: STYLE,
        background: '#FFFFFF',
        patternColor: '#D5DAE1',
        spacing: 5,
      });
      fs.writeFileSync(outPath, outBytes);
      const dur = Date.now() - ft;
      log(`${idx} ✓ 完成 ${fmtSize(outBytes.length)} 用时 ${fmtDur(dur)}`);
      done.push({ name: f.name, size: outBytes.length, dur });
    } catch (e) {
      log(`${idx} ✗ 失败: ${f.name} — ${e && e.message ? e.message : e}`);
      failed.push({ name: f.name, error: e && e.message ? e.message : String(e) });
    }

    // 主动回收内存，避免大 PDF 累积
    if (global.gc) global.gc();
  }

  const totalDur = Date.now() - t0;
  log('');
  log('========== 处理结束 ==========');
  log(`成功 ${done.length} 个 · 跳过 ${skipped.length} 个 · 失败 ${failed.length} 个 · 总用时 ${fmtDur(totalDur)}`);
  if (failed.length) {
    log('失败清单:');
    failed.forEach((x) => log(`  - ${x.name}: ${x.error}`));
  }
  log(`输出目录: ${OUT_DIR}`);
})();
