// ==UserScript==
// @name         Poe Full Chat Archiver
// @namespace    http://tampermonkey.net/
// @version      5.5.0
// @description  Archives full Poe.com chats into a self-contained HTML file with inline Base64 images, videos, and audio.
// @match        https://poe.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // Poe Full Chat Archiver
  // v5.5.0 — Inline Base64 images, videos & audio, MathML & code-header support

  const CFG = {
    initialDelayMs: 3000,
    scrapeIntervalMs: 1200,
    logEvery: 1,
    debug: false,

    // 'dom' (recommended: instant, Firefox-safe, preserves rich HTML, images, videos, math & attachments)
    // 'clipboard' (uses Poe's copy button/menu first, falls back to 'dom')
    extractionMode: 'dom',
    copyDelayMs: 300,

    // Fetch chat images and embed them inline as Base64 data URIs
    inlineImagesAsBase64: true,
    imageFetchConcurrency: 4,
    imageFetchTimeoutMs: 20000,

    // Fetch chat videos and embed them inline as Base64 data URIs or fall back to remote URL on failure
    inlineVideosAsBase64: true,
    maxInlineVideoSizeMB: -1,
    videoFetchTimeoutMs: 60000,

    // Fetch chat audio and embed it inline as Base64 data URIs or fall back to remote URL on failure
    inlineAudiosAsBase64: true,
    maxInlineAudioSizeMB: -1,
    audioFetchTimeoutMs: 60000,

    removeLastMessage: false
  };

  const SEL = {
    chatRoot: [
      '[data-chat-scroller]',
      '[data-chat-scroll-host]',
      '[class*="ChatMessagesView_infiniteScroll"]',
      'main[class*="SidebarLayout_main"]',
      'main'
    ],
    chatTitle: [
      '[class*="ChatHeader_titleText"]',
      '[data-testid="chat-title"]'
    ],
    messageContainer: [
      'div[id^="message-"][role="article"]',
      '[class*="ChatMessage_chatMessage"]',
      '[data-message-id]',
      'article[class*="message"]'
    ],
    tupleGroup: '[class*="ChatMessagesView_tupleGroupContainer"]',
    dateSeparator: [
      '[data-testid="date-separator"]',
      '[class*="MessageDate_container"]',
      '[class*="MessageDate_"]',
      '[class*="DayDivider"]'
    ],
    bubbleContent: '[class*="Message_bubbleContent"]',
    proseContent: [
      '[data-selectable-text] [class*="Prose_prose"]',
      '[data-selectable-text] [class*="Markdown_markdownContainer"]',
      '[class*="Message_selectableText"][data-selectable-text]',
      '[data-testid="message-content"]',
      '[class*="Markdown_markdownContainer"]',
      '[class*="selectableText"]'
    ],
    directCopyButton: [
      'button[aria-label*="Nachricht kopieren" i]',
      'button[aria-label*="Copy message" i]',
      '[class*="MessageOverflowActions_"] button[aria-label*="kopieren" i]',
      '[class*="MessageOverflowActions_"] button[aria-label*="copy" i]'
    ],
    overflowButton: [
      'button[class*="ChatMessage_messageOverflowButton"]',
      '[class*="ChatMessageOverflowButton_"] button',
      'button[aria-label*="Weitere Aktionen" i]',
      'button[aria-label*="More actions" i]',
      'button[aria-haspopup="menu"]'
    ],
    menuRoot: [
      '[data-radix-popper-content-wrapper]',
      '[data-pdl-popover-content]',
      'div[data-floating-ui-focusable]',
      'div[role="menu"]',
      '.ReactModalPortal [role="menu"]',
      'div[class*="ContextMenu"]',
      'div[class*="DropdownMenu"]',
      'div[class*="MenuItemList"]',
      'div[class*="FloatingMenu"]'
    ],
    successToastOverlay: 'div[class*="Toast_toastOverlay"]',
    botInfo: [
      '[data-testid="bot-info-card"]',
      '[class*="BotInfoCard"]',
      '[class*="ChatBotInfo"]'
    ],
    contextBreak: '[data-button-chat-break], [class*="UndoContextClearButton"], [class*="Message_chatBreak"]',
    contextBreakLabel: '[class*="Message_chatBreakLabel"]',
    botAuthorName: [
      '[class*="LeftSideMessageHeader_"] [class*="BotHeader_name__"]',
      '[class*="BotMessageHeader_"] [class*="BotHeader_name__"]',
      '[class*="BotHeader_name__"]',
      '[class*="BotHeader_name"]:not([class*="BotHeader_nameUnderline"])'
    ],
    botSubText: '[class*="BotHeader_subText"]',
    referencedMessage: '[class*="ReferencedMessage_container"]',
    attachmentsWrapper: '[class*="Attachments_attachments"]',
    videoAttachmentsWrapper: '[class*="Attachments_videoAttachment"]',
    audioAttachmentsWrapper: '[class*="Attachments_audioAttachment"]',
    metadataContainer: '[class*="Message_messageMetadataContainer"]',
    metadataText: '[class*="Message_messageMetadataText"]',
    thinkingBlock: '[class*="MarkdownThinkingBlock_root"]'
  };

  const COPY_LABELS = [
    'nachricht kopieren',
    'kopieren',
    'copy message',
    'copy',
    'text kopieren',
    'copy text'
  ];

  const ALLOWED_TAGS = new Set([
    'P', 'BR', 'HR', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'MARK', 'SUB', 'SUP',
    'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD',
    'A', 'IMG', 'VIDEO', 'AUDIO', 'SOURCE', 'DETAILS', 'SUMMARY', 'DIV', 'SPAN'
  ]);

  const PRESERVED_CLASSES = new Set([
    'thinking-block',
    'chat-image',
    'chat-video',
    'chat-audio',
    'code-lang',
    'math-block'
  ]);

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const log = (...args) => { console.log('[PoeArchiver]', ...args); };
  const logd = (...args) => { if (CFG.debug) console.log('[PoeArchiver]', ...args); };
  const norm = (s) => (s ?? '').toString().trim();
  const lower = (s) => norm(s).toLowerCase();
  const escapeHtml = (s) =>
    (s ?? '')
      .toString()
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
    }
    return (h >>> 0).toString(16);
  }

  function resolveUrl(rawUrl) {
    const u = norm(rawUrl);
    if (!u) return '';
    if (u.startsWith('data:') || u.startsWith('blob:')) return u;
    try {
      return new URL(u, location.href).href;
    } catch {
      return u;
    }
  }

  function qOne(root, selectors) {
    const arr = Array.isArray(selectors) ? selectors : [selectors];
    for (const sel of arr) {
      try {
        const el = (root || document).querySelector(sel);
        if (el) return el;
      } catch {}
    }
    return null;
  }

  function qAll(root, selectors) {
    const arr = Array.isArray(selectors) ? selectors : [selectors];
    const out = [];
    const seenNodes = new Set();
    for (const sel of arr) {
      try {
        (root || document).querySelectorAll(sel).forEach((e) => {
          if (!seenNodes.has(e)) {
            seenNodes.add(e);
            out.push(e);
          }
        });
      } catch {}
    }
    return out;
  }

  const isElement = (el) => Boolean(el && el.nodeType === 1);

  function isVisible(el) {
    if (!isElement(el)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isIgnoredArea(node) {
    if (!isElement(node)) return true;
    return Boolean(
      node.closest(
        'aside, nav, header[data-page-navbar], footer, #onetrust-consent-sdk, .ReactModalPortal, [class*="ChatLastMessageArea_"], [class*="ChatMessageFollowupActions_"]'
      )
    );
  }

  function isUiDecorationImage(img) {
    if (!isElement(img)) return true;
    if (
      img.closest(
        '[data-pdl-avatar], [class*="Avatar_"], [class*="FileInfo_fileInfo"], button, [class*="FollowupAction"]'
      )
    ) {
      return true;
    }
    if (/fileTypePreviewIcon/i.test(img.className || '')) return true;
    const src = img.getAttribute('src') || '';
    if (/^\/filetype_[^/]+\.png$/i.test(src)) return true;
    return false;
  }

  function getImageUrlFromElement(img) {
    if (!isElement(img)) return '';
    const attrSrc = norm(img.getAttribute('src'));
    const candidate =
      (attrSrc && !attrSrc.startsWith('data:image/gif') ? attrSrc : '') ||
      norm(img.currentSrc) ||
      attrSrc;
    return resolveUrl(candidate);
  }

  function getVideoInfoFromElement(video) {
    if (!isElement(video)) return { url: '', type: 'video/mp4' };
    const sourceEl = video.querySelector('source[src]');
    const sourceSrc = norm(sourceEl?.getAttribute('src'));
    const directSrc = norm(video.getAttribute('src'));
    const currentSrc = norm(video.currentSrc);

    const candidate =
      (sourceSrc && !sourceSrc.startsWith('blob:') ? sourceSrc : '') ||
      (directSrc && !directSrc.startsWith('blob:') ? directSrc : '') ||
      (currentSrc && !currentSrc.startsWith('blob:') ? currentSrc : '') ||
      sourceSrc ||
      directSrc ||
      currentSrc;

    const type =
      norm(sourceEl?.getAttribute('type')) ||
      norm(video.getAttribute('type')) ||
      'video/mp4';

    return {
      url: resolveUrl(candidate),
      type
    };
  }

  function getAudioInfoFromElement(audio) {
    if (!isElement(audio)) return { url: '', type: 'audio/mpeg' };
    const sourceEl = audio.querySelector('source[src]');
    const sourceSrc = norm(sourceEl?.getAttribute('src'));
    const directSrc = norm(audio.getAttribute('src'));
    const currentSrc = norm(audio.currentSrc);

    const candidate =
      (sourceSrc && !sourceSrc.startsWith('blob:') ? sourceSrc : '') ||
      (directSrc && !directSrc.startsWith('blob:') ? directSrc : '') ||
      (currentSrc && !currentSrc.startsWith('blob:') ? currentSrc : '') ||
      sourceSrc ||
      directSrc ||
      currentSrc;

    const type =
      norm(sourceEl?.getAttribute('type')) ||
      norm(audio.getAttribute('type')) ||
      'audio/mpeg';

    return {
      url: resolveUrl(candidate),
      type
    };
  }

  // --- Background Base64 Media Fetcher & Concurrency Pool ---
  const imageDataPromises = new Map();
  const videoDataPromises = new Map();
  const audioDataPromises = new Map();
  const fetchQueue = [];
  let activeImageFetches = 0;

  function runNextImageFetch() {
    while (activeImageFetches < CFG.imageFetchConcurrency && fetchQueue.length > 0) {
      const task = fetchQueue.shift();
      activeImageFetches++;
      task().finally(() => {
        activeImageFetches--;
        runNextImageFetch();
      });
    }
  }

  function enqueueTask(fn) {
    return new Promise((resolve, reject) => {
      fetchQueue.push(async () => {
        try {
          resolve(await fn());
        } catch (err) {
          reject(err);
        }
      });
      runNextImageFetch();
    });
  }

  async function sniffImageMime(blob, url) {
    if (blob.type && blob.type.startsWith('image/')) {
      return blob.type;
    }
    try {
      const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
      if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
      if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
      if (
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
      ) {
        return 'image/webp';
      }
    } catch {}

    if (/\.png(?:$|\?)/i.test(url)) return 'image/png';
    if (/\.webp(?:$|\?)/i.test(url)) return 'image/webp';
    if (/\.gif(?:$|\?)/i.test(url)) return 'image/gif';
    if (/\.svg(?:$|\?)/i.test(url)) return 'image/svg+xml';
    return 'image/jpeg';
  }

  async function blobToDataUrl(blob, url) {
    const mime = await sniffImageMime(blob, url);
    const normalizedBlob = blob.type === mime ? blob : new Blob([blob], { type: mime });

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
          resolve(reader.result);
        } else {
          reject(new Error('Empty FileReader result'));
        }
      };
      reader.onerror = () => reject(reader.error || new Error('FileReader error'));
      reader.readAsDataURL(normalizedBlob);
    });
  }

  async function fetchBlobWithTimeout(url, fetchOpts) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CFG.imageFetchTimeoutMs);
    try {
      const resp = await fetch(url, { ...fetchOpts, signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const contentType = lower(resp.headers.get('content-type') || '');
      if (contentType.includes('text/html')) {
        throw new Error('Unexpected HTML response instead of image');
      }
      return await resp.blob();
    } finally {
      clearTimeout(timer);
    }
  }

  async function canvasFallbackDataUrl(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = setTimeout(() => {
        img.src = '';
        reject(new Error('Image load timeout'));
      }, CFG.imageFetchTimeoutMs);

      img.onload = () => {
        clearTimeout(timer);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || img.width;
          canvas.height = img.naturalHeight || img.height;
          if (!canvas.width || !canvas.height) throw new Error('Zero image dimensions');
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const outMime = /\.png(?:$|\?)/i.test(url) ? 'image/png' : 'image/jpeg';
          resolve(canvas.toDataURL(outMime, 0.92));
        } catch (err) {
          reject(err);
        }
      };

      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Canvas image load error'));
      };

      const sep = url.includes('?') ? '&' : '?';
      img.src = `${url}${sep}_poe_cors=1`;
    });
  }

  async function downloadImageAsDataUrl(url) {
    if (!url || url.startsWith('data:')) return url;

    // 1. Standard CORS fetch
    try {
      const blob = await fetchBlobWithTimeout(url, { mode: 'cors', credentials: 'omit' });
      return await blobToDataUrl(blob, url);
    } catch (e1) {
      logd('Standard fetch failed for image, retrying with cache reload:', url, e1?.message || e1);
    }

    // 2. Bypass non-CORS browser cache entry (created when <img> loaded without crossorigin attr)
    try {
      const blob = await fetchBlobWithTimeout(url, {
        mode: 'cors',
        credentials: 'omit',
        cache: 'reload'
      });
      return await blobToDataUrl(blob, url);
    } catch (e2) {
      logd('Cache-reload fetch failed for image, trying canvas fallback:', url, e2?.message || e2);
    }

    // 3. Cross-origin <canvas> fallback
    try {
      return await canvasFallbackDataUrl(url);
    } catch (e3) {
      log(`Could not convert image to Base64 (keeping remote URL): ${url}`, e3?.message || e3);
      return url;
    }
  }

  function queueImageFetch(rawUrl) {
    const url = resolveUrl(rawUrl);
    if (!CFG.inlineImagesAsBase64 || !url || url.startsWith('data:')) {
      return Promise.resolve(url);
    }
    if (!imageDataPromises.has(url)) {
      const p = enqueueTask(() => downloadImageAsDataUrl(url));
      imageDataPromises.set(url, p);
    }
    return imageDataPromises.get(url);
  }

  async function sniffVideoMime(blob, url, declaredType = 'video/mp4') {
    if (blob.type && blob.type.startsWith('video/')) {
      return blob.type;
    }
    try {
      const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      // MP4 / ISO Base Media File Format ('ftyp' at offset 4)
      if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
        return 'video/mp4';
      }
      // WebM / Matroska (0x1A 0x45 0xDF 0xA3)
      if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
        return 'video/webm';
      }
      // Ogg ('OggS')
      if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
        return 'video/ogg';
      }
    } catch {}

    if (/\.webm(?:$|\?)/i.test(url)) return 'video/webm';
    if (/\.ogg|\.ogv(?:$|\?)/i.test(url)) return 'video/ogg';
    if (/\.mov(?:$|\?)/i.test(url)) return 'video/quicktime';
    if (declaredType && declaredType.startsWith('video/')) return declaredType;
    return 'video/mp4';
  }

  async function videoBlobToDataUrl(blob, url, declaredType) {
    const mime = await sniffVideoMime(blob, url, declaredType);
    const normalizedBlob = blob.type === mime ? blob : new Blob([blob], { type: mime });

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
          resolve(reader.result);
        } else {
          reject(new Error('Empty FileReader result for video'));
        }
      };
      reader.onerror = () => reject(reader.error || new Error('FileReader error for video'));
      reader.readAsDataURL(normalizedBlob);
    });
  }

  async function fetchVideoBlobWithTimeout(url, fetchOpts) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CFG.videoFetchTimeoutMs);
    const maxBytes =
      typeof CFG.maxInlineVideoSizeMB === 'number' && CFG.maxInlineVideoSizeMB > 0
        ? CFG.maxInlineVideoSizeMB * 1024 * 1024
        : -1;

    try {
      const resp = await fetch(url, { ...fetchOpts, signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const contentType = lower(resp.headers.get('content-type') || '');
      if (contentType.includes('text/html')) {
        throw new Error('Unexpected HTML response instead of video');
      }
      if (maxBytes > 0) {
        const contentLen = Number(resp.headers.get('content-length') || 0);
        if (contentLen > maxBytes) {
          throw new Error(
            `Video size (${(contentLen / (1024 * 1024)).toFixed(1)} MB) exceeds maxInlineVideoSizeMB (${CFG.maxInlineVideoSizeMB} MB)`
          );
        }
      }
      const blob = await resp.blob();
      if (maxBytes > 0 && blob.size > maxBytes) {
        throw new Error(
          `Video size (${(blob.size / (1024 * 1024)).toFixed(1)} MB) exceeds maxInlineVideoSizeMB (${CFG.maxInlineVideoSizeMB} MB)`
        );
      }
      return blob;
    } finally {
      clearTimeout(timer);
    }
  }

  async function downloadVideoAsDataUrl(url, declaredType = 'video/mp4') {
    if (!url || url.startsWith('data:')) return url;

    // 1. Standard CORS fetch
    try {
      const blob = await fetchVideoBlobWithTimeout(url, { mode: 'cors', credentials: 'omit' });
      return await videoBlobToDataUrl(blob, url, declaredType);
    } catch (e1) {
      if (/exceeds maxInlineVideoSizeMB/i.test(e1?.message || '')) {
        log(`Skipping Base64 for video (keeping remote URL): ${url} — ${e1.message}`);
        return url;
      }
      logd('Standard fetch failed for video, retrying with cache reload:', url, e1?.message || e1);
    }

    // 2. Bypass non-CORS browser cache entry (created when <video> loaded without crossorigin attr)
    try {
      const blob = await fetchVideoBlobWithTimeout(url, {
        mode: 'cors',
        credentials: 'omit',
        cache: 'reload'
      });
      return await videoBlobToDataUrl(blob, url, declaredType);
    } catch (e2) {
      log(`Could not convert video to Base64 (keeping remote URL): ${url}`, e2?.message || e2);
      return url;
    }
  }

  function queueVideoFetch(rawUrl, declaredType = 'video/mp4') {
    const url = resolveUrl(rawUrl);
    if (!CFG.inlineVideosAsBase64 || !url || url.startsWith('data:')) {
      return Promise.resolve(url);
    }
    if (!videoDataPromises.has(url)) {
      const p = enqueueTask(() => downloadVideoAsDataUrl(url, declaredType));
      videoDataPromises.set(url, p);
    }
    return videoDataPromises.get(url);
  }

  async function sniffAudioMime(blob, url, declaredType = 'audio/mpeg') {
    if (blob.type && blob.type.startsWith('audio/')) {
      return blob.type;
    }
    try {
      const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      // ID3v2 tag ('ID3') or MPEG audio frame sync (0xFF followed by 0xE0..0xFF)
      if (
        (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
        (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
      ) {
        return 'audio/mpeg';
      }
      // WAV ('RIFF' ... 'WAVE')
      if (
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
      ) {
        return 'audio/wav';
      }
      // Ogg ('OggS')
      if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
        return 'audio/ogg';
      }
      // FLAC ('fLaC')
      if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
        return 'audio/flac';
      }
      // MP4 / M4A ('ftyp' at offset 4)
      if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
        return 'audio/mp4';
      }
      // WebM (0x1A 0x45 0xDF 0xA3)
      if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
        return 'audio/webm';
      }
    } catch {}

    if (/\.wav(?:$|\?)/i.test(url)) return 'audio/wav';
    if (/\.ogg|\.oga|\.opus(?:$|\?)/i.test(url)) return 'audio/ogg';
    if (/\.flac(?:$|\?)/i.test(url)) return 'audio/flac';
    if (/\.m4a|\.mp4|\.aac(?:$|\?)/i.test(url)) return 'audio/mp4';
    if (/\.webm(?:$|\?)/i.test(url)) return 'audio/webm';
    if (declaredType && declaredType.startsWith('audio/')) return declaredType;
    return 'audio/mpeg';
  }

  async function audioBlobToDataUrl(blob, url, declaredType) {
    const mime = await sniffAudioMime(blob, url, declaredType);
    const normalizedBlob = blob.type === mime ? blob : new Blob([blob], { type: mime });

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
          resolve(reader.result);
        } else {
          reject(new Error('Empty FileReader result for audio'));
        }
      };
      reader.onerror = () => reject(reader.error || new Error('FileReader error for audio'));
      reader.readAsDataURL(normalizedBlob);
    });
  }

  async function fetchAudioBlobWithTimeout(url, fetchOpts) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CFG.audioFetchTimeoutMs);
    const maxBytes =
      typeof CFG.maxInlineAudioSizeMB === 'number' && CFG.maxInlineAudioSizeMB > 0
        ? CFG.maxInlineAudioSizeMB * 1024 * 1024
        : -1;

    try {
      const resp = await fetch(url, { ...fetchOpts, signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const contentType = lower(resp.headers.get('content-type') || '');
      if (contentType.includes('text/html')) {
        throw new Error('Unexpected HTML response instead of audio');
      }
      if (maxBytes > 0) {
        const contentLen = Number(resp.headers.get('content-length') || 0);
        if (contentLen > maxBytes) {
          throw new Error(
            `Audio size (${(contentLen / (1024 * 1024)).toFixed(1)} MB) exceeds maxInlineAudioSizeMB (${CFG.maxInlineAudioSizeMB} MB)`
          );
        }
      }
      const blob = await resp.blob();
      if (maxBytes > 0 && blob.size > maxBytes) {
        throw new Error(
          `Audio size (${(blob.size / (1024 * 1024)).toFixed(1)} MB) exceeds maxInlineAudioSizeMB (${CFG.maxInlineAudioSizeMB} MB)`
        );
      }
      return blob;
    } finally {
      clearTimeout(timer);
    }
  }

  async function downloadAudioAsDataUrl(url, declaredType = 'audio/mpeg') {
    if (!url || url.startsWith('data:')) return url;

    // 1. Standard CORS fetch
    try {
      const blob = await fetchAudioBlobWithTimeout(url, { mode: 'cors', credentials: 'omit' });
      return await audioBlobToDataUrl(blob, url, declaredType);
    } catch (e1) {
      if (/exceeds maxInlineAudioSizeMB/i.test(e1?.message || '')) {
        log(`Skipping Base64 for audio (keeping remote URL): ${url} — ${e1.message}`);
        return url;
      }
      logd('Standard fetch failed for audio, retrying with cache reload:', url, e1?.message || e1);
    }

    // 2. Bypass non-CORS browser cache entry (created when <audio> loaded without crossorigin attr)
    try {
      const blob = await fetchAudioBlobWithTimeout(url, {
        mode: 'cors',
        credentials: 'omit',
        cache: 'reload'
      });
      return await audioBlobToDataUrl(blob, url, declaredType);
    } catch (e2) {
      log(`Could not convert audio to Base64 (keeping remote URL): ${url}`, e2?.message || e2);
      return url;
    }
  }

  function queueAudioFetch(rawUrl, declaredType = 'audio/mpeg') {
    const url = resolveUrl(rawUrl);
    if (!CFG.inlineAudiosAsBase64 || !url || url.startsWith('data:')) {
      return Promise.resolve(url);
    }
    if (!audioDataPromises.has(url)) {
      const p = enqueueTask(() => downloadAudioAsDataUrl(url, declaredType));
      audioDataPromises.set(url, p);
    }
    return audioDataPromises.get(url);
  }

  // --- DOM Helpers ---
  function getChatRoot() {
    return qOne(document, SEL.chatRoot) || document;
  }

  function getChatTitle() {
    const headerTitle = norm(qOne(document, SEL.chatTitle)?.textContent);
    if (headerTitle) return headerTitle;
    return norm(document.title.replace(/\s*[-–|]\s*Poe\s*$/i, '')) || 'Poe Chat';
  }

  function getChatId() {
    const match = location.pathname.match(/\/chat\/([^/?#]+)/i);
    return match ? norm(match[1]) : '';
  }

  function closestMessageContainer(node) {
    if (!isElement(node)) return null;
    for (const sel of SEL.messageContainer) {
      try {
        const c = node.closest(sel);
        if (c && !isIgnoredArea(c)) return c;
      } catch {}
    }
    return null;
  }

  function isContextBreak(container) {
    if (!container) return false;
    return Boolean(container.querySelector(SEL.contextBreak));
  }

  function isIncompleteMessage(container) {
    return container?.getAttribute('data-complete') === 'false';
  }

  function hasUnloadedVideo(container) {
    if (!isElement(container)) return false;
    const videoNodes = qAll(container, [
      SEL.videoAttachmentsWrapper,
      '[class*="VideoPlayer_videoContainer"]',
      '[class*="VideoPlayer_mediaPlayer"]',
      '[data-media-type="video"]',
      'video'
    ]).filter((el) => !el.closest(SEL.referencedMessage));

    if (videoNodes.length === 0) return false;

    const videos = Array.from(container.querySelectorAll('video')).filter(
      (v) => !v.closest(SEL.referencedMessage)
    );
    if (videos.length === 0) return true;

    return videos.some((v) => !getVideoInfoFromElement(v).url);
  }

  function hasUnloadedAudio(container) {
    if (!isElement(container)) return false;
    const audioNodes = qAll(container, [
      SEL.audioAttachmentsWrapper,
      '[class*="CustomAudioPlayer_"]',
      '[data-media-type="audio"]',
      'audio'
    ]).filter((el) => !el.closest(SEL.referencedMessage));

    if (audioNodes.length === 0) return false;

    const audios = Array.from(container.querySelectorAll('audio')).filter(
      (a) => !a.closest(SEL.referencedMessage)
    );
    if (audios.length === 0) return true;

    return audios.some((a) => !getAudioInfoFromElement(a).url);
  }

  function isUserMessage(container) {
    if (!container) return false;

    if (container.querySelector('[class*="rightSide" i], [data-testid="message-bubble-user"], [data-testid="user-avatar"]')) {
      return true;
    }
    if (/rightside|\b(outbound|self|user|sender|own|author--user)\b/i.test(container.className || '')) {
      return true;
    }

    const heading = norm(container.querySelector('h2[class*="visuallyHiddenHeading"]')?.textContent);
    if (/^(ihre nachricht|your message)$/i.test(heading)) {
      return true;
    }

    return false;
  }

  function extractNumericMessageId(container) {
    if (!container) return null;
    const rawId = container.getAttribute('data-message-id') || container.getAttribute('id') || '';
    const match = rawId.match(/(?:^|message-)(\d{5,})$/i);
    if (match) {
      const num = Number(match[1]);
      if (Number.isSafeInteger(num)) return num;
    }
    return null;
  }

  function getContainerId(container) {
    const numericId = extractNumericMessageId(container);
    if (numericId !== null) return `msg-${numericId}`;

    const dataId = container.getAttribute('data-message-id');
    if (dataId) return `msg-${dataId}`;

    const idAttr = container.getAttribute('id');
    if (idAttr && !idAttr.startsWith('headlessui-') && !idAttr.startsWith(':r') && !idAttr.startsWith(':R')) {
      return `id-${idAttr}`;
    }

    const imgUrls = Array.from(container.querySelectorAll('img'))
      .filter((img) => !isUiDecorationImage(img))
      .map((img) => getImageUrlFromElement(img))
      .join('|');
    const videoUrls = Array.from(container.querySelectorAll('video'))
      .map((v) => getVideoInfoFromElement(v).url)
      .filter(Boolean)
      .join('|');
    const audioUrls = Array.from(container.querySelectorAll('audio'))
      .map((a) => getAudioInfoFromElement(a).url)
      .filter(Boolean)
      .join('|');
    const text = `${norm(container.textContent).replace(/\s+/g, ' ').toLowerCase()}|${imgUrls}|${videoUrls}|${audioUrls}`;
    const rolePrefix = isContextBreak(container) ? 'sys' : isUserMessage(container) ? 'u' : 'b';
    return `${rolePrefix}-${fnv1a(text)}`;
  }

  function extractBotNameText(node) {
    if (!isElement(node)) return '';
    if (!node.querySelector(SEL.botSubText)) {
      return norm(node.textContent);
    }
    const clone = node.cloneNode(true);
    clone.querySelectorAll(SEL.botSubText).forEach((el) => el.remove());
    return norm(clone.textContent);
  }

  function getAuthorLabel(container, isUser, variant) {
    if (variant === 'system') return 'System';
    if (isUser) return 'User';

    const botNodes = qAll(container, SEL.botAuthorName).filter(
      (n) => !n.closest(SEL.referencedMessage)
    );
    for (const node of botNodes) {
      const name = extractBotNameText(node);
      if (name) return name;
    }

    const heading = norm(container.querySelector('h2[class*="visuallyHiddenHeading"]')?.textContent);
    const m = heading.match(/^(?:Nachricht von|Message from)\s+(.+)$/i);
    if (m && norm(m[1])) return norm(m[1]);

    return 'Bot';
  }

  function getMessageMetaInfo(container) {
    const metaBox = container.querySelector(SEL.metadataContainer);
    if (!metaBox) return '';

    const parts = [];
    metaBox.querySelectorAll(SEL.metadataText).forEach((el) => {
      if (el.closest('a[class*="parametersLink"]')) return;
      const t = norm(el.textContent);
      if (!t || t === '·' || /^parameter$/i.test(t)) return;
      parts.push(t);
    });

    return parts.join(' · ');
  }

  function getDateLabelForContainer(container) {
    if (!container) return null;

    const group = container.closest(SEL.tupleGroup);
    if (group) {
      const groupDate = qOne(group, SEL.dateSeparator);
      if (groupDate && !groupDate.closest(SEL.messageContainer)) {
        const txt = norm(groupDate.textContent);
        if (txt) return txt;
      }
    }

    const root = getChatRoot();
    const dates = qAll(root, SEL.dateSeparator).filter(
      (d) => !isIgnoredArea(d) && !d.closest(SEL.messageContainer)
    );
    let best = null;
    for (const d of dates) {
      if (d.compareDocumentPosition(container) & Node.DOCUMENT_POSITION_FOLLOWING) {
        best = d;
      }
    }
    return best ? norm(best.textContent) || null : null;
  }

  function getVisibleMessageContainers() {
    const root = getChatRoot();
    const containerMap = new Map();

    const addContainer = (c) => {
      if (!c || isIgnoredArea(c)) return;
      const id = getContainerId(c);
      if (!containerMap.has(id)) {
        containerMap.set(id, c);
      }
    };

    qAll(root, SEL.messageContainer).forEach(addContainer);

    if (containerMap.size === 0) {
      qAll(root, SEL.proseContent).forEach((el) => {
        const c = closestMessageContainer(el);
        if (c) addContainer(c);
      });
    }

    const out = Array.from(containerMap.values());
    out.sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    );
    return out;
  }

  function cleanClonedDom(rootClone) {
    // 1. Handle thinking blocks ("Denkt nach")
    rootClone.querySelectorAll(SEL.thinkingBlock).forEach((block) => {
      block.querySelectorAll('button, svg').forEach((el) => el.remove());
      const remainingText = norm(block.textContent);
      if (!remainingText) {
        block.remove();
      } else {
        const details = document.createElement('details');
        details.className = 'thinking-block';
        const summary = document.createElement('summary');
        summary.textContent = 'Gedankengang / Thinking';
        details.appendChild(summary);
        while (block.firstChild) {
          details.appendChild(block.firstChild);
        }
        block.replaceWith(details);
      }
    });

    // 2. Clean KaTeX math blocks: keep native MathML (<math>) and remove duplicated .katex-html / TeX annotations
    rootClone.querySelectorAll('.katex-html, annotation, annotation-xml').forEach((el) => el.remove());
    rootClone.querySelectorAll('.math.math-display, .katex-display').forEach((el) => {
      el.className = 'math-block';
    });

    // 3. Clean Poe code block headers & footers
    rootClone.querySelectorAll('[class*="MarkdownCodeBlock_codeFooter"]').forEach((el) => el.remove());
    rootClone.querySelectorAll('[class*="MarkdownCodeBlock_codeHeader"]').forEach((header) => {
      const lang = norm(header.textContent);
      if (lang) {
        const badge = document.createElement('div');
        badge.className = 'code-lang';
        badge.textContent = lang;
        header.replaceWith(badge);
      } else {
        header.remove();
      }
    });

    // 3b. Convert command-message bot mentions (e.g. @Claude-3.5-Sonnet) into <strong>
    rootClone.querySelectorAll('[class*="Message_commandBotName"]').forEach((span) => {
      const strong = document.createElement('strong');
      strong.textContent = span.textContent;
      span.replaceWith(strong);
    });

    // 4. Remove UI controls
    rootClone.querySelectorAll('button, svg, script, style, iframe').forEach((el) => el.remove());

    // 5. Sanitize attributes & queue inline images for Base64 conversion
    const walker = document.createTreeWalker(rootClone, NodeFilter.SHOW_ELEMENT);
    const elements = [];
    while (walker.nextNode()) elements.push(walker.currentNode);

    for (const el of elements) {
      // Keep native MathML subtrees intact (strip only dangerous event/script attributes)
      if (el.tagName.toLowerCase() === 'math' || el.closest('math')) {
        Array.from(el.attributes).forEach((attr) => {
          if (/^on/i.test(attr.name) || attr.name === 'class' || attr.name === 'style') {
            el.removeAttribute(attr.name);
          }
        });
        continue;
      }

      const tag = el.tagName.toUpperCase();
      if (!ALLOWED_TAGS.has(tag)) {
        el.replaceWith(...Array.from(el.childNodes));
        continue;
      }

      const preservedClass = PRESERVED_CLASSES.has(el.className) ? el.className : '';
      const href = tag === 'A' ? el.getAttribute('href') : null;
      const rawSrc = tag === 'IMG' ? getImageUrlFromElement(el) : null;
      const alt = tag === 'IMG' ? el.getAttribute('alt') : null;
      const videoInfo = tag === 'VIDEO' ? getVideoInfoFromElement(el) : null;
      const audioInfo = tag === 'AUDIO' ? getAudioInfoFromElement(el) : null;
      const isAudioSource = tag === 'SOURCE' && Boolean(el.closest('audio'));
      const sourceSrc = tag === 'SOURCE' ? resolveUrl(el.getAttribute('src')) : null;
      const sourceType =
        tag === 'SOURCE'
          ? norm(el.getAttribute('type')) || (isAudioSource ? 'audio/mpeg' : 'video/mp4')
          : null;
      const start = tag === 'OL' ? el.getAttribute('start') : null;
      const colspan = (tag === 'TD' || tag === 'TH') ? el.getAttribute('colspan') : null;
      const rowspan = (tag === 'TD' || tag === 'TH') ? el.getAttribute('rowspan') : null;

      while (el.attributes.length > 0) {
        el.removeAttribute(el.attributes[0].name);
      }

      if (preservedClass) el.setAttribute('class', preservedClass);
      if (href && !/^javascript:/i.test(href.trim())) {
        const absHref = href.startsWith('/') ? `${location.origin}${href}` : href;
        el.setAttribute('href', absHref);
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }
      if (tag === 'IMG') {
        if (!rawSrc) {
          el.remove();
          continue;
        }
        queueImageFetch(rawSrc);
        el.setAttribute('class', 'chat-image');
        el.setAttribute('src', rawSrc);
        if (alt) el.setAttribute('alt', alt);
      }
      if (tag === 'VIDEO') {
        if (!videoInfo || !videoInfo.url) {
          el.remove();
          continue;
        }
        queueVideoFetch(videoInfo.url, videoInfo.type);
        el.setAttribute('class', 'chat-video');
        el.setAttribute('controls', '');
        el.setAttribute('preload', 'metadata');
        el.setAttribute('playsinline', '');
        if (!el.querySelector('source')) {
          el.setAttribute('src', videoInfo.url);
        }
      }
      if (tag === 'AUDIO') {
        if (!audioInfo || !audioInfo.url) {
          el.remove();
          continue;
        }
        queueAudioFetch(audioInfo.url, audioInfo.type);
        el.setAttribute('class', 'chat-audio');
        el.setAttribute('controls', '');
        el.setAttribute('preload', 'metadata');
        if (!el.querySelector('source')) {
          el.setAttribute('src', audioInfo.url);
        }
      }
      if (tag === 'SOURCE') {
        if (!sourceSrc) {
          el.remove();
          continue;
        }
        if (isAudioSource) {
          queueAudioFetch(sourceSrc, sourceType);
        } else {
          queueVideoFetch(sourceSrc, sourceType);
        }
        el.setAttribute('src', sourceSrc);
        if (sourceType) el.setAttribute('type', sourceType);
      }
      if (start) el.setAttribute('start', start);
      if (colspan) el.setAttribute('colspan', colspan);
      if (rowspan) el.setAttribute('rowspan', rowspan);
    }

    return norm(rootClone.innerHTML);
  }

  function extractQuotedReplyHtml(container) {
    const ref = container.querySelector(SEL.referencedMessage);
    if (!ref) return '';

    const refAuthor = extractBotNameText(qOne(ref, SEL.botAuthorName)) || 'Zitat';
    const refBody = norm(qOne(ref, '[class*="ReferencedMessage_text"]')?.textContent);

    const refImgs = [];
    ref.querySelectorAll('img').forEach((img) => {
      if (isUiDecorationImage(img)) return;
      const src = getImageUrlFromElement(img);
      if (!src) return;
      queueImageFetch(src);
      const alt = norm(img.getAttribute('alt'));
      refImgs.push(`<img class="chat-image" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"/>`);
    });

    const refVideos = [];
    ref.querySelectorAll('video').forEach((video) => {
      const { url, type } = getVideoInfoFromElement(video);
      if (!url) return;
      queueVideoFetch(url, type);
      refVideos.push(
        `<video class="chat-video" controls preload="metadata" playsinline><source src="${escapeHtml(url)}" type="${escapeHtml(type)}"/></video>`
      );
    });

    const refAudios = [];
    ref.querySelectorAll('audio').forEach((audio) => {
      const { url, type } = getAudioInfoFromElement(audio);
      if (!url) return;
      queueAudioFetch(url, type);
      refAudios.push(
        `<audio class="chat-audio" controls preload="metadata" src="${escapeHtml(url)}"></audio>`
      );
    });

    if (!refBody && !refImgs.length && !refVideos.length && !refAudios.length) return '';

    return `<div class="quoted-reply">
      <div class="quoted-author">${escapeHtml(refAuthor)}</div>
      ${refBody ? `<div class="quoted-body">${escapeHtml(refBody)}</div>` : ''}
      ${refImgs.join('')}
      ${refVideos.join('')}
      ${refAudios.join('')}
    </div>`;
  }

  function extractAttachmentsAndExtraImagesHtml(container, proseEl) {
    const imageItems = [];
    const videoItems = [];
    const audioItems = [];
    const fileItems = [];
    const seenImgUrls = new Set();
    const seenVideoUrls = new Set();
    const seenAudioUrls = new Set();

    const addImageElem = (img) => {
      if (isUiDecorationImage(img)) return;
      const absSrc = getImageUrlFromElement(img);
      if (!absSrc || seenImgUrls.has(absSrc)) return;
      seenImgUrls.add(absSrc);
      queueImageFetch(absSrc);

      const alt = norm(img.getAttribute('alt'));
      imageItems.push(
        `<img class="chat-image" src="${escapeHtml(absSrc)}"${alt ? ` alt="${escapeHtml(alt)}" title="${escapeHtml(alt)}"` : ''}/>`
      );
    };

    const addVideoElem = (video) => {
      const { url, type } = getVideoInfoFromElement(video);
      if (!url || seenVideoUrls.has(url)) return;
      seenVideoUrls.add(url);
      queueVideoFetch(url, type);

      videoItems.push(
        `<video class="chat-video" controls preload="metadata" playsinline><source src="${escapeHtml(url)}" type="${escapeHtml(type)}"/></video>`
      );
    };

    const addAudioElem = (audio) => {
      const { url, type } = getAudioInfoFromElement(audio);
      if (!url || seenAudioUrls.has(url)) return;
      seenAudioUrls.add(url);
      queueAudioFetch(url, type);

      audioItems.push(
        `<audio class="chat-audio" controls preload="metadata" src="${escapeHtml(url)}"></audio>`
      );
    };

    // 1. Attachments container (inline image attachments, video attachments, audio attachments, and downloadable file cards)
    const wraps = qAll(container, [
      SEL.attachmentsWrapper,
      SEL.videoAttachmentsWrapper,
      SEL.audioAttachmentsWrapper
    ]).filter((w) => !w.closest(SEL.referencedMessage));

    for (const wrap of wraps) {
      // Image attachments (e.g., <img class="FileInfo_interactiveImage__... Attachments_attachment__...">)
      wrap.querySelectorAll('img').forEach(addImageElem);

      // Video attachments (e.g., <div class="Attachments_videoAttachment__..."><video><source src="..."></video></div>)
      wrap.querySelectorAll('video').forEach(addVideoElem);

      // Audio attachments (e.g., <div class="Attachments_audioAttachment__..."><audio src="..."></audio></div>)
      wrap.querySelectorAll('audio').forEach(addAudioElem);

      // Non-image file attachments (e.g., PDF / HTML / TXT cards)
      wrap.querySelectorAll('a[href], [class*="FileInfo_fileInfo"]').forEach((node) => {
        // Avoid matching a link that merely wraps an interactive image attachment
        if (node.querySelector('img[class*="interactiveImage"]') && !qOne(node, '[class*="FileInfo_title"]')) {
          return;
        }
        const href = node.getAttribute?.('href') || node.closest('a[href]')?.getAttribute('href') || '';
        const title =
          norm(qOne(node, '[class*="FileInfo_title"]')?.textContent) ||
          norm(node.getAttribute?.('alt')) ||
          norm(node.textContent);
        const meta = norm(qOne(node, '[class*="FileInfo_metadata"]')?.textContent);
        if (!title && !href) return;

        const label = meta
          ? `${escapeHtml(title)} <span class="att-meta">(${escapeHtml(meta)})</span>`
          : escapeHtml(title || href);

        if (href) {
          const absHref = resolveUrl(href);
          fileItems.push(
            `<a class="attachment-item" href="${escapeHtml(absHref)}" target="_blank" rel="noopener noreferrer">📎 ${label}</a>`
          );
        } else {
          fileItems.push(`<span class="attachment-item">📎 ${label}</span>`);
        }
      });
    }

    // 2. Any bot-generated or media images/videos/audios inside Message_bubbleContent outside Prose_prose & Attachments
    const bubble = container.querySelector(SEL.bubbleContent);
    if (bubble) {
      bubble.querySelectorAll('img').forEach((img) => {
        if (proseEl && proseEl.contains(img)) return;
        if (
          img.closest(SEL.attachmentsWrapper) ||
          img.closest(SEL.videoAttachmentsWrapper) ||
          img.closest(SEL.audioAttachmentsWrapper) ||
          img.closest(SEL.referencedMessage)
        ) {
          return;
        }
        addImageElem(img);
      });

      bubble.querySelectorAll('video').forEach((video) => {
        if (proseEl && proseEl.contains(video)) return;
        if (
          video.closest(SEL.attachmentsWrapper) ||
          video.closest(SEL.videoAttachmentsWrapper) ||
          video.closest(SEL.audioAttachmentsWrapper) ||
          video.closest(SEL.referencedMessage)
        ) {
          return;
        }
        addVideoElem(video);
      });

      bubble.querySelectorAll('audio').forEach((audio) => {
        if (proseEl && proseEl.contains(audio)) return;
        if (
          audio.closest(SEL.attachmentsWrapper) ||
          audio.closest(SEL.videoAttachmentsWrapper) ||
          audio.closest(SEL.audioAttachmentsWrapper) ||
          audio.closest(SEL.referencedMessage)
        ) {
          return;
        }
        addAudioElem(audio);
      });
    }

    const parts = [];
    if (imageItems.length) {
      parts.push(`<div class="image-attachments">${imageItems.join('\n')}</div>`);
    }
    if (videoItems.length) {
      parts.push(`<div class="video-attachments">${videoItems.join('\n')}</div>`);
    }
    if (audioItems.length) {
      parts.push(`<div class="audio-attachments">${audioItems.join('\n')}</div>`);
    }
    if (fileItems.length) {
      parts.push(`<div class="attachments">${fileItems.join('')}</div>`);
    }
    return parts.join('\n');
  }

  function extractCommandOrFallbackBubbleClone(container) {
    const bubbleEl = container.querySelector(SEL.bubbleContent);
    if (!bubbleEl) return null;

    const clone = bubbleEl.cloneNode(true);
    qAll(clone, [
      SEL.metadataContainer,
      SEL.referencedMessage,
      SEL.attachmentsWrapper,
      SEL.videoAttachmentsWrapper,
      SEL.audioAttachmentsWrapper,
      '[class*="Message_messageTextContainer"]',
      '[class*="VideoPlayer_"]',
      '[class*="CustomAudioPlayer_"]',
      '[data-media-type="video"]',
      '[data-media-type="audio"]',
      'video',
      'audio',
      'img',
      'input'
    ]).forEach((el) => el.remove());

    if (!norm(clone.textContent)) return null;
    return clone;
  }

  function extractDomHtmlForContainer(container) {
    const quotedHtml = extractQuotedReplyHtml(container);

    const proseCandidates = qAll(container, SEL.proseContent).filter(
      (el) => !el.closest(SEL.referencedMessage)
    );
    const proseEl = proseCandidates[0] || null;

    let mainHtml = '';
    if (proseEl) {
      const clone = proseEl.cloneNode(true);
      mainHtml = cleanClonedDom(clone);
    }

    if (!mainHtml) {
      const fallbackClone = extractCommandOrFallbackBubbleClone(container);
      if (fallbackClone) {
        const cleaned = cleanClonedDom(fallbackClone);
        if (cleaned) {
          mainHtml = /^<(p|div|ul|ol|blockquote|pre|table|h[1-6])\b/i.test(cleaned)
            ? cleaned
            : `<p>${cleaned}</p>`;
        }
      }
    }

    const attachmentsHtml = extractAttachmentsAndExtraImagesHtml(container, proseEl);

    const combined = [quotedHtml, mainHtml, attachmentsHtml].filter(Boolean).join('\n');
    return combined || null;
  }

  function extractPlainTextForContainer(container) {
    const proseCandidates = qAll(container, SEL.proseContent).filter(
      (el) => !el.closest(SEL.referencedMessage)
    );
    if (proseCandidates[0]) {
      const proseText = norm(proseCandidates[0].textContent);
      if (proseText) return proseText;
    }
    const fallbackClone = extractCommandOrFallbackBubbleClone(container);
    if (fallbackClone) {
      return norm(fallbackClone.textContent);
    }
    return norm(container.textContent);
  }

  // --- Optional Clipboard Mode Helpers ---
  let lastCopyTs = 0;

  async function ensureCopyRateLimit() {
    const now = Date.now();
    const since = now - lastCopyTs;
    if (since < CFG.copyDelayMs) {
      await sleep(CFG.copyDelayMs - since);
    }
    lastCopyTs = Date.now();
  }

  function findOverflowButton(container) {
    const btns = qAll(container, SEL.overflowButton);
    for (const b of btns) {
      if (
        b.matches('[data-button-chat-break]') ||
        /UndoContextClearButton/.test(b.className || '') ||
        b.closest('[data-button-chat-break]')
      ) {
        continue;
      }
      return b;
    }
    return null;
  }

  function gatherLabels(node) {
    const labels = new Set();
    const add = (val) => {
      const v = norm(val);
      if (v) labels.add(v);
    };
    add(node.textContent);
    add(node.getAttribute?.('aria-label'));
    add(node.getAttribute?.('title'));
    add(node.getAttribute?.('data-testid'));
    return Array.from(labels);
  }

  function labelsMatchCopy(labels) {
    return labels
      .map((l) => lower(l))
      .some((label) => COPY_LABELS.some((needle) => label.includes(needle)));
  }

  async function openOverflowMenu(container, timeoutMs = 2000) {
    const btn = findOverflowButton(container);
    if (!btn) throw new Error('overflow button not found');
    btn.click();

    const start = performance.now();
    while (performance.now() - start < timeoutMs) {
      const menus = qAll(document, SEL.menuRoot)
        .filter(isVisible)
        .filter((menu) => menu !== btn && !menu.contains(btn))
        .filter((menu) => menu.querySelectorAll('button,[role="menuitem"],[data-testid]').length > 0);
      if (menus.length) return menus[menus.length - 1];
      await sleep(40);
    }
    throw new Error('menu did not appear');
  }

  async function clickCopyInMenu(initialMenu, timeoutMs = 1800) {
    const start = performance.now();
    while (performance.now() - start < timeoutMs) {
      const menu =
        qAll(document, SEL.menuRoot)
          .filter(isVisible)
          .filter((node) => node.querySelector('button,[role="menuitem"],[data-testid]'))
          .pop() || initialMenu;

      if (menu) {
        const candidates = Array.from(menu.querySelectorAll('button,[role="menuitem"],[data-testid]'));
        const target = candidates.find((n) => labelsMatchCopy(gatherLabels(n)));
        if (target) {
          target.click();
          return true;
        }
      }
      await sleep(50);
    }
    throw new Error('copy item not found');
  }

  async function waitForToast(timeoutMs = 1200) {
    const start = performance.now();
    while (performance.now() - start < timeoutMs) {
      const overlay = qOne(document, SEL.successToastOverlay);
      const txt = lower(overlay?.textContent);
      if (txt && (txt.includes('kopiert') || txt.includes('copied'))) return true;
      await sleep(40);
    }
    return false;
  }

  async function readClipboard() {
    if (!navigator.clipboard) return { html: null, text: '' };
    try {
      if (typeof navigator.clipboard.read === 'function') {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          if (item.types.includes('text/html')) {
            const html = await (await item.getType('text/html')).text();
            const text = item.types.includes('text/plain')
              ? await (await item.getType('text/plain')).text()
              : '';
            return { html, text };
          }
        }
      }
      if (typeof navigator.clipboard.readText === 'function') {
        const text = await navigator.clipboard.readText();
        if (text) return { html: null, text };
      }
    } catch (err) {
      logd('Clipboard read unavailable, falling back to DOM extraction:', err?.message || err);
    }
    return { html: null, text: '' };
  }

  async function copyViaUiForContainer(container) {
    try {
      await ensureCopyRateLimit();
      const directBtn = qOne(container, SEL.directCopyButton);
      if (directBtn) {
        directBtn.click();
      } else {
        const menu = await openOverflowMenu(container);
        await clickCopyInMenu(menu);
      }
      await waitForToast(1000);
      const { html, text } = await readClipboard();
      if (html && norm(html)) return html;
      if (norm(text)) return `<pre class="raw">${escapeHtml(text)}</pre>`;
    } catch (e) {
      logd('UI copy failed, using DOM fallback:', e?.message || e);
    }
    return null;
  }

  // --- Recording & Sorting ---
  const seen = new Set();
  const results = [];
  let batchCounter = 0;

  function recordContextBreak(container, batchId, domIndex) {
    const id = getContainerId(container);
    if (seen.has(id)) return;

    const labelNode =
      container.querySelector(SEL.contextBreakLabel) ||
      container.querySelector('[data-button-chat-break]');
    const labelText = norm(labelNode?.textContent) || 'Kontext zurückgesetzt';
    const html = `<div class="system-note">${escapeHtml(labelText)}</div>`;

    results.push({
      type: 'message',
      id,
      numericId: extractNumericMessageId(container),
      dateLabel: getDateLabelForContainer(container),
      isUser: false,
      variant: 'system',
      author: 'System',
      meta: '',
      html,
      text: labelText,
      batchId,
      domIndex
    });
    seen.add(id);
  }

  function recordMessage(container, html, batchId, domIndex) {
    const id = getContainerId(container);
    if (seen.has(id)) return;

    const isUser = isUserMessage(container);
    const variant = isUser ? 'user' : 'bot';
    const author = getAuthorLabel(container, isUser, variant);
    const meta = getMessageMetaInfo(container);
    const text = extractPlainTextForContainer(container);

    logd('[RECORD]', variant, '| author:', author, '| id:', id, '|', text.substring(0, 60));

    results.push({
      type: 'message',
      id,
      numericId: extractNumericMessageId(container),
      dateLabel: getDateLabelForContainer(container),
      isUser,
      variant,
      author,
      meta,
      html,
      text,
      batchId,
      domIndex
    });
    seen.add(id);
  }

  async function scrapeVisible(allowIncomplete = false) {
    const containers = getVisibleMessageContainers();
    const currentBatch = batchCounter++;
    logd(`Batch ${currentBatch}: Found ${containers.length} message containers`);

    for (let i = 0; i < containers.length; i++) {
      const container = containers[i];
      if (
        !allowIncomplete &&
        (isIncompleteMessage(container) || hasUnloadedVideo(container) || hasUnloadedAudio(container))
      ) {
        continue;
      }

      const id = getContainerId(container);
      if (seen.has(id)) continue;

      if (isContextBreak(container)) {
        recordContextBreak(container, currentBatch, i);
        continue;
      }

      let extractedHtml = null;
      if (CFG.extractionMode === 'clipboard') {
        const copied = await copyViaUiForContainer(container);
        if (copied) {
          const proseEl = qOne(container, SEL.proseContent);
          const extraMedia = extractAttachmentsAndExtraImagesHtml(container, proseEl);
          extractedHtml = [copied, extraMedia].filter(Boolean).join('\n');
        }
      }
      if (!extractedHtml) {
        extractedHtml = extractDomHtmlForContainer(container);
      }

      if (extractedHtml) {
        recordMessage(container, extractedHtml, currentBatch, i);
      } else {
        logd(`Empty/unreadable message container ${id}. Skipping.`);
      }
    }
  }

  async function embedBase64ImagesIntoMessages(messages) {
    if (!CFG.inlineImagesAsBase64) return;

    const neededUrls = new Set();
    const probeTpl = document.createElement('template');

    for (const msg of messages) {
      if (!msg.html || !msg.html.includes('<img')) continue;
      probeTpl.innerHTML = msg.html;
      probeTpl.content.querySelectorAll('img[src]').forEach((img) => {
        const src = resolveUrl(img.getAttribute('src'));
        if (src && !src.startsWith('data:')) {
          neededUrls.add(src);
        }
      });
    }

    if (neededUrls.size === 0) return;

    log(`Embedding ${neededUrls.size} image(s) as inline Base64...`);

    const resolvedMap = new Map();
    await Promise.all(
      Array.from(neededUrls).map(async (url) => {
        const dataUrl = await queueImageFetch(url);
        resolvedMap.set(url, dataUrl);
      })
    );

    let embeddedCount = 0;
    for (const msg of messages) {
      if (!msg.html || !msg.html.includes('<img')) continue;
      const tpl = document.createElement('template');
      tpl.innerHTML = msg.html;
      let changed = false;

      tpl.content.querySelectorAll('img[src]').forEach((img) => {
        const src = resolveUrl(img.getAttribute('src'));
        const replacement = resolvedMap.get(src);
        if (replacement && replacement !== src) {
          img.setAttribute('src', replacement);
          changed = true;
          if (replacement.startsWith('data:')) embeddedCount++;
        }
      });

      if (changed) {
        msg.html = tpl.innerHTML;
      }
    }

    log(`Embedded ${embeddedCount} image instance(s) into HTML.`);
  }

  async function embedBase64VideosIntoMessages(messages) {
    if (!CFG.inlineVideosAsBase64) return;

    const neededVideos = new Map();
    const probeTpl = document.createElement('template');

    for (const msg of messages) {
      if (!msg.html || !msg.html.includes('<video')) continue;
      probeTpl.innerHTML = msg.html;
      probeTpl.content.querySelectorAll('video[src], video source[src]').forEach((el) => {
        const src = resolveUrl(el.getAttribute('src'));
        const type = norm(el.getAttribute('type')) || 'video/mp4';
        if (src && !src.startsWith('data:')) {
          neededVideos.set(src, type);
        }
      });
    }

    if (neededVideos.size === 0) return;

    log(`Embedding ${neededVideos.size} video(s) as inline Base64...`);

    const resolvedMap = new Map();
    await Promise.all(
      Array.from(neededVideos.entries()).map(async ([url, type]) => {
        const dataUrl = await queueVideoFetch(url, type);
        resolvedMap.set(url, dataUrl);
      })
    );

    let embeddedCount = 0;
    for (const msg of messages) {
      if (!msg.html || !msg.html.includes('<video')) continue;
      const tpl = document.createElement('template');
      tpl.innerHTML = msg.html;
      let changed = false;

      tpl.content.querySelectorAll('video[src], video source[src]').forEach((el) => {
        const src = resolveUrl(el.getAttribute('src'));
        const replacement = resolvedMap.get(src);
        if (replacement && replacement !== src) {
          el.setAttribute('src', replacement);
          changed = true;
          if (replacement.startsWith('data:')) embeddedCount++;
        }
      });

      if (changed) {
        msg.html = tpl.innerHTML;
      }
    }

    log(`Embedded ${embeddedCount} video instance(s) into HTML.`);
  }

  async function embedBase64AudiosIntoMessages(messages) {
    if (!CFG.inlineAudiosAsBase64) return;

    const neededAudios = new Map();
    const probeTpl = document.createElement('template');

    for (const msg of messages) {
      if (!msg.html || !msg.html.includes('<audio')) continue;
      probeTpl.innerHTML = msg.html;
      probeTpl.content.querySelectorAll('audio[src], audio source[src]').forEach((el) => {
        const src = resolveUrl(el.getAttribute('src'));
        const type = norm(el.getAttribute('type')) || 'audio/mpeg';
        if (src && !src.startsWith('data:')) {
          neededAudios.set(src, type);
        }
      });
    }

    if (neededAudios.size === 0) return;

    log(`Embedding ${neededAudios.size} audio file(s) as inline Base64...`);

    const resolvedMap = new Map();
    await Promise.all(
      Array.from(neededAudios.entries()).map(async ([url, type]) => {
        const dataUrl = await queueAudioFetch(url, type);
        resolvedMap.set(url, dataUrl);
      })
    );

    let embeddedCount = 0;
    for (const msg of messages) {
      if (!msg.html || !msg.html.includes('<audio')) continue;
      const tpl = document.createElement('template');
      tpl.innerHTML = msg.html;
      let changed = false;

      tpl.content.querySelectorAll('audio[src], audio source[src]').forEach((el) => {
        const src = resolveUrl(el.getAttribute('src'));
        const replacement = resolvedMap.get(src);
        if (replacement && replacement !== src) {
          el.setAttribute('src', replacement);
          changed = true;
          if (replacement.startsWith('data:')) embeddedCount++;
        }
      });

      if (changed) {
        msg.html = tpl.innerHTML;
      }
    }

    log(`Embedded ${embeddedCount} audio instance(s) into HTML.`);
  }

  function sortMessagesChronologically(messages) {
    return [...messages].sort((a, b) => {
      if (a.numericId !== null && b.numericId !== null && a.numericId !== b.numericId) {
        return a.numericId - b.numericId;
      }
      if (a.batchId !== b.batchId) {
        return b.batchId - a.batchId;
      }
      return a.domIndex - b.domIndex;
    });
  }

  function buildTimelineWithDates(sortedMessages) {
    const timeline = [];
    let lastDateKey = null;

    for (const msg of sortedMessages) {
      const label = norm(msg.dateLabel);
      if (label) {
        const key = lower(label);
        if (key !== lastDateKey) {
          timeline.push({ type: 'date', content: label });
          lastDateKey = key;
        }
      }
      timeline.push(msg);
    }

    return timeline;
  }

  function buildHtml(timeline, title) {
    const body = timeline
      .map((m) => {
        if (m.type === 'date') {
          return `<div class="date-sep">${escapeHtml(m.content)}</div>`;
        }
        const variant = m.variant || (m.isUser ? 'user' : 'bot');
        const author = m.author || (variant === 'system' ? 'System' : m.isUser ? 'User' : 'Bot');
        const metaLine = m.meta
          ? `${escapeHtml(author)} <span class="meta-time">· ${escapeHtml(m.meta)}</span>`
          : escapeHtml(author);

        return `
        <div class="message ${escapeHtml(variant)}" data-msg-id="${escapeHtml(m.id || '')}">
          <div class="meta">${metaLine}</div>
          <div class="content">${m.html || `<pre class="raw">${escapeHtml(m.text)}</pre>`}</div>
        </div>`;
      })
      .join('');

    return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; padding:20px; background:#f0f2f5; color:#1c1e21; font-family: system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif; }
  .wrap { max-width: 900px; margin: 0 auto; background:#fff; border:1px solid #dddfe2; border-radius: 10px; padding: 20px; }
  h1 { font-size: 20px; margin: 0 0 16px; padding-bottom: 10px; border-bottom: 1px solid #eee; color:#1c1e21; }
  .date-sep { text-align:center; margin:20px 0 14px; font-size:12px; color:#65676b; font-weight:700; letter-spacing:.06em; text-transform:uppercase; }
  .message { margin:14px 0; padding:12px 16px; border-radius:14px; max-width:96%; overflow-wrap:break-word; word-break:break-word; }
  .message.bot { background:#eaeaee; color:#1c1e21; margin-right:auto; }
  .message.user { background:#0d60f6; color:#fff; margin-left:auto; }
  .message.system { background:#fff6d6; border:1px solid #f1d488; color:#1c1e21; margin:14px auto; text-align:center; max-width:75%; }
  .meta { font-weight:600; font-size:13px; margin-bottom:6px; opacity:.92; }
  .meta-time { font-weight:400; font-size:12px; opacity:.8; }
  .message.system .meta { color:#b26b00; opacity:1; }
  .content { font-size:15px; line-height:1.55; }
  .content > :first-child { margin-top: 0; }
  .content > :last-child { margin-bottom: 0; }
  .content p { margin: 0.6em 0; }
  .content ul, .content ol { margin: 0.6em 0; padding-left: 1.5em; }
  .content li { margin: 0.25em 0; }
  .content h1, .content h2, .content h3, .content h4 { margin: 0.85em 0 0.4em; line-height: 1.3; }
  .content hr { border: 0; border-top: 1px solid rgba(128,128,128,.3); margin: 1em 0; }
  .content blockquote { margin: 0.6em 0; padding: 6px 12px; border-left: 3px solid rgba(128,128,128,.5); background: rgba(0,0,0,.04); border-radius: 4px; }
  .message.user .content blockquote { border-left-color: rgba(255,255,255,.65); background: rgba(255,255,255,.12); }
  .content a { color: #0b57d0; text-decoration: underline; }
  .message.user .content a { color: #fff; text-decoration: underline; }
  .content code { font-family: ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace; font-size: 0.9em; padding: 1px 4px; border-radius: 4px; background: rgba(0,0,0,.08); }
  .message.user .content code { background: rgba(255,255,255,.2); }
  .code-lang { font-size: 11px; font-weight: 600; text-transform: lowercase; color: #b5b5b5; background: #2b2b2b; padding: 5px 12px; border-radius: 8px 8px 0 0; margin: 0.6em 0 0; border-bottom: 1px solid #3c3c3c; font-family: ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; }
  .content pre, pre.raw { background:#1e1e1e; color:#d4d4d4; padding:10px 12px; border-radius:8px; white-space:pre-wrap; overflow-wrap:anywhere; overflow-x:auto; margin:0.6em 0; font-family: ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace; font-size:13px; }
  .code-lang + pre, .code-lang + div > pre { margin-top: 0; border-top-left-radius: 0; border-top-right-radius: 0; }
  .content pre code { background: transparent; padding: 0; color: inherit; }
  .math-block { margin: 0.8em 0; overflow-x: auto; text-align: center; }
  .content table { border-collapse: collapse; width: 100%; margin: 0.7em 0; display: block; overflow-x: auto; }
  .content th, .content td { border: 1px solid rgba(128,128,128,.35); padding: 6px 10px; text-align: left; }
  .chat-image, .content img { display: block; max-width: 100%; height: auto; border-radius: 10px; margin: 8px 0; box-shadow: 0 1px 4px rgba(0,0,0,.16); }
  .image-attachments { margin-top: 10px; display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
  .image-attachments .chat-image { margin: 0; }
  .chat-video, .content video { display: block; width: 100%; max-width: 100%; max-height: 540px; height: auto; border-radius: 10px; margin: 8px 0; background: #000; box-shadow: 0 1px 4px rgba(0,0,0,.16); }
  .video-attachments { margin-top: 10px; display: flex; flex-direction: column; gap: 10px; align-items: flex-start; width: 100%; }
  .video-attachments .chat-video { margin: 0; }
  .chat-audio, .content audio { display: block; width: 100%; max-width: 420px; min-width: 260px; height: 40px; margin: 8px 0; }
  .audio-attachments { margin-top: 10px; display: flex; flex-direction: column; gap: 10px; align-items: flex-start; width: 100%; }
  .audio-attachments .chat-audio { margin: 0; }
  .quoted-reply { margin-bottom: 10px; padding: 8px 10px; border-left: 3px solid rgba(128,128,128,.55); background: rgba(0,0,0,.06); border-radius: 6px; font-size: 13px; }
  .message.user .quoted-reply { border-left-color: rgba(255,255,255,.75); background: rgba(0,0,0,.18); }
  .quoted-author { font-weight: 600; margin-bottom: 3px; }
  .quoted-body { white-space: pre-wrap; max-height: 160px; overflow-y: auto; opacity: .9; }
  .attachments { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 8px; }
  .attachment-item { display: inline-block; padding: 6px 10px; border-radius: 8px; background: rgba(0,0,0,.08); font-size: 13px; text-decoration: none !important; }
  .message.user .attachment-item { background: rgba(255,255,255,.2); color: #fff; }
  .att-meta { opacity: .8; font-size: 12px; }
  .thinking-block { margin-bottom: 10px; padding: 6px 10px; border-radius: 6px; background: rgba(0,0,0,.05); font-size: 13px; }
  .thinking-block summary { cursor: pointer; font-weight: 600; opacity: .8; }
  .system-note { font-style:italic; }
  @media (max-width:640px) {
    body { padding:12px; }
    .wrap { padding:14px; }
    .message { max-width:100%; }
  }
</style>
</head>
<body>
  <div class="wrap">
    <h1>Chat Log: ${escapeHtml(title)}</h1>
    ${body}
  </div>
</body>
</html>`;
  }

  function countPendingUnloadedVideos() {
    const containers = getVisibleMessageContainers();
    let count = 0;
    for (const c of containers) {
      const id = getContainerId(c);
      if (seen.has(id)) continue;
      if (hasUnloadedVideo(c) || hasUnloadedAudio(c)) count++;
    }
    return count;
  }

  function chatHasVideos() {
    if (videoDataPromises.size > 0 || audioDataPromises.size > 0) return true;
    if (results.some((r) => r.html && (r.html.includes('<video') || r.html.includes('<audio')))) return true;
    const root = getChatRoot();
    return Boolean(
      qOne(root, [
        SEL.videoAttachmentsWrapper,
        '[class*="VideoPlayer_videoContainer"]',
        '[class*="VideoPlayer_mediaPlayer"]',
        '[data-media-type="video"]',
        'video',
        SEL.audioAttachmentsWrapper,
        '[class*="CustomAudioPlayer_"]',
        '[data-media-type="audio"]',
        'audio'
      ])
    );
  }

  function isElementInViewport(el) {
    if (!isElement(el)) return false;
    const rect = el.getBoundingClientRect();
    return rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
  }

  function botInfoVisible() {
    const root = getChatRoot();
    const botInfoEl = qOne(root, SEL.botInfo);
    if (!botInfoEl) return false;

    if (countPendingUnloadedVideos() > 0) {
      return false;
    }

    if (chatHasVideos() && !isElementInViewport(botInfoEl)) {
      return false;
    }

    return true;
  }

  async function buildAndDownload() {
    const sortedMsgs = sortMessagesChronologically(results);

    if (CFG.removeLastMessage && sortedMsgs.length > 0) {
      log('Removing the last message as per `removeLastMessage` setting.');
      sortedMsgs.pop();
    }

    await embedBase64ImagesIntoMessages(sortedMsgs);
    await embedBase64VideosIntoMessages(sortedMsgs);
    await embedBase64AudiosIntoMessages(sortedMsgs);

    const timeline = buildTimelineWithDates(sortedMsgs);
    const title = getChatTitle();
    const chatId = getChatId();
    const html = buildHtml(timeline, title);

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const rawFileName = chatId ? `${title} [${chatId}]` : title;
    const safeName = rawFileName.replace(/[\\/:*?"<>|]+/g, '_');
    a.href = url;
    a.download = `${safeName}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const __controller = {
    running: true,
    stopFlag: false,
    nativeStop: pageWin.stop ? pageWin.stop.bind(pageWin) : null,
    stop: () => {
      __controller.stopFlag = true;
      console.log('[PoeArchiver] Stop requested');
    },
    restore: () => {
      try {
        if (__controller.nativeStop) pageWin.stop = __controller.nativeStop;
      } catch {}
    }
  };

  try {
    Object.defineProperty(pageWin, '__restoreStop', {
      value: () => {
        __controller.restore();
        console.log('[PoeArchiver] Restored native window.stop');
      },
      configurable: true
    });
    pageWin.stop = () => {
      __controller.stop();
    };
  } catch {}

  async function run() {
    console.clear?.();
    console.log('%cPoe Archiver v5.5.0 starting…', 'color:#0b6; font-weight:bold');

    if (CFG.initialDelayMs > 0) {
      log(`Waiting for initial delay of ${CFG.initialDelayMs}ms...`);
      await sleep(CFG.initialDelayMs);
    }

    console.log('%cPoe Archiver running…', 'color:#0b6; font-weight:bold');
    console.log('Scroll UP through your chat (manually or via Poe Autoscroll).');
    console.log('Type stop(); in the console to finish and download. Type __restoreStop(); to restore native window.stop.');

    await scrapeVisible(false);

    let loops = 0;
    let lastMsgCount = results.length;

    while (true) {
      if (__controller.stopFlag) break;

      await scrapeVisible(false);

      if (botInfoVisible()) {
        log('Bot info card visible (top of chat reached). Finalizing...');
        break;
      }

      loops++;
      await sleep(CFG.scrapeIntervalMs);
      await scrapeVisible(false);

      const msgCount = results.length;
      const pendingVideos = countPendingUnloadedVideos();
      if (loops % CFG.logEvery === 0) {
        const videoNote =
          pendingVideos > 0
            ? `. Scroll up to the top: ${pendingVideos} unloaded video(s) remaining.`
            : ' (keep scrolling up)';
        if (msgCount > lastMsgCount) {
          log(`Loop ${loops} — messages: ${msgCount} (+${msgCount - lastMsgCount})${pendingVideos > 0 ? videoNote : ''}`);
          lastMsgCount = msgCount;
        } else {
          log(`Loop ${loops} — messages: ${msgCount}${videoNote}`);
        }
      }
    }

    await scrapeVisible(true);
    log(`Finalizing. Collected ${results.length} messages.`);
    await buildAndDownload();

    __controller.running = false;
    __controller.restore();

    console.log('%cPoe Archiver finished.', 'color:#09f; font-weight:bold');
  }

  run().catch((e) => {
    console.error('[PoeArchiver] Error:', e);
    __controller.restore();
  });
})();