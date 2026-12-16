/**
 * PDF 扩页核心逻辑（UMD 模块，Node 与浏览器通用）
 *
 * 功能：把源 PDF 的每一页在指定方向扩出一段等宽（默认与本页视觉尺寸相同）的空白，
 *       原页面内容保持矢量，居中放置，生成新 PDF。
 *
 * 依赖：pdf-lib（通过参数 PDFLib 传入，避免环境耦合）。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ExpandCore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * 扩页主函数
   * @param {object} PDFLib         pdf-lib 命名空间（含 PDFDocument、degrees 等）
   * @param {ArrayBuffer|Uint8Array} src  源 PDF 数据
   * @param {object} options
   *   - dir:    'lr' | 'left' | 'right' | 'tb' | 'top' | 'bottom'   扩页方向（默认 'lr'）
   *   - factor: number  扩展倍数，1 = 与本页视觉宽/高相同（默认 1）
   *   - background: '#RRGGBB' 空白区底色（默认 '#FFFFFF'）
   *   - style: 'solid' | 'grid' | 'dots' | 'lines'  空白区风格（默认 'solid'）
   *   - patternColor: '#RRGGBB' 图案颜色（网格线/点/横线，默认 '#D5DAE1'）
   *   - spacing: number  图案间距，单位 mm（默认 5）
   * @returns {Promise<Uint8Array>} 生成后的 PDF 字节
   */
  function hexToRgb(hex) {
    const h = (hex || '#FFFFFF').replace('#', '');
    const v = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255 };
  }

  // 在指定矩形区域内绘制网格/点阵/横线图案（只作用于空白条带，不覆盖原页内容）
  function drawPattern(page, rect, style, spacingPt, color) {
    const { x, y, w, h } = rect;
    if (style === 'grid' || style === 'lines') {
      for (let yy = 0; yy <= h + 1e-6; yy += spacingPt) {
        page.drawLine({ start: { x: x, y: y + yy }, end: { x: x + w, y: y + yy }, thickness: 0.5, color });
      }
    }
    if (style === 'grid') {
      for (let xx = 0; xx <= w + 1e-6; xx += spacingPt) {
        page.drawLine({ start: { x: x + xx, y: y }, end: { x: x + xx, y: y + h }, thickness: 0.5, color });
      }
    }
    if (style === 'dots') {
      for (let xx = 0; xx <= w + 1e-6; xx += spacingPt) {
        for (let yy = 0; yy <= h + 1e-6; yy += spacingPt) {
          page.drawEllipse({ x: x + xx, y: y + yy, xScale: 0.9, yScale: 0.9, color });
        }
      }
    }
  }

  async function expandPDF(PDFLib, src, options) {
    const opts = Object.assign({ dir: 'lr', factor: 1, background: '#FFFFFF', style: 'solid', patternColor: '#D5DAE1', spacing: 5 }, options || {});
    const bg = hexToRgb(opts.background);
    const pat = hexToRgb(opts.patternColor);
    // 间距换算 mm→pt，并设下限防止除零/过密
    const spacingPt = Math.max(2, (parseFloat(opts.spacing) || 5)) * 72 / 25.4;

    // 因子校验：负数或 NaN 归一为 0（不扩页）
    const factor = Math.max(0, parseFloat(opts.factor) || 0);

    const srcDoc = await PDFLib.PDFDocument.load(src, { ignoreEncryption: true });
    const outDoc = await PDFLib.PDFDocument.create();
    const pages = srcDoc.getPages();

    // 复用颜色对象（避免每页重复创建）
    const bgColor = PDFLib.rgb(bg.r, bg.g, bg.b);
    const patColor = PDFLib.rgb(pat.r, pat.g, pat.b);

    for (const page of pages) {
      const { width: w, height: h } = page.getSize();
      const r = ((page.getRotation().angle % 360) + 360) % 360; // 0/90/180/270

      // 页面的"视觉尺寸"（考虑 /Rotate 后）
      const swapped = r === 90 || r === 270;
      const visW = swapped ? h : w;
      const visH = swapped ? w : h;

      // 各方向扩出的空白
      let expL = 0, expR = 0, expT = 0, expB = 0;
      if (opts.dir === 'lr' || opts.dir === 'left')   expL = visW * factor;
      if (opts.dir === 'lr' || opts.dir === 'right')  expR = visW * factor;
      if (opts.dir === 'tb' || opts.dir === 'top')    expT = visH * factor;
      if (opts.dir === 'tb' || opts.dir === 'bottom') expB = visH * factor;

      const outW = expL + visW + expR;
      const outH = expT + visH + expB;

      const newPage = outDoc.addPage([outW, outH]);
      const embedded = await outDoc.embedPage(page);

      // /Rotate 为顺时针 r，pdf-lib 的 rotate 为逆时针，故用 (360 - r) 还原
      const rotate = (360 - r) % 360;

      // 计算 (x, y)：使旋转后的视觉内容精确落在 (expL, expT)
      let dx = 0, dy = 0;
      if (r === 90)       { dx = 0;      dy = visH; }
      else if (r === 180) { dx = visW;   dy = visH; }
      else if (r === 270) { dx = visW;   dy = 0;    }

      // 空白区条带（左/右/上/下），先铺底色再叠加图案
      const bands = [];
      if (expL > 0) bands.push({ x: 0, y: 0, w: expL, h: outH });
      if (expR > 0) bands.push({ x: expL + visW, y: 0, w: expR, h: outH });
      if (expB > 0) bands.push({ x: 0, y: 0, w: outW, h: expB });
      if (expT > 0) bands.push({ x: 0, y: expB + visH, w: outW, h: expT });

      for (const band of bands) {
        newPage.drawRectangle({ x: band.x, y: band.y, width: band.w, height: band.h, color: bgColor });
        if (opts.style && opts.style !== 'solid') {
          drawPattern(newPage, band, opts.style, spacingPt, patColor);
        }
      }

      newPage.drawPage(embedded, {
        x: expL + dx,
        y: expB + dy,
        width: w,
        height: h,
        rotate: PDFLib.degrees(rotate),
      });
    }

    return await outDoc.save();
  }

  return { expandPDF: expandPDF };
});
