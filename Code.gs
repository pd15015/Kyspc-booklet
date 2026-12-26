/**
 * KYSPC 주보·책자 플립북 — Google Sheets + Google Drive + Apps Script 웹앱
 *
 * 시트 (컨테이너 바인딩: 'KYSPC 주보·책자 라이브러리')
 *  - Books    : id | category | title | date | description | coverFileId | coverUrl |
 *               driveFileId | pdfUrl | downloadUrl | pageCount | tocJson | featured | createdAt | hidden
 *  - Settings : key | value
 *               (siteTitle, subtitle, bannerNote, adminPin — adminPin 은 시트에만 두고 API 로 내보내지 않음)
 * 드라이브 폴더: KYSPC_주보책자 (링크가 있는 사람은 보기 가능)
 *
 * API (GET · POST 모두 지원, GET 에 callback=함수명 을 주면 JSONP)
 *  - ?api=list[&pin=<관리자 PIN>&includeHidden=1]   → settings · books (featured → date → createdAt 순)
 *  - ?api=pdf_info&id=<책 id>                       → { size, chunkSize, chunks }
 *  - ?api=pdf_chunk&id=<책 id>&start=<byte>&size=<byte> → { data (base64), start, length, total, done }
 *  - ?api=pdf&id=<책 id>                            → 작은 PDF(≤8MB) 한 번에 base64 JSON
 *  - POST { action:'upload_pdf', pin, category, title, date, description, featured,
 *           pageCount, tocJson, filename, dataBase64, coverBase64 }
 *  - POST { action:'upload_start', pin, filename, size }          → { token, chunkSize }
 *  - POST { action:'upload_chunk', pin, token, index, dataBase64 }
 *  - POST { action:'upload_finish', pin, token, category, title, date, description,
 *           featured, pageCount, tocJson, filename, coverBase64 }
 *  - POST { action:'update_book', pin, id, ...fields }
 *  - POST { action:'delete_book', pin, id, purge? }  → 숨김(기본) + 드라이브 휴지통 / purge 면 행 삭제
 *  - POST { action:'save_settings', pin, siteTitle, subtitle, bannerNote, adminPin? }
 *  - POST { action:'verify_pin', pin }
 *  - GET/POST ?api=sync_drive&pin=<PIN>              → 드라이브 폴더에 바로 넣은 PDF 를 Books 에 추가
 */

var TZ = 'America/New_York';
var BOOKS_SHEET = 'Books';
var SETTINGS_SHEET = 'Settings';
var FOLDER_NAME = 'KYSPC_주보책자';

var DEFAULT_ADMIN_PIN = 'ADMIN_PIN_HERE';   // 라이브 배포본의 실제 PIN 은 시트 Settings.adminPin 에 있습니다.

var BOOKS_HEADERS = [
  'id', 'category', 'title', 'date', 'description', 'coverFileId', 'coverUrl',
  'driveFileId', 'pdfUrl', 'downloadUrl', 'pageCount', 'tocJson', 'featured', 'createdAt', 'hidden'
];
var SETTINGS_HEADERS = ['key', 'value'];

var DEFAULT_SETTINGS = {
  siteTitle: 'KYSPC 주보·책자',
  subtitle: '코이노스영생장로교회 디지털 서재',
  bannerNote: '',
  adminPin: 'ADMIN_PIN_HERE'
};

var CATEGORIES = ['주보', '책자', '보고서', '수련회', '기타'];
var CHUNK_BYTES = 1572864;                 // 1.5MB raw per chunk (base64 ~2MB)
var MAX_PDF_BYTES = 30 * 1024 * 1024;      // 30MB 상한
var MAX_SINGLE_BYTES = 8 * 1024 * 1024;    // ?api=pdf 단일 응답 상한
var MAX_COVER_BYTES = 2 * 1024 * 1024;
var MAX_TOC_ENTRIES = 200;
var LIMIT_TITLE = 140;
var LIMIT_DESC = 600;
var LIMIT_SITETITLE = 60;
var LIMIT_SUBTITLE = 80;
var LIMIT_BANNER = 300;

/* ─────────────────────────  웹앱 진입점  ───────────────────────── */

function doGet(e) {
  return respond_(e, true);
}

function doPost(e) {
  return respond_(e, false);
}

function respond_(e, isGet) {
  var params = {};
  var p = (e && e.parameter) ? e.parameter : {};
  for (var k in p) {
    if (p[k] !== '' && p[k] !== null && p[k] !== undefined) params[k] = p[k];
  }
  if (!isGet && e && e.postData && e.postData.contents) {
    var body = null;
    try { body = JSON.parse(e.postData.contents); } catch (err) { body = null; }
    if (body && typeof body === 'object') {
      for (var b in body) params[b] = body[b];
    }
  }

  var out;
  try {
    out = route_(params);
  } catch (err) {
    out = { ok: false, error: '서버 오류: ' + errText_(err) };
  }

  var json = JSON.stringify(out);
  var cb = String(params.callback || '').trim();
  if (cb && /^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function route_(params) {
  var api = String(params.api || params.action || 'list').trim().toLowerCase();
  if (!api || api === 'list') return list_(params);
  if (api === 'pdf_info' || api === 'pdfinfo') return pdfInfo_(params);
  if (api === 'pdf_chunk' || api === 'pdfchunk') return pdfChunk_(params);
  if (api === 'pdf') return pdfFull_(params);
  if (api === 'upload_pdf' || api === 'uploadpdf') return uploadPdf_(params);
  if (api === 'upload_start' || api === 'uploadstart') return uploadStart_(params);
  if (api === 'upload_chunk' || api === 'uploadchunk') return uploadChunk_(params);
  if (api === 'upload_finish' || api === 'uploadfinish') return uploadFinish_(params);
  if (api === 'update_book' || api === 'updatebook') return updateBook_(params);
  if (api === 'delete_book' || api === 'deletebook') return deleteBook_(params);
  if (api === 'save_settings' || api === 'savesettings') return saveSettings_(params);
  if (api === 'verify_pin' || api === 'verifypin') return verifyPin_(params);
  if (api === 'sync_drive' || api === 'syncdrive') return syncDrive_(params);
  return { ok: false, error: '알 수 없는 요청입니다: ' + api };
}

function errText_(err) {
  try { return String((err && err.message) ? err.message : err); } catch (e) { return 'unknown'; }
}

/* ─────────────────────────  설정·시트  ───────────────────────── */

function getSs_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
    if (id) ss = SpreadsheetApp.openById(id);
  }
  if (!ss) throw new Error('스프레드시트에 바인딩되어 있지 않습니다.');
  return ss;
}

function getSheet_(name, headers) {
  var ss = getSs_();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  } else if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  // 날짜(YYYY-MM-DD)·JSON 문자열이 시트에 의해 날짜/숫자로 바뀌지 않도록 본문 서식을 텍스트로 둔다.
  try {
    var rows = Math.max(sh.getMaxRows() - 1, 1);
    sh.getRange(2, 1, rows, headers.length).setNumberFormat('@');
  } catch (e) {}
  return sh;
}

function readObjects_(name, headers) {
  var sh = getSheet_(name, headers);
  var lastRow = sh.getLastRow();
  var lastCol = Math.max(headers.length, sh.getLastColumn());
  if (lastRow < 2) return [];
  var values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  var sheetHeaders = values[0].map(function (h) { return String(h).trim(); });
  var idx = {};
  for (var c = 0; c < sheetHeaders.length; c++) {
    if (sheetHeaders[c]) idx[sheetHeaders[c]] = c;
  }
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var obj = { _row: r + 1 };
    var empty = true;
    for (var h = 0; h < headers.length; h++) {
      var key = headers[h];
      var ci = idx[key];
      var v = (ci === undefined) ? '' : row[ci];
      if (v !== '' && v !== null && v !== undefined) empty = false;
      obj[key] = v;
    }
    if (!empty) out.push(obj);
  }
  return out;
}

function appendObject_(name, headers, obj) {
  var sh = getSheet_(name, headers);
  var row = headers.map(function (h) {
    var v = obj[h];
    return (v === undefined || v === null) ? '' : v;
  });
  sh.appendRow(row);
  return sh.getLastRow();
}

function setCell_(name, headers, rowNumber, key, value) {
  var sh = getSheet_(name, headers);
  var col = headers.indexOf(key) + 1;
  if (col < 1) return;
  sh.getRange(rowNumber, col).setValue(value === undefined || value === null ? '' : value);
}

function readSettings_() {
  var out = {};
  for (var k in DEFAULT_SETTINGS) out[k] = DEFAULT_SETTINGS[k];
  var rows = readObjects_(SETTINGS_SHEET, SETTINGS_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    var key = String(rows[i].key || '').trim();
    if (!key) continue;
    var val = rows[i].value;
    if (val instanceof Date) {
      out[key] = Utilities.formatDate(val, TZ, 'yyyy-MM-dd');
    } else {
      out[key] = String(val === undefined || val === null ? '' : val);
    }
  }
  return out;
}

function writeSetting_(key, value) {
  var sh = getSheet_(SETTINGS_SHEET, SETTINGS_HEADERS);
  var rows = readObjects_(SETTINGS_SHEET, SETTINGS_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].key).trim() === key) {
      sh.getRange(rows[i]._row, 2).setValue(String(value));
      return;
    }
  }
  sh.appendRow([key, String(value)]);
}

function publicSettings_(settings) {
  return {
    siteTitle: settings.siteTitle || DEFAULT_SETTINGS.siteTitle,
    subtitle: settings.subtitle || DEFAULT_SETTINGS.subtitle,
    bannerNote: settings.bannerNote || ''
  };
}

function getAdminPin_() {
  try {
    var prop = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN');
    if (prop) return String(prop).trim();
  } catch (e) {}
  try {
    var rows = readObjects_(SETTINGS_SHEET, SETTINGS_HEADERS);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].key).trim() === 'adminPin') {
        var v = String(rows[i].value === undefined || rows[i].value === null ? '' : rows[i].value).trim();
        if (v) return v;
      }
    }
  } catch (e2) {}
  return DEFAULT_ADMIN_PIN;
}

function isAdminPin_(pin) {
  var p = String(pin === undefined || pin === null ? '' : pin).trim();
  if (!p) return false;
  var want = getAdminPin_();
  if (!want || want === 'ADMIN_PIN_HERE') return false;
  return p === want;
}

function pinError_() {
  return { ok: false, error: '관리자 PIN이 맞지 않습니다.', code: 'bad_pin' };
}

/* ─────────────────────────  최초 세팅  ───────────────────────── */

function setup() {
  var r = ensureSetup_();
  Logger.log(JSON.stringify(r));
  return r;
}

function ensureSetup_() {
  var ss = getSs_();
  var created = [];

  if (!ss.getSheetByName(SETTINGS_SHEET)) {
    getSheet_(SETTINGS_SHEET, SETTINGS_HEADERS);
    for (var k in DEFAULT_SETTINGS) writeSetting_(k, DEFAULT_SETTINGS[k]);
    created.push(SETTINGS_SHEET);
  } else {
    getSheet_(SETTINGS_SHEET, SETTINGS_HEADERS);
    var haveKeys = {};
    var settingRows = readObjects_(SETTINGS_SHEET, SETTINGS_HEADERS);
    for (var r = 0; r < settingRows.length; r++) haveKeys[String(settingRows[r].key || '').trim()] = true;
    for (var k2 in DEFAULT_SETTINGS) {
      if (!haveKeys[k2]) writeSetting_(k2, DEFAULT_SETTINGS[k2]);
    }
  }

  if (!ss.getSheetByName(BOOKS_SHEET)) {
    getSheet_(BOOKS_SHEET, BOOKS_HEADERS);
    created.push(BOOKS_SHEET);
  } else {
    getSheet_(BOOKS_SHEET, BOOKS_HEADERS);
  }

  // 기본으로 생긴 빈 Sheet1 정리
  var dflt = ss.getSheetByName('Sheet1');
  if (dflt && dflt.getLastRow() <= 1 && ss.getSheets().length > 1) {
    try { ss.deleteSheet(dflt); } catch (e) {}
  }

  var folder = ensureFolder_();
  return {
    ok: true,
    created: created,
    folderId: folder.getId(),
    folderUrl: folder.getUrl(),
    sheetUrl: ss.getUrl(),
    settings: publicSettings_(readSettings_()),
    books: readBooks_(true).length
  };
}

function ensureFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('FOLDER_ID');
  if (id) {
    try {
      var f0 = DriveApp.getFolderById(id);
      if (f0 && !f0.isTrashed()) return f0;
    } catch (e) {}
  }
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  var folder = null;
  if (it.hasNext()) folder = it.next();
  else folder = DriveApp.createFolder(FOLDER_NAME);

  try {
    folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {}
  try { props.setProperty('FOLDER_ID', folder.getId()); } catch (e2) {}
  return folder;
}

function folderUrl_() {
  try {
    var id = PropertiesService.getScriptProperties().getProperty('FOLDER_ID');
    if (id) return 'https://drive.google.com/drive/folders/' + id;
  } catch (e) {}
  try { return ensureFolder_().getUrl(); } catch (e2) { return ''; }
}

/* ─────────────────────────  읽기 도우미  ───────────────────────── */

function cleanText_(v, max) {
  var s = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (max && s.length > max) s = s.substring(0, max);
  return s;
}

function boolFrom_(v) {
  if (v === true) return true;
  if (v === false) return false;
  var s = String(v === undefined || v === null ? '' : v).trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'y' || s === '예';
}

function fmtDate_(v) {
  if (v instanceof Date) {
    try { return Utilities.formatDate(v, TZ, 'yyyy-MM-dd'); } catch (e) {}
  }
  return normalizeDate_(v);
}

function normalizeDate_(v) {
  if (v instanceof Date) {
    try { return Utilities.formatDate(v, TZ, 'yyyy-MM-dd'); } catch (e) {}
  }
  var s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) return '';
  var m = s.match(/^(\d{4})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{1,2})$/);
  if (!m) {
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  }
  if (m) {
    var mm = ('0' + m[2]).slice(-2);
    var dd = ('0' + m[3]).slice(-2);
    return m[1] + '-' + mm + '-' + dd;
  }
  return '';
}

function toIso_(v) {
  if (v instanceof Date) {
    try { return v.toISOString(); } catch (e) {}
  }
  return String(v === undefined || v === null ? '' : v);
}

function todayStr_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

function normCategory_(v) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  for (var i = 0; i < CATEGORIES.length; i++) {
    if (CATEGORIES[i] === s) return s;
  }
  return '기타';
}

function normalizeTocJson_(v) {
  if (v === undefined || v === null || v === '') return '';
  var arr = v;
  if (typeof v === 'string') {
    var s = v.trim();
    if (!s) return '';
    try { arr = JSON.parse(s); } catch (e) { return ''; }
  }
  if (arr && arr.entries && !arr.length) arr = arr.entries;
  if (!arr || typeof arr.length !== 'number') return '';
  var out = [];
  for (var i = 0; i < arr.length && out.length < MAX_TOC_ENTRIES; i++) {
    var it = arr[i];
    if (!it) continue;
    var title = cleanText_(it.title !== undefined ? it.title : it.t, 120);
    var page = parseInt(it.page !== undefined ? it.page : it.p, 10);
    if (!title && !(page > 0)) continue;
    if (!(page > 0)) page = 1;
    out.push({ title: title || ('페이지 ' + page), page: page });
  }
  return out.length ? JSON.stringify(out) : '';
}

function buildBook_(raw, includeHidden) {
  var row = raw;
  var cat = normCategory_(row.category);
  var id = cleanText_(row.id, 40);
  var coverFileId = cleanText_(row.coverFileId, 80);
  var coverUrl = cleanText_(row.coverUrl, 300);
  if (!coverUrl && coverFileId) coverUrl = 'https://drive.google.com/thumbnail?id=' + coverFileId + '&sz=w600';
  var pageCount = parseInt(row.pageCount, 10);
  if (!(pageCount > 0)) pageCount = 0;
  return {
    id: id,
    category: cat,
    title: cleanText_(row.title, LIMIT_TITLE) || '제목 없는 책자',
    date: fmtDate_(row.date),
    description: cleanText_(row.description, LIMIT_DESC),
    coverUrl: coverUrl,
    pdfUrl: cleanText_(row.pdfUrl, 200),
    downloadUrl: cleanText_(row.downloadUrl, 200) || (row.driveFileId ? 'https://drive.google.com/uc?export=download&id=' + row.driveFileId : ''),
    pageCount: pageCount,
    tocJson: (typeof row.tocJson === 'string') ? row.tocJson : '',
    featured: boolFrom_(row.featured),
    createdAt: toIso_(row.createdAt),
    hidden: boolFrom_(row.hidden),
    _row: raw._row,
    _driveFileId: cleanText_(row.driveFileId, 80),
    _coverFileId: coverFileId
  };
}

function publicBook_(b) {
  return {
    id: b.id,
    category: b.category,
    title: b.title,
    date: b.date,
    description: b.description,
    coverUrl: b.coverUrl,
    pdfUrl: b.pdfUrl,
    downloadUrl: b.downloadUrl,
    pageCount: b.pageCount,
    tocJson: b.tocJson,
    featured: b.featured,
    createdAt: b.createdAt,
    hidden: b.hidden
  };
}

function readBooks_(includeHidden) {
  var rows = readObjects_(BOOKS_SHEET, BOOKS_HEADERS);
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var b = buildBook_(rows[i], includeHidden);
    if (!b.id) continue;
    if (!includeHidden && b.hidden) continue;
    out.push(b);
  }
  return out;
}

function sortBooks_(list) {
  return list.sort(function (a, b) {
    if (!!a.featured !== !!b.featured) return a.featured ? -1 : 1;
    if (a.date !== b.date) return (a.date < b.date) ? 1 : -1;
    var ac = String(a.createdAt || ''), bc = String(b.createdAt || '');
    if (ac !== bc) return (ac < bc) ? 1 : -1;
    return 0;
  });
}

function findBookRow_(id, includeHidden) {
  var rows = readObjects_(BOOKS_SHEET, BOOKS_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    var b = buildBook_(rows[i], includeHidden);
    if (b.id === String(id || '').trim()) {
      if (!includeHidden && b.hidden) return null;
      return b;
    }
  }
  return null;
}

function makeId_(prefix) {
  var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  var s = '';
  for (var i = 0; i < 8; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return prefix + '_' + s;
}

/* ─────────────────────────  목록  ───────────────────────── */

function list_(params) {
  var admin = isAdminPin_(params.pin);
  var includeHidden = admin && boolFrom_(params.includeHidden);
  var books = sortBooks_(readBooks_(includeHidden));
  var pub = [];
  for (var i = 0; i < books.length; i++) pub.push(publicBook_(books[i]));
  return {
    ok: true,
    settings: publicSettings_(readSettings_()),
    books: pub,
    meta: {
      count: pub.length,
      categories: CATEGORIES,
      folderUrl: folderUrl_(),
      isAdmin: admin
    }
  };
}

function verifyPin_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  return { ok: true, admin: true };
}

/* ─────────────────────────  PDF 읽기 (CORS 안전)  ───────────────────────── */

function pdfInfo_(params) {
  var b = findBookRow_(params.id, false);
  if (!b) return { ok: false, error: '책을 찾을 수 없습니다.', code: 'not_found' };
  if (!b._driveFileId) return { ok: false, error: 'PDF 파일이 연결되어 있지 않습니다.', code: 'no_file' };
  var file;
  try { file = DriveApp.getFileById(b._driveFileId); } catch (e) {
    return { ok: false, error: 'PDF 파일을 열 수 없습니다.', code: 'no_file' };
  }
  var size = file.getSize();
  var chunks = Math.max(1, Math.ceil(size / CHUNK_BYTES));
  return {
    ok: true,
    id: b.id,
    title: b.title,
    size: size,
    chunkSize: CHUNK_BYTES,
    chunks: chunks,
    pageCount: b.pageCount
  };
}

function pdfChunk_(params) {
  var b = findBookRow_(params.id, false);
  if (!b) return { ok: false, error: '책을 찾을 수 없습니다.', code: 'not_found' };
  if (!b._driveFileId) return { ok: false, error: 'PDF 파일이 연결되어 있지 않습니다.', code: 'no_file' };
  var bytes;
  try {
    bytes = DriveApp.getFileById(b._driveFileId).getBlob().getBytes();
  } catch (e) {
    return { ok: false, error: 'PDF 파일을 읽을 수 없습니다.', code: 'no_file' };
  }
  var total = bytes.length;
  var start;
  if (params.start !== undefined && params.start !== '') start = parseInt(params.start, 10);
  else if (params.index !== undefined && params.index !== '') start = parseInt(params.index, 10) * CHUNK_BYTES;
  else start = 0;
  if (!(start >= 0)) start = 0;
  var size = parseInt(params.size, 10);
  if (!(size > 0)) size = CHUNK_BYTES;
  if (size > CHUNK_BYTES) size = CHUNK_BYTES;
  var end = Math.min(total, start + size);
  var slice = bytes.slice(start, end);
  return {
    ok: true,
    id: b.id,
    start: start,
    length: end - start,
    total: total,
    chunks: Math.max(1, Math.ceil(total / CHUNK_BYTES)),
    done: end >= total,
    data: Utilities.base64Encode(slice)
  };
}

function pdfFull_(params) {
  var b = findBookRow_(params.id, false);
  if (!b) return { ok: false, error: '책을 찾을 수 없습니다.', code: 'not_found' };
  if (!b._driveFileId) return { ok: false, error: 'PDF 파일이 연결되어 있지 않습니다.', code: 'no_file' };
  var blob;
  try { blob = DriveApp.getFileById(b._driveFileId).getBlob(); } catch (e) {
    return { ok: false, error: 'PDF 파일을 읽을 수 없습니다.', code: 'no_file' };
  }
  var size = blob.getBytes().length;
  if (size > MAX_SINGLE_BYTES) {
    return {
      ok: false,
      code: 'too_large',
      size: size,
      chunks: Math.max(1, Math.ceil(size / CHUNK_BYTES)),
      error: '큰 PDF 입니다. pdf_chunk 로 나누어 받으세요.'
    };
  }
  return {
    ok: true,
    id: b.id,
    size: size,
    total: 1,
    chunks: 1,
    data: Utilities.base64Encode(blob.getBytes())
  };
}

/* ─────────────────────────  업로드  ───────────────────────── */

function parseDataUrl_(data) {
  var s = String(data === undefined || data === null ? '' : data).trim();
  var m = s.match(/^data:([^;,]*);base64,(.*)$/);
  if (m) return { mime: m[1] || '', data: m[2] };
  return { mime: '', data: s };
}

function sanitizeFilename_(name, ext) {
  var s = String(name === undefined || name === null ? '' : name).trim();
  s = s.replace(/[\\\/\u0000-\u001F]/g, '_');
  if (!s) s = 'document';
  if (s.length > 110) s = s.substring(0, 110);
  var lower = s.toLowerCase();
  if (ext === 'pdf' && lower.slice(-4) !== '.pdf') s += '.pdf';
  return s;
}

function shareAnyone_(file) {
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
}

function driveUrls_(file) {
  var id = file.getId();
  return {
    pdfUrl: 'https://drive.google.com/file/d/' + id + '/view',
    downloadUrl: 'https://drive.google.com/uc?export=download&id=' + id,
    coverUrl: 'https://drive.google.com/thumbnail?id=' + id + '&sz=w600'
  };
}

function createCoverFile_(folder, bookId, coverBase64, driveFileId) {
  if (!coverBase64) return null;
  var parsed = parseDataUrl_(coverBase64);
  if (!parsed.data) return null;
  var bytes;
  try { bytes = Utilities.base64Decode(parsed.data); } catch (e) { return null; }
  if (!bytes.length || bytes.length > MAX_COVER_BYTES) return null;
  try {
    var mime = /png/i.test(parsed.mime) ? 'image/png' : 'image/jpeg';
    var ext = mime === 'image/png' ? '.png' : '.jpg';
    var name = 'cover_' + (driveFileId || bookId) + ext;
    var file = folder.createFile(Utilities.newBlob(bytes, mime, name));
    shareAnyone_(file);
    return file;
  } catch (e) { return null; }
}

function clearOtherFeatured_(exceptRow) {
  var rows = readObjects_(BOOKS_SHEET, BOOKS_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i]._row === exceptRow) continue;
    if (boolFrom_(rows[i].featured)) setCell_(BOOKS_SHEET, BOOKS_HEADERS, rows[i]._row, 'featured', 'false');
  }
}

function saveNewBook_(params, pdfBlob, filename) {
  var folder = ensureFolder_();
  var id = makeId_('bk');
  var pdfFile = folder.createFile(pdfBlob);
  shareAnyone_(pdfFile);
  var urls = driveUrls_(pdfFile);
  var coverFile = createCoverFile_(folder, id, params.coverBase64, pdfFile.getId());
  var title = cleanText_(params.title, LIMIT_TITLE) || filename.replace(/\.pdf$/i, '');
  var date = normalizeDate_(params.date) || todayStr_();
  var tocJson = normalizeTocJson_(params.tocJson);
  var pageCount = parseInt(params.pageCount, 10);
  if (!(pageCount > 0)) pageCount = 0;
  var featured = boolFrom_(params.featured);
  var obj = {
    id: id,
    category: normCategory_(params.category),
    title: title,
    date: date,
    description: cleanText_(params.description, LIMIT_DESC),
    coverFileId: coverFile ? coverFile.getId() : '',
    coverUrl: coverFile ? ('https://drive.google.com/thumbnail?id=' + coverFile.getId() + '&sz=w600') : '',
    driveFileId: pdfFile.getId(),
    pdfUrl: urls.pdfUrl,
    downloadUrl: urls.downloadUrl,
    pageCount: pageCount,
    tocJson: tocJson,
    featured: featured ? 'true' : 'false',
    createdAt: new Date().toISOString(),
    hidden: 'false'
  };
  var rowNum = appendObject_(BOOKS_SHEET, BOOKS_HEADERS, obj);
  if (featured) clearOtherFeatured_(rowNum);
  var saved = findBookRow_(id, true);
  return { ok: true, book: publicBook_(saved) };
}

function uploadPdf_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  if (!params.dataBase64) return { ok: false, error: 'PDF 데이터가 없습니다.', code: 'no_data' };
  var bytes;
  try {
    bytes = Utilities.base64Decode(parseDataUrl_(params.dataBase64).data);
  } catch (e) {
    return { ok: false, error: 'PDF 데이터를 해석할 수 없습니다.', code: 'bad_data' };
  }
  if (bytes.length > MAX_PDF_BYTES) {
    return { ok: false, error: 'PDF가 너무 큽니다. 30MB 이하만 올릴 수 있습니다.', code: 'too_big', size: bytes.length };
  }
  var filename = sanitizeFilename_(params.filename, 'pdf');
  var blob = Utilities.newBlob(bytes, 'application/pdf', filename);
  return saveNewBook_(params, blob, filename);
}

function uploadStart_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var size = parseInt(params.size, 10);
  if (!(size > 0)) return { ok: false, error: '파일 크기를 알 수 없습니다.', code: 'bad_size' };
  if (size > MAX_PDF_BYTES) {
    return { ok: false, error: 'PDF가 너무 큽니다. 30MB 이하만 올릴 수 있습니다.', code: 'too_big', size: size };
  }
  var token = makeId_('up');
  var props = PropertiesService.getScriptProperties();
  props.setProperty('UP_' + token, JSON.stringify({
    filename: sanitizeFilename_(params.filename, 'pdf'),
    size: size,
    createdAt: Date.now()
  }));
  return { ok: true, token: token, chunkSize: CHUNK_BYTES, size: size };
}

function uploadChunk_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var token = String(params.token || '').trim();
  if (!/^up_[a-z0-9]+$/.test(token)) return { ok: false, error: '업로드 토큰이 올바르지 않습니다.', code: 'bad_token' };
  var index = parseInt(params.index, 10);
  if (!(index >= 0)) return { ok: false, error: '청크 번호가 올바르지 않습니다.', code: 'bad_index' };
  var parsed = parseDataUrl_(params.dataBase64 || '');
  var bytes;
  try { bytes = Utilities.base64Decode(parsed.data); } catch (e) {
    return { ok: false, error: '청크 데이터를 해석할 수 없습니다.', code: 'bad_data' };
  }
  if (bytes.length > CHUNK_BYTES + 1024) {
    return { ok: false, error: '청크가 너무 큽니다.', code: 'chunk_too_big' };
  }
  var folder = ensureFolder_();
  var padded = ('00000' + index).slice(-5);
  var name = '_part_' + token + '_' + padded;
  // 같은 번호를 다시 보낸 경우(재시도) 기존 조각을 지우고 새로 쓴다.
  try {
    var old = folder.getFilesByName(name);
    while (old.hasNext()) { try { old.next().setTrashed(true); } catch (e) {} }
  } catch (e2) {}
  var f = folder.createFile(Utilities.newBlob(bytes, 'application/octet-stream', name));
  try { f.setTrashed(false); } catch (e3) {}
  return { ok: true, token: token, index: index, bytes: bytes.length };
}

function uploadFinish_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var token = String(params.token || '').trim();
  if (!/^up_[a-z0-9]+$/.test(token)) return { ok: false, error: '업로드 토큰이 올바르지 않습니다.', code: 'bad_token' };
  var props = PropertiesService.getScriptProperties();
  var metaRaw = props.getProperty('UP_' + token);
  if (!metaRaw) return { ok: false, error: '업로드 세션을 찾을 수 없습니다. 다시 시도해 주세요.', code: 'no_session' };
  var meta = {};
  try { meta = JSON.parse(metaRaw); } catch (e) {}

  var folder = ensureFolder_();
  var prefix = '_part_' + token + '_';
  var it = folder.getFiles();
  var parts = [];
  while (it.hasNext()) {
    var f = it.next();
    var nm = f.getName();
    if (nm.indexOf(prefix) !== 0) continue;
    var idx = parseInt(nm.substring(prefix.length), 10);
    if (!(idx >= 0)) continue;
    parts.push({ index: idx, file: f });
  }
  parts.sort(function (a, b) { return a.index - b.index; });
  if (!parts.length) return { ok: false, error: '업로드된 조각이 없습니다.', code: 'no_chunks' };

  var total = 0;
  var i;
  for (i = 0; i < parts.length; i++) total += parts[i].file.getSize();
  if (total > MAX_PDF_BYTES) {
    for (i = 0; i < parts.length; i++) { try { parts[i].file.setTrashed(true); } catch (e2) {} }
    try { props.deleteProperty('UP_' + token); } catch (e3) {}
    return { ok: false, error: 'PDF가 너무 큽니다. 30MB 이하만 올릴 수 있습니다.', code: 'too_big', size: total };
  }
  var bytes = new Array(total);
  var off = 0;
  for (i = 0; i < parts.length; i++) {
    var chunk = parts[i].file.getBlob().getBytes();
    for (var j = 0; j < chunk.length; j++) bytes[off + j] = chunk[j];
    off += chunk.length;
  }
  var filename = sanitizeFilename_(params.filename || meta.filename, 'pdf');
  var blob = Utilities.newBlob(bytes, 'application/pdf', filename);

  for (i = 0; i < parts.length; i++) { try { parts[i].file.setTrashed(true); } catch (e4) {} }
  try { props.deleteProperty('UP_' + token); } catch (e5) {}

  return saveNewBook_(params, blob, filename);
}

/* ─────────────────────────  수정·삭제·설정  ───────────────────────── */

function updateBook_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var id = String(params.id || '').trim();
  var b = findBookRow_(id, true);
  if (!b) return { ok: false, error: '책을 찾을 수 없습니다.', code: 'not_found' };

  if (params.title !== undefined) {
    var t = cleanText_(params.title, LIMIT_TITLE);
    if (!t) return { ok: false, error: '제목을 입력해 주세요.', code: 'no_title' };
    setCell_(BOOKS_SHEET, BOOKS_HEADERS, b._row, 'title', t);
  }
  if (params.category !== undefined) setCell_(BOOKS_SHEET, BOOKS_HEADERS, b._row, 'category', normCategory_(params.category));
  if (params.date !== undefined) setCell_(BOOKS_SHEET, BOOKS_HEADERS, b._row, 'date', normalizeDate_(params.date) || b.date);
  if (params.description !== undefined) setCell_(BOOKS_SHEET, BOOKS_HEADERS, b._row, 'description', cleanText_(params.description, LIMIT_DESC));
  if (params.tocJson !== undefined) setCell_(BOOKS_SHEET, BOOKS_HEADERS, b._row, 'tocJson', normalizeTocJson_(params.tocJson));
  if (params.pageCount !== undefined) {
    var pc = parseInt(params.pageCount, 10);
    if (pc > 0) setCell_(BOOKS_SHEET, BOOKS_HEADERS, b._row, 'pageCount', String(pc));
  }
  if (params.featured !== undefined) {
    var feat = boolFrom_(params.featured);
    setCell_(BOOKS_SHEET, BOOKS_HEADERS, b._row, 'featured', feat ? 'true' : 'false');
    if (feat) clearOtherFeatured_(b._row);
  }
  if (params.hidden !== undefined) setCell_(BOOKS_SHEET, BOOKS_HEADERS, b._row, 'hidden', boolFrom_(params.hidden) ? 'true' : 'false');

  var saved = findBookRow_(id, true);
  return { ok: true, book: publicBook_(saved) };
}

function deleteBook_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var id = String(params.id || '').trim();
  var b = findBookRow_(id, true);
  if (!b) return { ok: false, error: '책을 찾을 수 없습니다.', code: 'not_found' };

  try { if (b._driveFileId) DriveApp.getFileById(b._driveFileId).setTrashed(true); } catch (e) {}
  try { if (b._coverFileId) DriveApp.getFileById(b._coverFileId).setTrashed(true); } catch (e2) {}

  var purge = boolFrom_(params.purge);
  if (purge) {
    var sh = getSheet_(BOOKS_SHEET, BOOKS_HEADERS);
    sh.deleteRow(b._row);
  } else {
    setCell_(BOOKS_SHEET, BOOKS_HEADERS, b._row, 'hidden', 'true');
  }
  return { ok: true, id: id, purged: purge };
}

function saveSettings_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  if (params.siteTitle !== undefined) {
    var st = cleanText_(params.siteTitle, LIMIT_SITETITLE);
    if (st) writeSetting_('siteTitle', st);
  }
  if (params.subtitle !== undefined) writeSetting_('subtitle', cleanText_(params.subtitle, LIMIT_SUBTITLE));
  if (params.bannerNote !== undefined) writeSetting_('bannerNote', cleanText_(params.bannerNote, LIMIT_BANNER));
  if (params.adminPin !== undefined) {
    var ap = String(params.adminPin || '').trim();
    if (ap && /^\d{4,12}$/.test(ap)) writeSetting_('adminPin', ap);
  }
  var settings = readSettings_();
  return { ok: true, settings: publicSettings_(settings) };
}

/* ─────────────────────────  드라이브 동기화  ───────────────────────── */

function inferCategory_(name) {
  var s = String(name || '');
  if (/주보/.test(s)) return '주보';
  if (/수련회|retreat/i.test(s)) return '수련회';
  if (/보고서|재정보고|report/i.test(s)) return '보고서';
  if (/책자|요람|소책자|booklet/i.test(s)) return '책자';
  return '기타';
}

function dateFromName_(name) {
  var s = String(name || '');
  var m = s.match(/(20\d{2})\s*[.\-_\/]\s*(\d{1,2})\s*[.\-_\/]\s*(\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = s.match(/(20\d{2})(\d{2})(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  return todayStr_();
}

function syncDrive_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var folder = ensureFolder_();
  var existing = {};
  var rows = readObjects_(BOOKS_SHEET, BOOKS_HEADERS);
  for (var r = 0; r < rows.length; r++) {
    var dfid = String(rows[r].driveFileId || '').trim();
    if (dfid) existing[dfid] = true;
  }
  var added = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    try {
      if (f.isTrashed()) continue;
      var name = f.getName();
      if (!name || name.charAt(0) === '_' || name.charAt(0) === '.') continue;
      var mime = '';
      try { mime = f.getMimeType(); } catch (em) {}
      var isPdf = (mime === 'application/pdf') || /\.pdf$/i.test(name);
      if (!isPdf) continue;
      var fid = f.getId();
      if (existing[fid]) continue;
      var urls = driveUrls_(f);
      var title = name.replace(/\.pdf$/i, '');
      var obj = {
        id: makeId_('bk'),
        category: inferCategory_(name),
        title: cleanText_(title, LIMIT_TITLE),
        date: dateFromName_(name),
        description: '',
        coverFileId: '',
        coverUrl: '',
        driveFileId: fid,
        pdfUrl: urls.pdfUrl,
        downloadUrl: urls.downloadUrl,
        pageCount: '',
        tocJson: '',
        featured: 'false',
        createdAt: new Date().toISOString(),
        hidden: 'false'
      };
      appendObject_(BOOKS_SHEET, BOOKS_HEADERS, obj);
      existing[fid] = true;
      added.push(obj.id);
    } catch (e) {}
  }
  return { ok: true, added: added.length, ids: added, books: sortBooks_(readBooks_(false)).map(publicBook_) };
}
