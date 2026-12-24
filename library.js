/*
 * library.js - Tủ sách cá nhân & Kho từ vựng (IndexedDB cục bộ).
 *
 * Lưu trữ:
 * - books: { key, title, chapters, ch, si, totalChars, readChars, updatedAt }
 * - vocab: { id, word, meaning, context, bookTitle, savedAt }
 */
(function () {
  'use strict';

  var DB_NAME = 'ebook-reader-library';
  var DB_VER = 1;

  function openDb() {
    return new Promise(function (res, rej) {
      if (typeof indexedDB === 'undefined') {
        rej(new Error('Trình duyệt không hỗ trợ IndexedDB.'));
        return;
      }
      var r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = function () {
        var db = r.result;
        if (!db.objectStoreNames.contains('books')) {
          var bs = db.createObjectStore('books', { keyPath: 'key' });
          bs.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('vocab')) {
          var vs = db.createObjectStore('vocab', { keyPath: 'id' });
          vs.createIndex('savedAt', 'savedAt', { unique: false });
        }
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }

  function runTx(store, mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(store, mode);
        var req = fn(tx.objectStore(store));
        tx.oncomplete = function () { db.close(); res(req ? req.result : undefined); };
        tx.onerror = tx.onabort = function () {
          db.close();
          rej(tx.error || new Error('Lỗi truy cập bộ nhớ cục bộ.'));
        };
      });
    });
  }

  function calcTotalChars(chapters) {
    var total = 0;
    (chapters || []).forEach(function (c) {
      (c.paras || []).forEach(function (p) { total += (p || '').length; });
    });
    return total;
  }

  function calcProgress(chapters, ch, si) {
    var total = 0, done = 0;
    (chapters || []).forEach(function (c, ci) {
      var len = (c.title || '').length;
      (c.paras || []).forEach(function (p) { len += (p || '').length; });
      if (ci < ch) done += len;
      total += len;
    });
    if (total <= 0) return 0;
    if (chapters && chapters[ch]) {
      var curLen = (chapters[ch].title || '').length;
      var curParas = chapters[ch].paras || [];
      curParas.forEach(function (p) { curLen += (p || '').length; });
      var approxSentences = Math.max(1, curParas.length * 2);
      done += Math.min(curLen, curLen * (si / approxSentences));
    }
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
  }

  var Library = {
    saveBook: function (book, ch, si, pctOverride) {
      if (!book || !book.key || !book.chapters) return Promise.resolve();
      var totalChars = calcTotalChars(book.chapters);
      var pct = typeof pctOverride === 'number' ? pctOverride : calcProgress(book.chapters, ch || 0, si || 0);
      var rec = {
        key: book.key,
        title: book.title || 'Ebook',
        chapters: book.chapters,
        chapterCount: book.chapters.length,
        totalChars: totalChars,
        ch: ch || 0,
        si: si || 0,
        pct: Math.max(0, Math.min(100, Math.round(pct))),
        updatedAt: Date.now()
      };
      return runTx('books', 'readwrite', function (s) { return s.put(rec); });
    },

    updateProgress: function (key, ch, si, pct) {
      if (!key) return Promise.resolve();
      return runTx('books', 'readwrite', function (s) {
        var g = s.get(key);
        g.onsuccess = function () {
          var rec = g.result;
          if (!rec) return;
          rec.ch = ch || 0;
          rec.si = si || 0;
          rec.pct = Math.max(0, Math.min(100, Math.round(pct || 0)));
          rec.updatedAt = Date.now();
          s.put(rec);
        };
        return g;
      });
    },

    getBook: function (key) {
      return runTx('books', 'readonly', function (s) { return s.get(key); });
    },

    listBooks: function () {
      return runTx('books', 'readonly', function (s) { return s.getAll(); }).then(function (arr) {
        return (arr || []).map(function (b) {
          return {
            key: b.key,
            title: b.title,
            chapterCount: b.chapterCount || (b.chapters ? b.chapters.length : 0),
            ch: b.ch || 0,
            si: b.si || 0,
            pct: b.pct || 0,
            updatedAt: b.updatedAt || 0
          };
        }).sort(function (a, b) { return b.updatedAt - a.updatedAt; });
      });
    },

    removeBook: function (key) {
      return runTx('books', 'readwrite', function (s) { return s.delete(key); });
    },

    saveWord: function (entry) {
      var word = String((entry && entry.word) || '').trim();
      if (!word) return Promise.resolve();
      var id = word.toLowerCase();
      var rec = {
        id: id,
        word: word,
        meaning: String((entry && entry.meaning) || '').trim(),
        context: String((entry && entry.context) || '').trim().slice(0, 220),
        bookTitle: String((entry && entry.bookTitle) || '').trim(),
        savedAt: Date.now()
      };
      return runTx('vocab', 'readwrite', function (s) { return s.put(rec); });
    },

    listWords: function () {
      return runTx('vocab', 'readonly', function (s) { return s.getAll(); }).then(function (arr) {
        return (arr || []).sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
      });
    },

    removeWord: function (id) {
      return runTx('vocab', 'readwrite', function (s) { return s.delete(id); });
    },

    clearWords: function () {
      return runTx('vocab', 'readwrite', function (s) { return s.clear(); });
    }
  };

  window.Library = Library;
})();
