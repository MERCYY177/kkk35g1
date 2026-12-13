(function (global) {
  'use strict';

  var format = global.XiaoshuImageFormat;
  var core = global.XiaoshuMediaCore;
  var MAX_SOURCE_BYTES = 16 * 1024 * 1024;
  var MIME_EXTENSION = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

  function makeError(message, code, cause) {
    var error = new Error(message);
    error.name = 'XiaoshuUserImageError';
    error.code = code || 'IMAGE_PIPELINE_FAILED';
    if (cause) error.cause = cause;
    return error;
  }

  function byteLength(value) {
    if (format && typeof format.byteLength === 'function') return format.byteLength(value);
    var match = String(value || '').match(/^data:[^,]*;base64,([\s\S]*)$/i);
    if (!match) return 0;
    var payload = match[1].replace(/\s/g, ''), padding = payload.endsWith('==') ? 2 : (payload.endsWith('=') ? 1 : 0);
    return Math.max(0, Math.floor(payload.length * 3 / 4) - padding);
  }

  function readAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(makeError('图片读取失败，请重新选择图片', 'IMAGE_READ_FAILED', reader.error)); };
      reader.onabort = function () { reject(makeError('图片读取已取消', 'IMAGE_READ_ABORTED')); };
      try { reader.readAsDataURL(file); } catch (error) { reject(makeError('图片读取失败，请重新选择图片', 'IMAGE_READ_FAILED', error)); }
    });
  }

  function decodeImage(source) {
    return new Promise(function (resolve, reject) {
      var image = new Image();
      image.onload = function () {
        var width = Number(image.naturalWidth || image.width || 0), height = Number(image.naturalHeight || image.height || 0);
        if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height)) {
          reject(makeError('图片尺寸无法识别', 'IMAGE_DIMENSIONS_INVALID'));
          return;
        }
        resolve(image);
      };
      image.onerror = function () { reject(makeError('图片文件无法解码，可能已损坏或格式不受支持', 'IMAGE_DECODE_FAILED')); };
      image.src = source;
    });
  }

  function sampleImage(image) {
    var canvas = document.createElement('canvas');
    canvas.width = 24; canvas.height = 24;
    var context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw makeError('图片校验失败：无法读取像素', 'IMAGE_PIXEL_CHECK_FAILED');
    context.drawImage(image, 0, 0, 24, 24);
    return context.getImageData(0, 0, 24, 24).data;
  }

  function visuallyEquivalent(sourceImage, outputImage) {
    var source = sampleImage(sourceImage), output = sampleImage(outputImage);
    var total = 0, count = 0, sourceLight = 0, outputLight = 0;
    for (var i = 0; i < source.length; i += 4) {
      if (source[i + 3] < 8 && output[i + 3] < 8) continue;
      var sr = source[i], sg = source[i + 1], sb = source[i + 2];
      var or = output[i], og = output[i + 1], ob = output[i + 2];
      total += Math.abs(sr - or) + Math.abs(sg - og) + Math.abs(sb - ob);
      sourceLight += sr + sg + sb;
      outputLight += or + og + ob;
      count++;
    }
    if (!count) return false;
    var averageDifference = total / (count * 3);
    var sourceMean = sourceLight / (count * 3), outputMean = outputLight / (count * 3);
    // A corrupt/black Canvas export must never replace a visibly different source.
    if (sourceMean > 36 && outputMean < 8) return false;
    if (sourceMean < 8 && outputMean > 36) return false;
    return averageDifference <= 88;
  }

  function toDataUrl(canvas, mime, quality) {
    var result = canvas.toDataURL(mime, quality);
    if (!/^data:image\/(?:jpeg|webp|png);base64,/i.test(String(result || ''))) {
      throw makeError('图片处理器生成了无效图片', 'IMAGE_ENCODE_FAILED');
    }
    return result;
  }

  function detectAnimation(dataUrl) {
    try {
      var payload = String(dataUrl || '').split(',')[1] || '';
      var binary = atob(payload.slice(0, 90000));
      if (binary.slice(0, 6) === 'GIF87a' || binary.slice(0, 6) === 'GIF89a') return true;
      if (binary.slice(0, 4) === 'RIFF' && binary.slice(8, 12) === 'WEBP') {
        for (var w = 12; w + 8 <= binary.length;) {
          var chunk = binary.slice(w, w + 4);
          if (chunk === 'ANIM' || chunk === 'ANMF') return true;
          var size = (binary.charCodeAt(w + 4) | (binary.charCodeAt(w + 5) << 8) | (binary.charCodeAt(w + 6) << 16) | (binary.charCodeAt(w + 7) << 24)) >>> 0;
          var next = w + 8 + size + (size & 1);
          if (next <= w || next > binary.length) break;
          w = next;
        }
      }
      if (binary.slice(0, 8) === '\x89PNG\r\n\x1a\n') {
        for (var p = 8; p + 12 <= binary.length;) {
          var length = (binary.charCodeAt(p) * 16777216 + (binary.charCodeAt(p + 1) << 16) + (binary.charCodeAt(p + 2) << 8) + binary.charCodeAt(p + 3)) >>> 0;
          if (binary.slice(p + 4, p + 8) === 'acTL') return true;
          var nextP = p + 12 + length;
          if (!length || nextP <= p || nextP > binary.length) break;
          p = nextP;
        }
      }
    } catch (_error) {}
    return false;
  }

  function validateDataUrl(dataUrl, options) {
    options = options || {};
    dataUrl = String(dataUrl || '');
    if (!/^data:image\/(?:jpeg|png|gif|webp|avif|bmp);base64,/i.test(dataUrl)) {
      return Promise.reject(makeError('保存的图片数据无效', 'IMAGE_DATA_INVALID'));
    }
    var bytes = byteLength(dataUrl), maxBytes = Number(options.maxBytes) || 3 * 1024 * 1024;
    if (!bytes || bytes > maxBytes) return Promise.reject(makeError('图片数据为空或超过存储限制', 'IMAGE_OUTPUT_TOO_LARGE'));
    return decodeImage(dataUrl).then(function (image) {
      return { dataUrl: dataUrl, bytes: bytes, mime: (dataUrl.match(/^data:(image\/[a-z0-9.+-]+)/i) || [])[1] || '', animated: detectAnimation(dataUrl), width: Number(image.naturalWidth || image.width), height: Number(image.naturalHeight || image.height) };
    });
  }

  function optionsFor(kind, options) {
    options = options || {};
    if (kind === 'avatar') return {
      maxBytes: Number(options.maxBytes) || 256 * 1024,
      maxDimension: Number(options.maxDimension) || 640,
      animatedMaxBytes: Number(options.animatedMaxBytes) || 256 * 1024,
      outputMime: 'image/webp', quality: [0.90, 0.86, 0.82, 0.78, 0.72, 0.66]
    };
    return {
      maxBytes: Number(options.maxBytes) || 2600 * 1024,
      maxDimension: Number(options.maxDimension) || 2200,
      animatedMaxBytes: Number(options.animatedMaxBytes) || 2600 * 1024,
      outputMime: 'image/webp', quality: [0.91, 0.87, 0.83, 0.79, 0.74, 0.68]
    };
  }

  async function prepareDataUrl(source, kind, options) {
    options = options || {};
    kind = kind === 'avatar' ? 'avatar' : 'wallpaper';
    source = String(source || '');
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(source)) throw makeError('图片数据无效，请重新选择图片', 'IMAGE_DATA_INVALID');
    var sourceBytes = byteLength(source), cfg = optionsFor(kind, options);
    if (!sourceBytes || sourceBytes > MAX_SOURCE_BYTES) throw makeError('原图为空或超过 16MB，请先缩小图片再上传', 'IMAGE_SOURCE_TOO_LARGE');

    var info = { mime: (source.match(/^data:(image\/[a-z0-9.+-]+)/i) || [])[1] || '', animated: false, isJpeg: false };
    var image = await decodeImage(source);
    var width = Number(image.naturalWidth || image.width), height = Number(image.naturalHeight || image.height);
    if (width > 30000 || height > 30000 || width * height > 180000000) throw makeError('图片分辨率过大，手机无法安全处理', 'IMAGE_DIMENSIONS_TOO_LARGE');

    // Preserve animation: never flatten GIF/APNG/animated WebP into a still frame.
    if (info.mime === 'image/gif' || info.mime === 'image/apng' || detectAnimation(source)) info.animated = true;
    info.animated = info.animated || !!options.animated;
    if (info.animated) {
      if (sourceBytes > cfg.animatedMaxBytes) throw makeError('这是动态图片，文件太大。请换一张较小的 GIF/APNG，避免压成静态图片', 'ANIMATED_IMAGE_TOO_LARGE');
      return { dataUrl: source, bytes: sourceBytes, mime: info.mime, animated: true, width: width, height: height, compressed: false };
    }

    var sourcePixels = sampleImage(image);
    var maxDimension = Math.min(cfg.maxDimension, 3000);
    var startRatio = Math.min(1, maxDimension / Math.max(width, height), Math.sqrt(12000000 / (width * height)));
    var ratios = [1, 0.88, 0.76, 0.64, 0.52];
    var best = null;
    var outputMime = (info.mime === 'image/jpeg') ? 'image/jpeg' : cfg.outputMime;

    for (var r = 0; r < ratios.length; r++) {
      var ratio = startRatio * ratios[r];
      var outWidth = Math.max(1, Math.round(width * ratio));
      var outHeight = Math.max(1, Math.round(height * ratio));
      var canvas = document.createElement('canvas');
      canvas.width = outWidth; canvas.height = outHeight;
      var context = canvas.getContext('2d');
      if (!context) throw makeError('图片处理失败：手机无法创建图像画布', 'IMAGE_CANVAS_UNAVAILABLE');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, outWidth, outHeight);

      for (var q = 0; q < cfg.quality.length; q++) {
        var encoded;
        try { encoded = toDataUrl(canvas, outputMime, cfg.quality[q]); }
        catch (encodeError) {
          if (outputMime !== 'image/jpeg') {
            try { encoded = toDataUrl(canvas, 'image/png'); outputMime = 'image/png'; }
            catch (_pngError) { throw encodeError; }
          } else throw encodeError;
        }
        var encodedBytes = byteLength(encoded);
        if (!encodedBytes) continue;
        var decoded;
        try { decoded = await decodeImage(encoded); }
        catch (_decodeError) { continue; }
        var equivalent = false;
        try { equivalent = visuallyEquivalent(image, decoded); } catch (_pixelError) { equivalent = false; }
        if (!equivalent) continue;
        best = { dataUrl: encoded, bytes: encodedBytes, mime: (encoded.match(/^data:(image\/[a-z0-9.+-]+)/i) || [])[1] || outputMime, animated: false, width: outWidth, height: outHeight, compressed: true };
        if (encodedBytes <= cfg.maxBytes) return best;
      }
    }

    // Keep an already small, decodable original if Canvas is unreliable on this WebView.
    if (sourceBytes <= cfg.maxBytes) {
      return { dataUrl: source, bytes: sourceBytes, mime: info.mime, animated: false, width: width, height: height, compressed: false, canvasFallback: true };
    }
    if (best && best.bytes <= cfg.maxBytes) return best;
    throw makeError(kind === 'avatar' ? '头像图片压缩后仍然过大，请换一张分辨率较低的图片' : '壁纸图片压缩后仍然过大，请换一张较小的图片', 'IMAGE_OUTPUT_TOO_LARGE');
  }

  async function prepareFile(file, options) {
    options = options || {};
    if (!file) throw makeError('没有选择图片', 'IMAGE_FILE_MISSING');
    if (Number(file.size || 0) > MAX_SOURCE_BYTES) throw makeError('图片原文件超过 16MB，请先缩小图片', 'IMAGE_SOURCE_TOO_LARGE');

    // Read the real file once first. On Android/WebView some document providers expose a
    // File-like object whose slice().arrayBuffer() returns zero bytes even though FileReader
    // can read the image successfully. Never reject solely on that empty prefix result.
    var raw = await readAsDataUrl(file);
    if (!/^data:/i.test(raw)) throw makeError('图片读取结果无效，请重新选择图片', 'IMAGE_DATA_INVALID');
    var rawBytes = byteLength(raw);
    var reportedBytes = Number(file.size || 0);
    if (!rawBytes || (reportedBytes > 0 && rawBytes !== reportedBytes)) {
      throw makeError('图片读取不完整（读取 ' + rawBytes + ' 字节，文件报告 ' + reportedBytes + ' 字节），请重新从相册选择原图', 'IMAGE_READ_LENGTH_MISMATCH');
    }

    var info = null;
    if (format && typeof format.inspectFile === 'function') {
      try { info = await format.inspectFile(file); }
      catch (inspectError) { console.warn('[user-image-pipeline] file prefix inspection failed; trying DataURL bytes', inspectError); }
    }
    if ((!info || !info.detected || !/^image\//i.test(info.mime || '')) && format && typeof format.inspectDataUrl === 'function') {
      info = format.inspectDataUrl(raw, file.name, file.type);
    }

    var rawMime = (raw.match(/^data:([^;,]+)/i) || [])[1] || '';
    var mime = info && /^image\//i.test(info.mime || '') ? info.mime : '';
    if (!mime && /^image\//i.test(rawMime)) mime = rawMime.toLowerCase();
    if (!mime && /^image\//i.test(String(file.type || ''))) mime = String(file.type).toLowerCase();
    if (!mime) throw makeError('无法识别图片格式。请从相册选择 JPG、PNG、GIF 或 WebP 原图后重试', 'IMAGE_FORMAT_UNSUPPORTED');
    if (!/^image\/(?:jpeg|png|gif|webp|avif|bmp|svg\+xml)$/i.test(mime)) {
      throw makeError('当前 WebView 不支持解码这种图片格式：' + mime, 'IMAGE_FORMAT_UNSUPPORTED');
    }
    info = info || { mime: mime, detected: false, animated: false, isJpeg: mime === 'image/jpeg' };
    if (!info.mime || !/^image\//i.test(info.mime)) info.mime = mime;
    if (format && typeof format.normalizeDataUrl === 'function') raw = format.normalizeDataUrl(raw, info, file);
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(raw)) {
      raw = raw.replace(/^data:[^;,]+/i, 'data:' + mime);
    }
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(raw)) throw makeError('无法识别图片文件内容', 'IMAGE_DATA_INVALID');

    // prepareDataUrl performs the actual Image decode; a MIME hint alone is never accepted.
    return prepareDataUrl(raw, options.kind || 'wallpaper', { maxBytes: options.maxBytes, maxDimension: options.maxDimension, animated: !!(info && info.animated), animatedMaxBytes: options.animatedMaxBytes });
  }

  function repository() {
    if (!global.XiaoshuMediaStorage || typeof global.XiaoshuMediaStorage.repositoryFor !== 'function') {
      throw makeError('本地图片存储模块未加载，请重新打开应用', 'IMAGE_STORAGE_UNAVAILABLE');
    }
    try { return global.XiaoshuMediaStorage.repositoryFor(global.localforage); }
    catch (error) { throw makeError('手机本地图片数据库不可用，请检查应用存储空间后重试', 'IMAGE_STORAGE_UNAVAILABLE', error); }
  }

  async function putVerified(key, dataUrl, context) {
    var checked = await validateDataUrl(dataUrl, { maxBytes: context && context.maxBytes || 3 * 1024 * 1024 });
    return repository().putVerified(String(key), checked.dataUrl, context || {});
  }

  async function getVerified(key, context) {
    var value = await repository().getVerified(String(key), context || {});
    if (!value) return null;
    var checked = await validateDataUrl(value, { maxBytes: context && context.maxBytes || 3 * 1024 * 1024 });
    return checked.dataUrl;
  }

  async function removeVerified(key, context) {
    return repository().remove(String(key), context || {});
  }

  global.XiaoshuUserImagePipeline = {
    prepareFile: prepareFile,
    prepareDataUrl: prepareDataUrl,
    validateDataUrl: validateDataUrl,
    putVerified: putVerified,
    getVerified: getVerified,
    removeVerified: removeVerified,
    byteLength: byteLength,
    makeError: makeError,
    userMessage: function (error) { return error && error.message ? String(error.message) : '图片处理失败，请换一张图片重试'; }
  };
})(window);
