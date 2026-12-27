/*
 * formats.js - Bộ đọc đa định dạng cục bộ (100% offline, không cần CDN)
 * Hỗ trợ:
 * - DOCX (Microsoft Word, qua JSZip + XML)
 * - ODT  (OpenDocument Text / LibreOffice, qua JSZip + XML)
 * - FB2  (FictionBook 2.0 XML)
 * - RTF  (Rich Text Format, xử lý Unicode \uN và hex \'hh)
 * - SRT / VTT (Phụ đề / transcript)
 * - CSV / TSV (Bảng văn bản)
 * - JSON (Tài liệu / ghi chú dạng JSON)
 * - ZIP  (Tự tìm và mở tệp ebook đầu tiên bên trong)
 */
(function () {
  'use strict';

  function getXmlText(el) {
    return (el && el.textContent ? el.textContent : '').replace(/\s+/g, ' ').trim();
  }

  /* ---------- DOCX (word/document.xml) ---------- */
  async function parseDocx(file, baseTitle, hashStr) {
    if (!window.JSZip) throw new Error('Thiếu thư viện JSZip để mở tệp DOCX.');
    var zip = await JSZip.loadAsync(file);
    var docFile = zip.file('word/document.xml');
    if (!docFile) throw new Error('Tệp DOCX không hợp lệ (thiếu word/document.xml).');

    var xml = await docFile.async('string');
    var doc = new DOMParser().parseFromString(xml, 'application/xml');
    var pNodes = doc.getElementsByTagName('w:p');
    if (!pNodes || !pNodes.length) throw new Error('Tệp DOCX không có nội dung văn bản.');

    var chapters = [];
    var cur = { title: baseTitle, paras: [] };

    for (var i = 0; i < pNodes.length; i++) {
      var p = pNodes[i];
      var texts = p.getElementsByTagName('w:t');
      var line = '';
      for (var j = 0; j < texts.length; j++) line += texts[j].textContent || '';
      line = line.replace(/\s+/g, ' ').trim();
      if (!line) continue;

      var styleEl = p.getElementsByTagName('w:pStyle')[0];
      var styleVal = styleEl ? (styleEl.getAttribute('w:val') || '') : '';
      var isHeading = /^(Title|Heading[1-3]|Heading\s*[1-3])$/i.test(styleVal);

      if (isHeading && line.length <= 120) {
        if (cur.paras.length > 0) {
          chapters.push(cur);
          cur = { title: line, paras: [] };
        } else {
          cur.title = line;
        }
      } else {
        cur.paras.push(line);
      }
    }

    if (cur.paras.length > 0 || chapters.length === 0) {
      if (cur.paras.length === 0) cur.paras.push('(Tài liệu trống)');
      chapters.push(cur);
    }

    return {
      key: 'docx-' + hashStr(baseTitle + '|' + file.size + '|' + chapters.length),
      title: baseTitle,
      chapters: chapters
    };
  }

  /* ---------- ODT (content.xml) ---------- */
  async function parseOdt(file, baseTitle, hashStr) {
    if (!window.JSZip) throw new Error('Thiếu thư viện JSZip để mở tệp ODT.');
    var zip = await JSZip.loadAsync(file);
    var contentFile = zip.file('content.xml');
    if (!contentFile) throw new Error('Tệp ODT không hợp lệ (thiếu content.xml).');

    var xml = await contentFile.async('string');
    var doc = new DOMParser().parseFromString(xml, 'application/xml');
    var nodes = doc.querySelectorAll('text\\:h, text\\:p, h, p');
    var chapters = [];
    var cur = { title: baseTitle, paras: [] };

    nodes.forEach(function (el) {
      var tag = (el.tagName || '').toLowerCase();
      var txt = getXmlText(el);
      if (!txt) return;
      if ((tag === 'text:h' || tag === 'h') && txt.length <= 120) {
        if (cur.paras.length > 0) {
          chapters.push(cur);
          cur = { title: txt, paras: [] };
        } else {
          cur.title = txt;
        }
      } else {
        cur.paras.push(txt);
      }
    });

    if (cur.paras.length > 0 || chapters.length === 0) {
      if (cur.paras.length === 0) cur.paras.push('(Tài liệu trống)');
      chapters.push(cur);
    }

    return {
      key: 'odt-' + hashStr(baseTitle + '|' + file.size + '|' + chapters.length),
      title: baseTitle,
      chapters: chapters
    };
  }

  /* ---------- FB2 (FictionBook 2.0 XML) ---------- */
  async function parseFb2(file, baseTitle, hashStr) {
    var xml = await file.text();
    var doc = new DOMParser().parseFromString(xml, 'application/xml');
    var titleEl = doc.querySelector('book-title');
    var bookTitle = getXmlText(titleEl) || baseTitle;
    var body = doc.querySelector('body') || doc;
    var sections = body.querySelectorAll('section');
    var chapters = [];

    if (sections.length > 0) {
      sections.forEach(function (sec) {
        // Bỏ qua section cha chỉ chứa section con
        if (sec.querySelector(':scope > section')) return;
        var tEl = sec.querySelector(':scope > title');
        var chTitle = getXmlText(tEl) || ('Chương ' + (chapters.length + 1));
        var paras = [];
        sec.querySelectorAll('p, v').forEach(function (p) {
          var t = getXmlText(p);
          if (t) paras.push(t);
        });
        if (paras.length > 0) chapters.push({ title: chTitle, paras: paras });
      });
    }

    if (chapters.length === 0) {
      var allParas = [];
      body.querySelectorAll('p').forEach(function (p) {
        var t = getXmlText(p);
        if (t) allParas.push(t);
      });
      chapters.push({ title: bookTitle, paras: allParas.length ? allParas : ['(Không có nội dung)'] });
    }

    return {
      key: 'fb2-' + hashStr(bookTitle + '|' + file.size + '|' + chapters.length),
      title: bookTitle,
      chapters: chapters
    };
  }

  /* ---------- RTF (Rich Text Format) ---------- */
  function rtfToPlainText(rtf) {
    var skipGroups = {
      fonttbl: 1, colortbl: 1, stylesheet: 1, info: 1, pict: 1,
      object: 1, header: 1, footer: 1, generator: 1, themedata: 1,
      colorschememapping: 1, datastore: 1, fldinst: 1
    };
    var stack = []; // [{ skip, uc }]
    var uc = 1;
    var skip = false;
    var out = '';
    var i = 0;
    var n = rtf.length;

    while (i < n) {
      var ch = rtf[i];
      if (ch === '{') {
        stack.push({ skip: skip, uc: uc });
        i++;
      } else if (ch === '}') {
        var prev = stack.pop();
        if (prev) { skip = prev.skip; uc = prev.uc; }
        i++;
      } else if (ch === '\\') {
        i++;
        if (i >= n) break;
        var next = rtf[i];
        if (next === '\\' || next === '{' || next === '}') {
          if (!skip) out += next;
          i++;
        } else if (next === "'") {
          var hex = rtf.substr(i + 1, 2);
          i += 3;
          if (!skip && /^[0-9a-fA-F]{2}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
          }
        } else if (next === '*') {
          skip = true;
          i++;
        } else if (next === '\n' || next === '\r') {
          if (!skip) out += '\n';
          i++;
        } else {
          var m = rtf.slice(i).match(/^([a-zA-Z]+)(-?\d+)? ?/);
          if (m) {
            var word = m[1];
            var num = m[2] != null ? parseInt(m[2], 10) : null;
            i += m[0].length;
            if (skipGroups[word]) {
              skip = true;
            } else if (word === 'par' || word === 'line') {
              if (!skip) out += '\n';
            } else if (word === 'tab') {
              if (!skip) out += ' ';
            } else if (word === 'uc' && num != null) {
              uc = Math.max(0, num);
            } else if (word === 'u' && num != null) {
              if (!skip) {
                var code = num < 0 ? num + 65536 : num;
                out += String.fromCharCode(code);
              }
              i += uc;
            }
          } else {
            i++;
          }
        }
      } else if (ch === '\r' || ch === '\n') {
        i++;
      } else {
        if (!skip) out += ch;
        i++;
      }
    }
    return out;
  }

  async function parseRtf(file, baseTitle, textToChapters, hashStr) {
    var raw = await file.text();
    var plain = rtfToPlainText(raw);
    return {
      key: 'rtf-' + hashStr(baseTitle + '|' + file.size + '|' + plain.slice(0, 200)),
      title: baseTitle,
      chapters: textToChapters(plain, baseTitle)
    };
  }

  /* ---------- SRT / VTT (Phụ đề / Transcript) ---------- */
  async function parseSubtitle(file, baseTitle, hashStr) {
    var raw = await file.text();
    var blocks = raw.replace(/\r\n?/g, '\n').replace(/^WEBVTT[^\n]*\n+/i, '').split(/\n{2,}/);
    var lines = [];
    blocks.forEach(function (blk) {
      var rows = blk.split('\n').map(function (r) { return r.trim(); }).filter(Boolean);
      if (!rows.length) return;
      var textRows = rows.filter(function (r) {
        if (/^\d+$/.test(r)) return false;
        if (/-->/.test(r)) return false;
        if (/^(NOTE|STYLE|REGION)\b/i.test(r)) return false;
        return true;
      }).map(function (r) {
        return r.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      }).filter(Boolean);
      if (textRows.length) lines.push(textRows.join(' '));
    });

    // Gom mỗi 5 câu phụ đề thành 1 đoạn dễ đọc
    var paras = [];
    for (var i = 0; i < lines.length; i += 5) {
      paras.push(lines.slice(i, i + 5).join(' '));
    }
    if (!paras.length) paras.push('(Tệp phụ đề trống)');

    return {
      key: 'sub-' + hashStr(baseTitle + '|' + file.size + '|' + paras.length),
      title: baseTitle,
      chapters: [{ title: baseTitle, paras: paras }]
    };
  }

  /* ---------- CSV / TSV ---------- */
  async function parseCsv(file, baseTitle, hashStr) {
    var raw = await file.text();
    var delim = /\.tsv$/i.test(file.name || '') ? '\t' : ',';
    var rows = raw.replace(/\r\n?/g, '\n').split('\n').filter(function (r) { return r.trim(); });
    var paras = rows.map(function (row) {
      return row.split(delim).map(function (cell) {
        return cell.replace(/^"|"$/g, '').trim();
      }).filter(Boolean).join(' — ');
    }).filter(Boolean);

    if (!paras.length) paras.push('(Tệp trống)');
    return {
      key: 'csv-' + hashStr(baseTitle + '|' + file.size + '|' + paras.length),
      title: baseTitle,
      chapters: [{ title: baseTitle, paras: paras }]
    };
  }

  /* ---------- JSON ---------- */
  function collectJsonStrings(val, out) {
    if (val == null) return;
    if (typeof val === 'string') {
      var t = val.replace(/\s+/g, ' ').trim();
      if (t) out.push(t);
    } else if (Array.isArray(val)) {
      val.forEach(function (item) { collectJsonStrings(item, out); });
    } else if (typeof val === 'object') {
      Object.keys(val).forEach(function (k) {
        var v = val[k];
        if (typeof v === 'string' && v.trim()) {
          out.push(k + ': ' + v.replace(/\s+/g, ' ').trim());
        } else {
          collectJsonStrings(v, out);
        }
      });
    }
  }

  async function parseJson(file, baseTitle, hashStr) {
    var raw = await file.text();
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) {
      throw new Error('Tệp JSON không hợp lệ.');
    }
    var paras = [];
    collectJsonStrings(parsed, paras);
    if (!paras.length) paras.push('(Không tìm thấy chuỗi văn bản trong JSON)');
    return {
      key: 'json-' + hashStr(baseTitle + '|' + file.size + '|' + paras.length),
      title: baseTitle,
      chapters: [{ title: baseTitle, paras: paras }]
    };
  }

  /* ---------- PDF (pdf.js offline trong lib/) ---------- */
  async function parsePdf(file, baseTitle, hashStr) {
    if (!window.pdfjsLib) {
      throw new Error('Thiếu thư viện lib/pdf.min.js để đọc tệp PDF.');
    }
    var workerUrl = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL)
      ? chrome.runtime.getURL('lib/pdf.worker.min.js')
      : 'lib/pdf.worker.min.js';
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

    var buf = await file.arrayBuffer();
    var pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    var numPages = pdf.numPages || 0;
    if (numPages <= 0) throw new Error('Tệp PDF không có trang nào.');

    var bookTitle = baseTitle;
    try {
      var meta = await pdf.getMetadata();
      if (meta && meta.info && meta.info.Title && String(meta.info.Title).trim()) {
        bookTitle = String(meta.info.Title).trim();
      }
    } catch (e) {}

    var pageParas = [];
    var totalChars = 0;
    var heightHist = {};

    function isItemBold(it, styles) {
      var fn = it.fontName || '';
      var fam = (styles && styles[fn] && styles[fn].fontFamily) ? String(styles[fn].fontFamily) : '';
      return /bold|black|heavy|demi|semibold|extrabold/i.test(fn + ' ' + fam);
    }
    function isItemItalic(it, styles) {
      var fn = it.fontName || '';
      var fam = (styles && styles[fn] && styles[fn].fontFamily) ? String(styles[fn].fontFamily) : '';
      return /italic|oblique|\bsl\b/i.test(fn + ' ' + fam);
    }

    for (var p = 1; p <= numPages; p++) {
      var page = await pdf.getPage(p);
      var tc = await page.getTextContent();
      var items = (tc && tc.items) || [];
      var styles = (tc && tc.styles) || {};
      var paras = [];
      var curLine = '';
      var curLineMaxH = 0;
      var curLineChars = 0;
      var curLineBoldChars = 0;
      var curLineItalicChars = 0;
      var curPara = '';
      var curParaMaxH = 0;
      var curParaChars = 0;
      var curParaBoldChars = 0;
      var curParaItalicChars = 0;
      var lastY = null;
      var lastH = 12;

      function isListOrIndexBreak(prevLine, nextLine) {
        if (!prevLine) return false;
        if (/^[-•●▪◦*–—]\s+/.test(nextLine || '')) return true;
        if (/^\d{1,3}[.)]\s+/.test(nextLine || '')) return true;
        // Mục chỉ mục (Index) hoặc mục lục (TOC) kết thúc bằng số trang, ví dụ: "Objections, honoring, 235"
        if (/(?:,\s*|\s+\.{2,}\s*)\d{1,4}(?:[–-]\d{1,4})?[;,]?$/.test(prevLine)) return true;
        if (/[;]$/.test(prevLine) && prevLine.length <= 120) return true;
        return false;
      }

      function flushLineToPara() {
        var trimmedLine = curLine.replace(/\s+/g, ' ').trim();
        if (trimmedLine) {
          if (curPara) {
            if (/[\p{L}]-\s*$/u.test(curPara)) curPara = curPara.replace(/-\s*$/, '') + trimmedLine;
            else curPara += ' ' + trimmedLine;
          } else {
            curPara = trimmedLine;
          }
          if (curLineMaxH > curParaMaxH) curParaMaxH = curLineMaxH;
          curParaChars += curLineChars;
          curParaBoldChars += curLineBoldChars;
          curParaItalicChars += curLineItalicChars;
        }
        curLine = '';
        curLineMaxH = 0;
        curLineChars = 0;
        curLineBoldChars = 0;
        curLineItalicChars = 0;
      }

      function flushPara() {
        var t = curPara.trim();
        if (t) {
          paras.push({
            text: t,
            maxH: curParaMaxH || 12,
            isBold: curParaChars > 0 && (curParaBoldChars / curParaChars) >= 0.72,
            isItalic: curParaChars > 0 && (curParaItalicChars / curParaChars) >= 0.72
          });
        }
        curPara = '';
        curParaMaxH = 0;
        curParaChars = 0;
        curParaBoldChars = 0;
        curParaItalicChars = 0;
      }

      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var str = (it.str || '');
        if (!str && !it.hasEOL) continue;
        var y = (it.transform && typeof it.transform[5] === 'number') ? it.transform[5] : lastY;
        var h = (it.height && it.height > 0) ? it.height : (it.transform ? Math.abs(it.transform[0]) || 12 : 12);

        var newLine = (lastY !== null && y !== null && Math.abs(y - lastY) > Math.max(3, lastH * 0.45));
        if (newLine) {
          var prevTrim = curLine.replace(/\s+/g, ' ').trim();
          var nextPeek = str.replace(/\s+/g, ' ').trim();
          var colJump = (lastY !== null && y !== null && (y - lastY) > Math.max(lastH, h) * 2.5);
          var gap = Math.abs(lastY - y);
          var isParaBreak = colJump || gap > Math.max(lastH, h) * 1.45 || isListOrIndexBreak(prevTrim, nextPeek);
          flushLineToPara();
          if (isParaBreak) flushPara();
        }

        curLine += str;
        var sLen = str.trim().length;
        if (sLen > 0) {
          var bucket = Math.round(h * 2) / 2;
          heightHist[bucket] = (heightHist[bucket] || 0) + sLen;
          if (h > curLineMaxH) curLineMaxH = h;
          curLineChars += sLen;
          if (isItemBold(it, styles)) curLineBoldChars += sLen;
          if (isItemItalic(it, styles)) curLineItalicChars += sLen;
        }
        if (it.hasEOL) {
          var elTrim = curLine.replace(/\s+/g, ' ').trim();
          flushLineToPara();
          if (isListOrIndexBreak(elTrim, '')) flushPara();
        }
        if (y !== null) lastY = y;
        lastH = h;
      }

      flushLineToPara();
      flushPara();

      var pageLen = 0;
      paras.forEach(function (pm) { pageLen += pm.text.length; });
      totalChars += pageLen;
      if (paras.length) pageParas.push({ page: p, paras: paras });
    }

    if (totalChars < 10) {
      throw new Error('Không trích xuất được chữ từ tệp PDF này (có thể là PDF dạng ảnh/scan cần OCR).');
    }

    // Xác định cỡ chữ thân bài phổ biến nhất (bodySize)
    var bodySize = 11;
    var bestWeight = 0;
    Object.keys(heightHist).forEach(function (k) {
      if (heightHist[k] > bestWeight) {
        bestWeight = heightHist[k];
        bodySize = Number(k) || 11;
      }
    });

    function buildChapterFromPages(title, segPages) {
      var texts = [];
      var blocks = [];
      segPages.forEach(function (pp) {
        pp.paras.forEach(function (pm) {
          var t = pm.text;
          texts.push(t);
          if (/^[-•●▪◦*–—]\s+/.test(t)) {
            blocks.push({ type: 'li', ordered: false, text: t.replace(/^[-•●▪◦*–—]\s+/, '').trim() });
          } else if (/^\d{1,3}[.)]\s+/.test(t) && t.length <= 420) {
            blocks.push({ type: 'li', ordered: true, text: t.replace(/^\d{1,3}[.)]\s+/, '').trim() });
          } else if (t.length <= 160 && pm.maxH >= bodySize * 1.32 && !/[.;,]$/.test(t)) {
            blocks.push({ type: 'h', level: 3, text: t });
          } else if (t.length <= 140 && (pm.maxH >= bodySize * 1.15 || pm.isBold) && !/[.;,]$/.test(t)) {
            blocks.push({ type: 'h', level: 4, text: t });
          } else if (pm.isItalic && t.length >= 60) {
            blocks.push({ type: 'quote', text: t });
          } else {
            var blk = { type: 'p', text: t };
            if (pm.isBold) blk.bold = true;
            if (pm.isItalic) blk.italic = true;
            blocks.push(blk);
          }
        });
      });
      return { title: title, paras: texts, blocks: blocks };
    }

    var outlineChapters = [];
    try {
      var rawOutline = await pdf.getOutline();
      if (Array.isArray(rawOutline) && rawOutline.length) {
        var flatOutline = [];
        async function walkOutline(nodes, depth) {
          if (!Array.isArray(nodes) || depth > 2) return;
          for (var n = 0; n < nodes.length; n++) {
            var node = nodes[n];
            if (!node) continue;
            var title = String(node.title || '').replace(/\s+/g, ' ').trim();
            var pageNum = null;
            try {
              var dest = node.dest;
              if (typeof dest === 'string') dest = await pdf.getDestination(dest);
              if (Array.isArray(dest) && dest[0]) {
                var pIdx = await pdf.getPageIndex(dest[0]);
                if (typeof pIdx === 'number' && pIdx >= 0 && pIdx < numPages) {
                  pageNum = pIdx + 1;
                }
              }
            } catch (e) {}
            if (title && pageNum !== null) {
              flatOutline.push({ title: title, page: pageNum, depth: depth, order: flatOutline.length });
            }
            if (Array.isArray(node.items) && node.items.length) {
              await walkOutline(node.items, depth + 1);
            }
          }
        }
        await walkOutline(rawOutline, 0);

        // Sắp xếp theo số trang và gộp mục trùng trang bắt đầu
        flatOutline.sort(function (a, b) {
          return a.page !== b.page ? (a.page - b.page) : (a.order - b.order);
        });
        var dedupOutline = [];
        for (var d = 0; d < flatOutline.length; d++) {
          var cur = flatOutline[d];
          var prev = dedupOutline.length ? dedupOutline[dedupOutline.length - 1] : null;
          if (prev && prev.page === cur.page) {
            if (cur.depth > prev.depth && prev.title.indexOf(cur.title) === -1 && cur.title.length < 100) {
              prev.title = prev.title + ' — ' + cur.title;
            }
            continue;
          }
          dedupOutline.push({ title: cur.title, page: cur.page, depth: cur.depth });
        }

        if (dedupOutline.length >= 2) {
          var firstMark = dedupOutline[0].page;
          if (firstMark > 1) {
            var frontPages = pageParas.filter(function (pp) { return pp.page < firstMark; });
            if (frontPages.length) {
              var fpStart = frontPages[0].page;
              var fpEnd = frontPages[frontPages.length - 1].page;
              var fpTitle = fpStart === fpEnd ? ('Trang ' + fpStart) : ('Trang ' + fpStart + '–' + fpEnd);
              outlineChapters.push(buildChapterFromPages(fpTitle, frontPages));
            }
          }

          for (var c = 0; c < dedupOutline.length; c++) {
            var startP = dedupOutline[c].page;
            var endP = (c + 1 < dedupOutline.length) ? (dedupOutline[c + 1].page - 1) : numPages;
            if (endP < startP) continue;
            var segPages = pageParas.filter(function (pp) { return pp.page >= startP && pp.page <= endP; });
            if (!segPages.length) continue;
            outlineChapters.push(buildChapterFromPages(dedupOutline[c].title, segPages));
          }
        }
      }
    } catch (e) {}

    var chapters = [];
    if (outlineChapters.length >= 2) {
      chapters = outlineChapters;
    } else if (pageParas.length <= 15) {
      pageParas.forEach(function (pp) {
        chapters.push(buildChapterFromPages('Trang ' + pp.page, [pp]));
      });
    } else {
      var groupSize = 10;
      for (var k = 0; k < pageParas.length; k += groupSize) {
        var chunk = pageParas.slice(k, k + groupSize);
        var pStart = chunk[0].page;
        var pEnd = chunk[chunk.length - 1].page;
        var cTitle = pStart === pEnd ? ('Trang ' + pStart) : ('Trang ' + pStart + '–' + pEnd);
        chapters.push(buildChapterFromPages(cTitle, chunk));
      }
    }

    return {
      key: 'pdf-' + hashStr(bookTitle + '|' + file.size + '|' + numPages),
      title: bookTitle,
      totalPdfPages: numPages,
      chapters: chapters
    };
  }

  /* ---------- ZIP (tự mở ebook đầu tiên bên trong) ---------- */
  async function parseZip(file, parseFileFn) {
    if (!window.JSZip) throw new Error('Thiếu thư viện JSZip để mở tệp ZIP.');
    var zip = await JSZip.loadAsync(file);
    var supportedRe = /\.(pdf|epub|docx|odt|fb2|rtf|txt|text|md|markdown|html?|xhtml|srt|vtt|csv|tsv|json)$/i;
    var names = Object.keys(zip.files).filter(function (n) {
      return !zip.files[n].dir && !/^__MACOSX\//i.test(n) && supportedRe.test(n);
    });
    if (!names.length) {
      throw new Error('Không tìm thấy tệp sách/văn bản được hỗ trợ bên trong tệp ZIP.');
    }
    var pick = names[0];
    var blob = await zip.file(pick).async('blob');
    var innerFile = new File([blob], pick.split('/').pop(), { type: blob.type || '' });
    return parseFileFn(innerFile);
  }

  window.Formats = {
    parseDocx: parseDocx,
    parseOdt: parseOdt,
    parseFb2: parseFb2,
    parseRtf: parseRtf,
    parseSubtitle: parseSubtitle,
    parseCsv: parseCsv,
    parseJson: parseJson,
    parsePdf: parsePdf,
    parseZip: parseZip
  };
})();
