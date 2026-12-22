/**
 * PDF 扩页核心逻辑（UMD 模块，Node 与浏览器通用）。
 * 在原文档中调整页面框和内容流，保留页面引用、共享资源和矢量内容。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ExpandCore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function readColor(lib, value, fallback) {
    const hex = typeof value === 'string' && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)
      ? value.replace(/^#/, '') : fallback;
    const full = hex.length === 3 ? hex.replace(/./g, (digit) => digit.repeat(2)) : hex;
    const rgb = parseInt(full, 16);
    return lib.rgb(((rgb >> 16) & 255) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255);
  }

  function visibleBox(page) {
    const media = page.getMediaBox();
    const crop = page.getCropBox();
    const x = Math.max(media.x, crop.x);
    const y = Math.max(media.y, crop.y);
    const right = Math.min(media.x + media.width, crop.x + crop.width);
    const top = Math.min(media.y + media.height, crop.y + crop.height);
    if (right <= x || top <= y) return media;
    return { x, y, width: right - x, height: top - y };
  }

  function pageGeometry(page, dir, factor) {
    const original = visibleBox(page);
    const { width: w, height: h } = original;
    const angle = page.getRotation().angle;
    const rotation = angle % 90 === 0 ? ((angle % 360) + 360) % 360 : 0;
    const swapped = rotation === 90 || rotation === 270;
    const visualW = swapped ? h : w;
    const visualH = swapped ? w : h;

    const left = dir === 'lr' || dir === 'left' ? visualW * factor : 0;
    const right = dir === 'lr' || dir === 'right' ? visualW * factor : 0;
    const top = dir === 'tb' || dir === 'top' ? visualH * factor : 0;
    const bottom = dir === 'tb' || dir === 'bottom' ? visualH * factor : 0;

    const outW = left + visualW + right;
    const outH = bottom + visualH + top;
    const width = swapped ? outH : outW;
    const height = swapped ? outW : outH;

    // 把视觉方向的空白尺寸转换到 PDF 未旋转的坐标系。
    const [padL, padR, padB, padT] = {
      0: [left, right, bottom, top],
      90: [top, bottom, left, right],
      180: [right, left, top, bottom],
      270: [bottom, top, right, left],
    }[rotation];

    const bands = [
      { x: 0, y: 0, width: padL, height },
      { x: padL + w, y: 0, width: padR, height },
      { x: 0, y: 0, width, height: padB },
      { x: 0, y: padB + h, width, height: padT },
    ].filter((band) => band.width > 0 && band.height > 0);

    return { original, width, height, bands, swapped, dx: padL - original.x, dy: padB - original.y };
  }

  function patternForPage(lib, page, style, color, spacing, swapped, cache) {
    if (style !== 'grid' && style !== 'dots' && style !== 'lines') return null;

    const ctx = page.doc.context;
    const name = lib.PDFName.of;
    const unit = ctx.lookup(page.node.get(name('UserUnit')));
    const userUnit = unit instanceof lib.PDFNumber && unit.asNumber() > 0 ? unit.asNumber() : 1;
    const step = spacing / userUnit;
    const vertical = style === 'lines' && swapped;
    const key = `${step}:${vertical}`;
    if (!cache.has(key)) {
      // 一个矢量图案单元由 PDF 阅读器重复铺设，页数和纸张大小不会增加绘图指令数。
      const center = step / 2;
      const lineWidth = 0.5 / userUnit;
      const radius = 0.9 / userUnit;
      let ops;
      if (style === 'dots') {
        ops = lib.drawEllipse({
          x: center, y: center, xScale: radius, yScale: radius, color, borderWidth: 0,
        });
      } else {
        ops = [lib.setFillingColor(color)];
        if (!vertical) ops.push(lib.rectangle(0, center - lineWidth / 2, step, lineWidth));
        if (style === 'grid' || vertical) ops.push(lib.rectangle(center - lineWidth / 2, 0, lineWidth, step));
        ops.push(lib.fill());
      }
      const tile = ctx.contentStream(ops, {
        Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1,
        BBox: [0, 0, step, step], XStep: step, YStep: step, Resources: {},
      });
      cache.set(key, ctx.register(tile));
    }

    const patternKey = name('Pattern');
    const resources = page.node.Resources()?.clone() || ctx.obj({});
    const existing = ctx.lookup(resources.get(patternKey));
    const patterns = existing instanceof lib.PDFDict ? existing.clone() : ctx.obj({});
    const patternName = patterns.uniqueKey('ExpandPaper');
    patterns.set(patternName, cache.get(key));
    resources.set(patternKey, patterns);
    page.node.set(name('Resources'), resources);
    return patternName;
  }

  function rewriteContents(lib, page, geometry, background, patternName) {
    const { original, bands, dx, dy } = geometry;
    const ctx = page.doc.context;
    const key = lib.PDFName.of('Contents');
    const rawContents = page.node.get(key);
    const contents = ctx.lookup(rawContents);
    const sourceStreams = contents instanceof lib.PDFArray ? contents.asArray()
      : contents instanceof lib.PDFStream ? [rawContents] : [];
    const streams = [];

    if (bands.length) {
      const backgroundOps = [lib.pushGraphicsState(), lib.setFillingColor(background)];
      for (const band of bands) {
        backgroundOps.push(lib.rectangle(band.x, band.y, band.width, band.height), lib.fill());
      }
      if (patternName) {
        backgroundOps.push(
          lib.PDFOperator.of('cs', [lib.PDFName.of('Pattern')]),
          lib.PDFOperator.of('scn', [patternName])
        );
        for (const band of bands) {
          backgroundOps.push(lib.rectangle(band.x, band.y, band.width, band.height), lib.fill());
        }
      }
      backgroundOps.push(lib.popGraphicsState());
      streams.push(ctx.register(ctx.contentStream(backgroundOps)));
    }

    if (sourceStreams.length) {
      // 在原页面坐标中裁剪内容，避免原先被 CropBox 隐藏的内容覆盖空白区。
      streams.push(ctx.register(ctx.contentStream([
        lib.pushGraphicsState(), lib.translate(dx, dy),
        lib.rectangle(original.x, original.y, original.width, original.height),
        lib.clip(), lib.endPath(),
      ])));
      streams.push(...sourceStreams);
      streams.push(ctx.register(ctx.contentStream([lib.popGraphicsState()])));
    }
    if (streams.length) page.node.set(key, ctx.obj(streams));
  }

  function moveNumber(lib, array, index, delta) {
    if (index >= array.size() || delta === 0) return;
    const value = array.lookup(index);
    if (value instanceof lib.PDFNumber) array.set(index, lib.PDFNumber.of(value.asNumber() + delta));
  }

  function shiftAnnotations(lib, page, dx, dy) {
    if (dx === 0 && dy === 0) return;
    const ctx = page.doc.context;
    const annotations = ctx.lookup(page.node.get(lib.PDFName.of('Annots')));
    if (!(annotations instanceof lib.PDFArray)) return;

    const seen = new WeakSet();
    const shiftCoordinates = (array) => {
      if (!(array instanceof lib.PDFArray) || seen.has(array)) return;
      seen.add(array);
      for (let i = 0; i < array.size(); i++) moveNumber(lib, array, i, i % 2 === 0 ? dx : dy);
    };

    for (const ref of annotations.asArray()) {
      const annotation = ctx.lookup(ref);
      if (!(annotation instanceof lib.PDFDict)) continue;
      for (const key of ['Rect', 'QuadPoints', 'Vertices', 'L', 'CL']) {
        shiftCoordinates(ctx.lookup(annotation.get(lib.PDFName.of(key))));
      }
      const ink = ctx.lookup(annotation.get(lib.PDFName.of('InkList')));
      if (ink instanceof lib.PDFArray) {
        for (const stroke of ink.asArray()) shiftCoordinates(ctx.lookup(stroke));
      }
    }
  }

  function shiftDestinations(lib, doc, offsets) {
    if (!offsets.size) return;
    const seen = new WeakSet();
    // 目录、命名目标和页内 GoTo 都使用同一类显式目标数组。
    // 遍历直接对象，间接引用由文档对象表覆盖，避免沿页面树或书签循环。
    function visit(object) {
      if (!(object instanceof lib.PDFArray || object instanceof lib.PDFDict) || seen.has(object)) return;
      seen.add(object);
      if (object instanceof lib.PDFDict) {
        for (const value of object.values()) visit(value);
        return;
      }

      const offset = object.size() > 1 && offsets.get(object.get(0));
      const type = offset && object.get(1);
      if (type instanceof lib.PDFName) {
        const { dx, dy } = offset;
        switch (type.asString()) {
          case '/XYZ':
            moveNumber(lib, object, 2, dx);
            moveNumber(lib, object, 3, dy);
            break;
          case '/FitH':
          case '/FitBH':
            moveNumber(lib, object, 2, dy);
            break;
          case '/FitV':
          case '/FitBV':
            moveNumber(lib, object, 2, dx);
            break;
          case '/FitR':
            moveNumber(lib, object, 2, dx);
            moveNumber(lib, object, 3, dy);
            moveNumber(lib, object, 4, dx);
            moveNumber(lib, object, 5, dy);
            break;
        }
      }
      for (const value of object.asArray()) visit(value);
    }
    for (const [, object] of doc.context.enumerateIndirectObjects()) visit(object);
  }

  async function expandPDF(PDFLib, src, options = {}) {
    const doc = await PDFLib.PDFDocument.load(src, { updateMetadata: false });
    expandDocument(PDFLib, doc, options);
    await doc.flush();
    normalizeIndirectReferences(PDFLib, doc.context);
    return doc.save({ updateFieldAppearances: false });
  }

  // pdf-lib keeps old and current generations from incremental updates in its
  // object map. An XRef can contain only one entry for each object number, so
  // writing both generations under that number makes /Root and other references
  // ambiguous. Give every nonzero generation a new number and rewrite refs in
  // the parsed object graph without touching any page content or image bytes.
  function normalizeIndirectReferences(lib, context) {
    const objects = context.enumerateIndirectObjects();
    const oldToNew = new Map();
    for (const [ref] of objects) {
      if (ref.generationNumber !== 0) {
        oldToNew.set(ref.toString(), context.nextRef());
      }
    }
    if (oldToNew.size === 0) return 0;

    const seen = new Set();
    function replace(value) {
      if (value instanceof lib.PDFRef) return oldToNew.get(value.toString()) || value;
      if (!value || seen.has(value)) return value;
      if (value instanceof lib.PDFStream) {
        seen.add(value);
        replace(value.dict);
      } else if (value instanceof lib.PDFDict) {
        seen.add(value);
        for (const [key, entry] of value.entries()) {
          const updated = replace(entry);
          if (updated !== entry) value.set(key, updated);
        }
      } else if (value instanceof lib.PDFArray) {
        seen.add(value);
        for (let index = 0; index < value.size(); index++) {
          const entry = value.get(index);
          const updated = replace(entry);
          if (updated !== entry) value.set(index, updated);
        }
      }
      return value;
    }

    for (const [, object] of objects) replace(object);
    for (const [key, value] of Object.entries(context.trailerInfo)) {
      context.trailerInfo[key] = replace(value);
    }
    for (const [ref, object] of objects) {
      const replacement = oldToNew.get(ref.toString());
      if (replacement) {
        context.assign(replacement, object);
        context.delete(ref);
      }
    }
    return oldToNew.size;
  }

  function expandDocument(PDFLib, doc, options = {}) {
    const opts = {
      dir: 'lr', factor: 1, background: '#FFFFFF',
      style: 'solid', patternColor: '#D5DAE1', spacing: 5, ...options,
    };
    const rawFactor = parseFloat(opts.factor);
    const factor = Number.isFinite(rawFactor) && rawFactor >= 0 ? rawFactor : 1;
    const rawSpacing = parseFloat(opts.spacing);
    const spacingPt = (Number.isFinite(rawSpacing) && rawSpacing >= 2 ? rawSpacing : 5) * 72 / 25.4;
    const background = readColor(PDFLib, opts.background, 'FFFFFF');
    const patternColor = readColor(PDFLib, opts.patternColor, 'D5DAE1');

    const pages = doc.getPages();
    if (!pages.length) throw new Error('PDF 中没有可扩展的页面');
    if (factor === 0) return;

    const patternCache = new Map();
    const offsets = new Map();
    for (const [index, page] of pages.entries()) {
      const geometry = pageGeometry(page, opts.dir, factor);
      const { width, height, dx, dy, bands, swapped } = geometry;
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw new Error(`第 ${index + 1} 页的扩页尺寸无效，请检查原页或减小扩展倍数`);
      }

      const pattern = bands.length
        ? patternForPage(PDFLib, page, opts.style, patternColor, spacingPt, swapped, patternCache)
        : null;
      rewriteContents(PDFLib, page, geometry, background, pattern);
      page.setMediaBox(0, 0, width, height);
      page.setCropBox(0, 0, width, height);
      shiftAnnotations(PDFLib, page, dx, dy);
      if (dx !== 0 || dy !== 0) offsets.set(page.ref, { dx, dy });
    }
    shiftDestinations(PDFLib, doc, offsets);
  }

  return { expandPDF, expandDocument, normalizeIndirectReferences };
});
