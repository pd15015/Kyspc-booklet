'use strict';

/* ═══════════════════════════════════════════════════════════════
   KYSPC 주보·책자 플립북 — 프론트엔드 스크립트
   ═══════════════════════════════════════════════════════════════ */

const API = 'https://script.google.com/macros/s/AKfycbwUILOHvwxXPcuv2pKBXBxrAGB4tvJnXWRXrMfQw6uSx98Q4ca-YBPzwo_m237ZzDYF/exec';
const PDFJS_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
const CMAP_URL = PDFJS_BASE + 'cmaps/';
const STD_FONTS = PDFJS_BASE + 'standard_fonts/';
const CATS = ['전체', '주보', '책자', '보고서', '수련회', '기타'];
const STORE_PIN = 'kyspc_booklet_pin_v1';
const MAX_PDF_BYTES = 30 * 1024 * 1024;
const SINGLE_UPLOAD_LIMIT = (typeof window.__BOOKLET_SINGLE_LIMIT === 'number') ? window.__BOOKLET_SINGLE_LIMIT : 4 * 1024 * 1024;
const WD = ['주일', '월', '화', '수', '목', '금', '토'];

try {
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'build/pdf.worker.min.js';
} catch (e) {}

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const S = {
  settings: {}, books: [], allBooks: [], filter: '전체', q: '',
  admin: false, pin: '', adminTab: 'up', folderUrl: '',
  // reader
  book: null, pdfDoc: null, numPages: 0, aspect: 0.7071, outline: [],
  page: 1, mode: 'single', zoom: 1, pageW: 0, pageH: 0,
  flip: null, pageEls: [], rendered: [], buildGen: 0,
  toc: [], textIndex: null, textIndexPromise: null,
  searchResults: null, searchSeq: 0,
  drawerTab: 'toc', thumbsBuiltFor: null,
  pdfCache: new Map(),
  pendingAdminTab: 'up',
};
let editBookId = null;
let confirmResolve = null;
let toastTimer = null;
let resizeTimer = null;
const draft = { file: null, pageCount: 0, cover: '' };

/* ─────────────────────────  유틸  ───────────────────────── */

function toast(msg) {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function fmtDateLong(d) {
  if (!d) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return d;
  const dt = new Date(+m[1], +m[2] - 1, +m[3]);
  return m[1] + '.' + m[2] + '.' + m[3] + ' (' + WD[dt.getDay()] + ')';
}
function fmtDateShort(d) {
  if (!d) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  return m ? m[1] + '.' + m[2] + '.' + m[3] : d;
}
function todayISO() {
  const n = new Date();
  return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
}
function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
function b64ToU8(b64) {
  const bin = atob(b64);
  const len = bin.length;
  const u8 = new Uint8Array(len);
  for (let i = 0; i < len; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
function u8ToB64(u8) {
  let out = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) {
    out += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + CH)));
  }
  return btoa(out);
}

/* ─────────────────────────  API  ───────────────────────── */

async function fetchJson(url, timeout) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout || 22000);
  try {
    const res = await fetch(url, { method: 'GET', signal: ctrl.signal, cache: 'no-store', redirect: 'follow' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const txt = await res.text();
    let d;
    try { d = JSON.parse(txt); } catch (e) { throw new Error('bad json'); }
    return d;
  } finally {
    clearTimeout(timer);
  }
}

function jsonp(url, timeout) {
  return new Promise((resolve, reject) => {
    const cb = '__kyspcBookletCb' + Math.floor(Math.random() * 1e9);
    const s = document.createElement('script');
    let done = false;
    const cleanup = () => { try { delete window[cb]; } catch (e) {} if (s.parentNode) s.parentNode.removeChild(s); };
    const timer = setTimeout(() => { if (done) return; done = true; cleanup(); reject(new Error('timeout')); }, timeout || 26000);
    window[cb] = (data) => { if (done) return; done = true; clearTimeout(timer); cleanup(); resolve(data); };
    s.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'callback=' + cb;
    s.onerror = () => { if (done) return; done = true; clearTimeout(timer); cleanup(); reject(new Error('jsonp error')); };
    document.head.appendChild(s);
  });
}

async function apiGet(params, opts) {
  opts = opts || {};
  const parts = [];
  Object.keys(params).forEach((k) => {
    if (params[k] === undefined || params[k] === null || params[k] === '') return;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
  });
  const url = API + '?' + parts.join('&');
  try {
    return await fetchJson(url, opts.timeout || 22000);
  } catch (e1) {
    try { return await jsonp(url, opts.timeout || 26000); }
    catch (e2) { return await fetchJson(url, opts.timeout || 22000); }
  }
}

async function apiPost(payload, opts) {
  opts = opts || {};
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout || 40000);
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    const txt = await res.text();
    let d;
    try { d = JSON.parse(txt); } catch (e) { throw new Error('서버 응답을 해석할 수 없습니다.'); }
    return d;
  } finally {
    clearTimeout(timer);
  }
}

/* ─────────────────────────  Library  ───────────────────────── */

async function fetchList() {
  const params = { api: 'list' };
  if (S.admin && S.pin) { params.pin = S.pin; params.includeHidden = '1'; }
  const d = await apiGet(params);
  if (!d || !d.ok) throw new Error((d && d.error) || '서재를 불러오지 못했습니다.');
  S.settings = d.settings || {};
  S.allBooks = d.books || [];
  S.books = S.allBooks.filter((b) => !b.hidden);
  S.folderUrl = (d.meta && d.meta.folderUrl) || '';
  if (S.admin && d.meta && d.meta.isAdmin === false) {
    S.admin = false; S.pin = '';
    try { localStorage.removeItem(STORE_PIN); } catch (e) {}
  }
  return d;
}

async function refreshLibrary(keepUi) {
  const d = await fetchList();
  if (!keepUi) { renderAll(); }
  else {
    renderHeader(); renderFeatured(); renderFilters(); renderGrid();
    renderAdminList(); fillSettingsForm();
    if ($('reader').classList.contains('show')) $('rdEditBtn').hidden = !S.admin;
  }
  return d;
}

function filteredBooks() {
  const q = S.q.trim().toLowerCase();
  return S.books.filter((b) => {
    if (S.filter !== '전체' && b.category !== S.filter) return false;
    if (!q) return true;
    const hay = ((b.title || '') + ' ' + (b.description || '') + ' ' + (b.category || '') + ' ' + (b.date || '')).toLowerCase();
    return hay.indexOf(q) >= 0;
  });
}

function renderAll() {
  renderHeader();
  renderFeatured();
  renderFilters();
  renderGrid();
  renderAdminList();
  fillSettingsForm();
}

function renderHeader() {
  const title = S.settings.siteTitle || 'KYSPC 주보·책자';
  const sub = S.settings.subtitle || '코이노스영생장로교회 디지털 서재';
  $('libTitle').textContent = title;
  $('libSubtitle').textContent = sub;
  document.title = title + ' — 코이노스영생장로교회';
  const bn = $('bannerNote');
  const note = String(S.settings.bannerNote || '').trim();
  bn.hidden = !note;
  if (note) bn.querySelector('span').textContent = '📢 ' + note;
  $('heroCount').textContent = S.books.length ? '서재에 ' + S.books.length + '권' : '';
  $('adminHeaderBtn').textContent = S.admin ? '🔓 관리자' : '🔐 관리자';
}

function coverBlock(b, cls) {
  const img = b.coverUrl
    ? '<img src="' + esc(b.coverUrl) + '" alt="' + esc(b.title) + ' 표지" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.parentElement.classList.add(\'no-img\')">'
    : '';
  return '<div class="' + cls + ' ' + (b.coverUrl ? '' : 'no-img') + '">' + img +
    '<div class="cover-ph"><span class="ph-emoji">📖</span><span class="ph-title">' + esc(b.title) + '</span></div></div>';
}

function renderFeatured() {
  const el = $('featured');
  const b = S.books.find((x) => x.featured) || S.books[0];
  if (!b) { el.hidden = true; el.innerHTML = ''; return; }
  const isFeat = !!b.featured && S.books.some((x) => x.featured);
  el.hidden = false;
  el.innerHTML =
    '<div class="featured">' +
      coverBlock(b, 'f-cover') +
      '<div class="f-info">' +
        '<div class="f-tags">' + (isFeat ? '<span class="tag-feat">★ 최신 대표</span>' : '') +
          '<span class="tag-cat">' + esc(b.category) + '</span></div>' +
        '<div class="f-title">' + esc(b.title) + '</div>' +
        '<div class="f-meta"><span>' + esc(fmtDateLong(b.date)) + '</span>' + (b.pageCount ? '<span>· ' + b.pageCount + '쪽</span>' : '') + '</div>' +
        (b.description ? '<p class="f-desc">' + esc(b.description) + '</p>' : '') +
        '<div class="f-btns">' +
          '<button class="btn-gold" type="button" data-open="' + esc(b.id) + '">📖 책장 넘겨 보기</button>' +
          '<a class="btn-outline" href="' + esc(b.downloadUrl || b.pdfUrl || '#') + '" target="_blank" rel="noopener">⬇️ PDF 받기</a>' +
        '</div>' +
      '</div>' +
    '</div>';
  const btn = el.querySelector('[data-open]');
  if (btn) btn.addEventListener('click', () => openReader(b.id, 1));
}

function renderFilters() {
  const counts = { '전체': S.books.length };
  S.books.forEach((b) => { counts[b.category] = (counts[b.category] || 0) + 1; });
  $('filterPills').innerHTML = CATS.map((c) => {
    const n = counts[c] || 0;
    return '<button class="pill ' + (S.filter === c ? 'active' : '') + '" type="button" data-cat="' + esc(c) + '">' + esc(c) +
      '<span class="cnt">' + n + '</span></button>';
  }).join('');
}

function renderGrid() {
  const list = filteredBooks();
  const grid = $('grid');
  const empty = $('emptyState');
  $('shelfCount').textContent = (S.filter === '전체' && !S.q.trim()) ? S.books.length + '권' : list.length + '권';

  if (!S.books.length) {
    grid.innerHTML = ''; grid.hidden = true;
    empty.hidden = false;
    empty.innerHTML =
      '<div class="empty">' +
        '<div class="e-icon">📚</div>' +
        '<h3>아직 서재가 비어 있어요</h3>' +
        '<p>주보·책자 PDF를 올리면 여기에 책장처럼 진열되고,<br>넘기는 책처럼 읽을 수 있습니다.</p>' +
        '<button class="btn-gold" id="emptyAdminBtn" type="button">⬆️ 관리자 올리기</button>' +
      '</div>';
    const b = $('emptyAdminBtn');
    if (b) b.onclick = () => openAdmin('up');
    return;
  }
  if (!list.length) {
    grid.innerHTML = ''; grid.hidden = true;
    empty.hidden = false;
    empty.innerHTML = '<div class="empty"><div class="e-icon">🔍</div><h3>찾는 책이 없어요</h3><p>다른 검색어나 분류를 골라 보세요.</p></div>';
    return;
  }
  grid.hidden = false;
  empty.hidden = true; empty.innerHTML = '';
  grid.innerHTML = list.map((b) =>
    '<button class="card" type="button" data-id="' + esc(b.id) + '">' +
      coverBlock(b, 'cover') +
      '<span class="badge-cat">' + esc(b.category) + '</span>' +
      (b.featured ? '<span class="badge-feat">★ 대표</span>' : '') +
      '<div class="c-body">' +
        '<div class="c-title">' + esc(b.title) + '</div>' +
        '<div class="c-meta"><span>' + esc(fmtDateShort(b.date)) + '</span>' + (b.pageCount ? '<span>· ' + b.pageCount + '쪽</span>' : '') + '</div>' +
      '</div>' +
    '</button>'
  ).join('');
}

function showLibError(err) {
  $('grid').hidden = false;
  $('grid').innerHTML = '';
  $('emptyState').hidden = false;
  $('emptyState').innerHTML =
    '<div class="empty"><div class="e-icon">⚠️</div><h3>서재를 불러오지 못했어요</h3>' +
    '<p>' + esc((err && err.message) || '잠시 후 다시 시도해 주세요.') + '</p>' +
    '<button class="btn-gold" id="libRetryBtn" type="button">다시 시도</button></div>';
  const b = $('libRetryBtn');
  if (b) b.onclick = async () => { try { await refreshLibrary(false); } catch (e) { showLibError(e); } };
}

/* ─────────────────────────  Reader : 열기/닫기  ───────────────────────── */

function hashFor(bookId, page) {
  return '#b=' + encodeURIComponent(bookId) + '&p=' + (page || 1);
}
function parseHash() {
  const h = location.hash || '';
  if (!h || h.length < 2) return null;
  const body = h.replace(/^#/, '');
  const params = {};
  body.split('&').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) params[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1));
  });
  if (!params.b) return null;
  return { id: params.b, page: parseInt(params.p, 10) || 1 };
}
function writeHash(replace, pageOverride) {
  if (!S.book) return;
  const h = hashFor(S.book.id, pageOverride || S.page);
  if (location.hash === h) return;
  try {
    if (replace) history.replaceState({ bookletReader: true }, '', h);
    else history.pushState({ bookletReader: true }, '', h);
  } catch (e) { location.hash = h; }
}

function showLoading(text, pct) {
  const l = $('rdLoading');
  l.classList.add('show');
  if (text !== undefined && text !== null) $('rdLoadingText').textContent = text;
  if (pct !== undefined) $('rdLoadBar').style.width = Math.max(0, Math.min(100, pct)) + '%';
}
function hideLoading() { $('rdLoading').classList.remove('show'); }

async function openReader(id, page, opts) {
  opts = opts || {};
  let book = S.books.find((b) => b.id === id) || (S.allBooks || []).find((b) => b.id === id && !b.hidden);
  if (!book) {
    try { await refreshLibrary(true); } catch (e) {}
    book = S.books.find((b) => b.id === id) || (S.allBooks || []).find((b) => b.id === id && !b.hidden);
  }
  if (!book) { toast('책을 찾을 수 없어요'); return; }
  if (S.book && S.book.id === book.id && $('reader').classList.contains('show')) {
    if (page) goPage(page, false);
    return;
  }
  if (S.flip) { try { S.flip.destroy(); } catch (e) {} S.flip = null; }

  S.book = book;
  S.page = Math.max(1, parseInt(page, 10) || 1);
  S.textIndex = null; S.textIndexPromise = null; S.searchResults = null; S.thumbsBuiltFor = null;
  S.outline = [];
  $('rdTitle').textContent = book.title;
  $('pageBadge').textContent = '… / …';
  $('btnDownload').href = book.downloadUrl || book.pdfUrl || '#';
  $('rdEditBtn').hidden = !S.admin;
  $('rdError').classList.remove('show');
  $('rdPrep').hidden = true;
  $('searchResults').innerHTML = ''; $('searchProgress').textContent = '';
  $('tocList').innerHTML = '';
  $('thumbGrid').innerHTML = '';
  closeAllPanels();
  setZoom(1, true);
  if (!opts.fromHash) {
    try { history.pushState({ bookletReader: true }, '', hashFor(book.id, S.page)); } catch (e) {}
  }
  $('reader').classList.add('show');
  document.body.classList.add('locked');

  showLoading('책을 여는 중…', 4);
  try {
    await ensurePdfLoaded(book);
  } catch (err) {
    hideLoading();
    $('rdErrorText').textContent = (err && err.message) ? err.message : '책을 불러오지 못했습니다.';
    $('rdError').classList.add('show');
    return;
  }
  const start = clampPage(S.page);
  S.page = start;
  buildToc();
  await buildFlip(start);
  updatePageUi();
  writeHash(true);
}

function closeReader() {
  closeReaderInternal();
}

function closeReaderInternal() {
  closeAllPanels();
  if ($('adminDrawer').classList.contains('open')) closeAdmin();
  if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (e) {} }
  if (S.flip) { try { S.flip.destroy(); } catch (e) {} S.flip = null; }
  $('bookHost').innerHTML = '';
  $('spine').hidden = true;
  $('reader').classList.remove('show');
  document.body.classList.remove('locked');
  S.book = null; S.pdfDoc = null; S.numPages = 0; S.pageEls = []; S.rendered = [];
  S.toc = []; S.textIndex = null; S.textIndexPromise = null; S.searchResults = null;
  S.thumbsBuiltFor = null;
  $('rdEditBtn').hidden = true;
  setZoom(1, true);
  if (location.hash) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} }
  else if (history.state && history.state.bookletReader) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} }
}

function onHashChange() {
  const parsed = parseHash();
  const open = $('reader').classList.contains('show');
  if (!parsed) { if (open) closeReaderInternal(); return; }
  if (!S.book || S.book.id !== parsed.id) { openReader(parsed.id, parsed.page, { fromHash: true }); return; }
  if (parsed.page !== S.page) goPage(parsed.page, false);
}

/* ─────────────────────────  Reader : PDF 로딩  ───────────────────────── */

async function extractOutline(pdf) {
  let raw = [];
  try { raw = (await pdf.getOutline()) || []; } catch (e) { raw = []; }
  const out = [];
  async function resolve(dest) {
    try {
      let d = dest;
      if (typeof d === 'string') d = await pdf.getDestination(d);
      if (!Array.isArray(d) || !d.length) return null;
      const first = d[0];
      if (typeof first === 'number') return first;
      const idx = await pdf.getPageIndex(first);
      return (typeof idx === 'number' && idx >= 0) ? idx : null;
    } catch (e) { return null; }
  }
  async function walk(items, level) {
    for (const it of (items || [])) {
      if (out.length >= 250) return;
      const idx = await resolve(it.dest);
      out.push({ title: String(it.title || '').trim() || '제목 없음', page: idx == null ? null : idx + 1, level: level });
      if (it.items && it.items.length) await walk(it.items, level + 1);
    }
  }
  await walk(raw, 0);
  return out;
}

async function ensurePdfLoaded(book) {
  if (S.pdfCache.has(book.id)) {
    const c = S.pdfCache.get(book.id);
    S.pdfDoc = c.pdf; S.numPages = c.numPages; S.aspect = c.aspect; S.outline = c.outline; S.pageEls = []; S.rendered = [];
    return c;
  }
  showLoading('PDF 정보를 확인하는 중…', 3);
  const info = await apiGet({ api: 'pdf_info', id: book.id }, { timeout: 30000 });
  if (!info || !info.ok) throw new Error((info && info.error) || 'PDF 정보를 불러올 수 없습니다.');
  const chunkSize = info.chunkSize || 1572864;
  const chunks = Math.max(1, info.chunks || 1);
  let u8;
  if (chunks <= 1 && info.size <= 8 * 1024 * 1024) {
    showLoading('PDF 불러오는 중…', 15);
    const r = await apiGet({ api: 'pdf', id: book.id }, { timeout: 60000 });
    if (!r || !r.ok) throw new Error((r && r.error) || 'PDF를 불러오지 못했습니다.');
    u8 = b64ToU8(r.data);
  } else {
    const parts = [];
    for (let i = 0; i < chunks; i++) {
      showLoading('PDF 불러오는 중… (' + (i + 1) + '/' + chunks + ')', 10 + Math.round(70 * i / chunks));
      const r = await apiGet({ api: 'pdf_chunk', id: book.id, start: i * chunkSize, size: chunkSize }, { timeout: 90000 });
      if (!r || !r.ok) throw new Error((r && r.error) || 'PDF를 불러오지 못했습니다.');
      parts.push(b64ToU8(r.data));
    }
    let total = 0;
    parts.forEach((p) => { total += p.length; });
    u8 = new Uint8Array(total);
    let off = 0;
    parts.forEach((p) => { u8.set(p, off); off += p.length; });
  }
  showLoading('페이지를 준비하는 중…', 84);
  const pdf = await pdfjsLib.getDocument({
    data: u8, cMapUrl: CMAP_URL, cMapPacked: true, standardFontDataUrl: STD_FONTS, isEvalSupported: false,
  }).promise;
  const p1 = await pdf.getPage(1);
  const vp = p1.getViewport({ scale: 1 });
  const aspect = vp.width / vp.height;
  const outline = await extractOutline(pdf);
  const cache = { pdf: pdf, numPages: pdf.numPages, aspect: aspect, outline: outline };
  S.pdfCache.set(book.id, cache);
  if (S.pdfCache.size > 3) {
    const first = S.pdfCache.keys().next().value;
    if (first !== book.id) S.pdfCache.delete(first);
  }
  S.pdfDoc = pdf; S.numPages = pdf.numPages; S.aspect = aspect; S.outline = outline; S.pageEls = []; S.rendered = [];
  return cache;
}

/* ─────────────────────────  Reader : 책장 (StPageFlip)  ───────────────────────── */

function computeLayout() {
  const stage = $('rdStage');
  const sw = stage.clientWidth, sh = stage.clientHeight;
  const vw = window.innerWidth, vh = window.innerHeight;
  const spread = vw >= 768 && vw > vh;
  const availW = Math.max(120, sw - 16);
  const availH = Math.max(120, sh - 16);
  const aspect = S.aspect || 0.7071;
  let pageW, pageH;
  if (spread) {
    pageH = Math.min(availH, availW / (2 * aspect));
    pageW = pageH * aspect;
  } else {
    pageW = Math.min(availW, availH * aspect);
    pageH = pageW / aspect;
  }
  return { spread: spread, pageW: Math.max(80, Math.floor(pageW)), pageH: Math.max(100, Math.floor(pageH)) };
}

async function renderPageToEl(i) {
  if (i < 0 || i >= S.numPages) return;
  if (S.rendered[i]) return;
  const el = S.pageEls[i];
  if (!el) return;
  S.rendered[i] = true;
  const cv = el.querySelector('canvas');
  try {
    const page = await S.pdfDoc.getPage(i + 1);
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = (S.pageW * dpr) / base.width;
    const vp = page.getViewport({ scale: scale });
    cv.width = Math.round(vp.width);
    cv.height = Math.round(vp.height);
    const ctx = cv.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
  } catch (e) {
    S.rendered[i] = false;
    console.warn('page render failed', i + 1, e);
  }
}

async function buildFlip(startPage) {
  const gen = ++S.buildGen;
  if (S.flip) { try { S.flip.destroy(); } catch (e) {} S.flip = null; }
  const host = $('bookHost');
  host.innerHTML = '';
  $('spine').hidden = true;
  if (!S.pdfDoc) return;

  const lay = computeLayout();
  S.pageW = lay.pageW; S.pageH = lay.pageH; S.mode = lay.spread ? 'spread' : 'single';
  host.style.width = (lay.spread ? lay.pageW * 2 : lay.pageW) + 'px';
  host.style.height = lay.pageH + 'px';
  $('spine').hidden = !lay.spread;

  const bookEl = document.createElement('div');
  bookEl.className = 'book-root';
  host.appendChild(bookEl);

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const els = [];
  for (let i = 0; i < S.numPages; i++) {
    const pg = document.createElement('div');
    pg.className = 'stf__item';
    pg.setAttribute('data-density', (i === 0 || i === S.numPages - 1) ? 'hard' : 'soft');
    const cv = document.createElement('canvas');
    cv.className = 'pg-canvas';
    cv.width = Math.round(lay.pageW * dpr);
    cv.height = Math.round(lay.pageH * dpr);
    pg.appendChild(cv);
    els.push(pg);
  }
  S.pageEls = els;
  S.rendered = new Array(S.numPages).fill(false);

  const startIdx = Math.max(0, Math.min(S.numPages - 1, startPage - 1));
  const first = [];
  for (let k = startIdx - 1; k <= startIdx + 2; k++) if (k >= 0 && k < S.numPages) first.push(k);
  if (first.indexOf(0) < 0) first.unshift(0);
  for (let j = 0; j < first.length; j++) {
    if (S.buildGen !== gen) return;
    showLoading('페이지를 그리는 중…', 86 + Math.round(11 * (j + 1) / first.length));
    await renderPageToEl(first[j]);
  }
  if (S.buildGen !== gen) return;

  const flip = new St.PageFlip(bookEl, {
    width: lay.pageW,
    height: lay.pageH,
    size: 'fixed',
    showCover: true,
    usePortrait: !lay.spread,
    drawShadow: true,
    maxShadowOpacity: 0.45,
    flippingTime: 700,
    mobileScrollSupport: true,
    swipeDistance: 30,
    startPage: startIdx,
    startZIndex: 10,
    autoSize: false,
    showPageCorners: true,
    clickEventForward: true,
    disableFlipByClick: false,
  });
  flip.on('flip', onFlip);
  flip.loadFromHTML(els);
  S.flip = flip;
  hideLoading();
  renderRemaining(gen, first);
}

async function renderRemaining(gen, doneList) {
  const queue = [];
  for (let i = 0; i < S.numPages; i++) if ((doneList || []).indexOf(i) < 0) queue.push(i);
  if (!queue.length) { $('rdPrep').hidden = true; return; }
  const prep = $('rdPrep');
  let done = 0;
  for (let q = 0; q < queue.length; q++) {
    if (S.buildGen !== gen) return;
    const idx = queue[q];
    if (S.rendered[idx]) continue;
    prep.hidden = false;
    prep.textContent = '페이지 준비 중 ' + (q + 1) + '/' + queue.length;
    await renderPageToEl(idx);
    done++;
    await sleep(12);
  }
  if (S.buildGen === gen) prep.hidden = true;
}

function onFlip(e) {
  const idx = (typeof e.data === 'number') ? e.data : (S.flip ? S.flip.getCurrentPageIndex() : 0);
  S.page = Math.min(S.numPages || 1, Math.max(1, idx + 1));
  ensureAround(idx);
  updatePageUi();
  writeHash(true);
}

function ensureAround(idx) {
  const near = [idx, idx + 1, idx + 2, idx - 1];
  (async () => {
    for (const k of near) {
      if (k >= 0 && k < S.numPages && !S.rendered[k]) {
        try { await renderPageToEl(k); } catch (e) {}
      }
    }
  })();
}

function visibleLabel() {
  const n = S.numPages || 1;
  if (S.mode === 'spread' && S.flip) {
    let cur = S.flip.getCurrentPageIndex();
    if (cur <= 0) return '1 / ' + n;
    if (cur >= n - 1) return n + ' / ' + n;
    if (cur % 2 === 1) return (cur + 1) + '–' + Math.min(n, cur + 2) + ' / ' + n;
    return (cur + 1) + ' / ' + n;
  }
  return S.page + ' / ' + n;
}

function updatePageUi() {
  const n = S.numPages || 1;
  $('pageBadge').textContent = visibleLabel();
  const sl = $('pageSlider');
  sl.max = String(n); sl.value = String(S.page);
  const pi = $('pageInput');
  pi.max = String(n); pi.value = String(S.page);
  $('pageTotal').textContent = String(n);
  $('rdPrev').disabled = S.page <= 1;
  $('rdNext').disabled = S.page >= n;
  highlightToc();
  markActiveThumb();
}

function clampPage(p) {
  p = parseInt(p, 10);
  if (!(p >= 1)) p = 1;
  return Math.min(S.numPages || 1, p);
}

function goPage(p, animate) {
  p = clampPage(p);
  const idx = p - 1;
  if (S.flip) {
    const cur = S.flip.getCurrentPageIndex();
    if (idx !== cur) {
      if (animate && Math.abs(idx - cur) === 1) {
        if (idx > cur) S.flip.flipNext('bottom'); else S.flip.flipPrev('top');
      } else {
        try { S.flip.turnToPage(idx); } catch (e) {}
      }
    }
  }
  S.page = p;
  ensureAround(idx);
  updatePageUi();
  writeHash(true);
}

function nextPage() { if (S.page >= S.numPages) return; if (S.flip) S.flip.flipNext('bottom'); else goPage(S.page + 1); }
function prevPage() { if (S.page <= 1) return; if (S.flip) S.flip.flipPrev('top'); else goPage(S.page - 1); }

function setZoom(z, silent) {
  S.zoom = Math.max(1, Math.min(2, Math.round(z * 10) / 10));
  $('zoomVal').textContent = Math.round(S.zoom * 100) + '%';
  const inner = $('stageInner');
  const stage = $('rdStage');
  if (S.zoom <= 1.001) {
    inner.style.transform = '';
    stage.classList.remove('zoomed');
  } else {
    inner.style.transform = 'scale(' + S.zoom + ')';
    stage.classList.add('zoomed');
  }
  if (!silent) {
    const inp = $('pageInput');
    if (inp && document.activeElement !== inp) inp.blur();
  }
}

async function onResize() {
  if (!$('reader').classList.contains('show') || !S.pdfDoc) return;
  const lay = computeLayout();
  const changedMode = lay.spread !== (S.mode === 'spread');
  const changedSize = Math.abs(lay.pageW - (S.pageW || 0)) > 6 || Math.abs(lay.pageH - (S.pageH || 0)) > 6;
  if (!changedMode && !changedSize) return;
  const cur = S.page;
  await buildFlip(cur);
  updatePageUi();
  writeHash(true);
}

async function shareCurrent() {
  if (!S.book) return;
  const url = location.origin + location.pathname + hashFor(S.book.id, S.page);
  const data = { title: S.book.title + ' — KYSPC 주보·책자', text: S.book.title, url: url };
  if (navigator.share) {
    try { await navigator.share(data); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  let copied = false;
  try { await navigator.clipboard.writeText(url); copied = true; } catch (e) {}
  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); copied = document.execCommand('copy'); ta.remove();
    } catch (e) {}
  }
  lastShareUrl = url;
  toast(copied ? '🔗 링크가 복사되었습니다' : ('공유 링크: ' + url));
}
let lastShareUrl = '';

function toggleFullscreen() {
  const el = $('reader');
  if (!document.fullscreenElement) {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) { toast('이 브라우저는 전체화면을 지원하지 않아요'); return; }
    try { const p = req.call(el); if (p && p.catch) p.catch(() => toast('전체화면을 열 수 없어요')); } catch (e) {}
  } else {
    try { document.exitFullscreen(); } catch (e) {}
  }
}

/* ─────────────────────────  목차 · 미리보기 · 검색  ───────────────────────── */

function parseCustomToc(book) {
  if (!book || !book.tocJson) return [];
  try {
    const a = JSON.parse(book.tocJson);
    if (!Array.isArray(a)) return [];
    return a.map((x) => ({ title: String(x.title || '').trim(), page: parseInt(x.page, 10) || 1 })).filter((x) => x.title);
  } catch (e) { return []; }
}

function buildToc() {
  const custom = parseCustomToc(S.book);
  const outline = S.outline || [];
  const customPages = new Set(custom.map((c) => c.page));
  const merged = [];
  custom.forEach((c) => merged.push({ title: c.title, page: c.page, level: 0, custom: true }));
  outline.forEach((o) => {
    if (o.page == null) return;
    if (customPages.has(o.page)) return;
    merged.push({ title: o.title, page: o.page, level: Math.min(2, o.level || 0), custom: false });
  });
  merged.sort((a, b) => (a.page - b.page) || (a.custom === b.custom ? 0 : (a.custom ? -1 : 1)));
  S.toc = merged;
  renderToc();
}

function renderToc() {
  const el = $('tocList');
  if (!S.toc.length) {
    el.innerHTML = '<div class="sr-empty">📑 아직 목차가 없어요.<br>관리자 편집에서 목차를 추가하면 여기에 보입니다.</div>';
    return;
  }
  el.innerHTML = S.toc.map((t, i) =>
    '<button class="toc-item ' + (t.custom ? '' : 'outline') + '" type="button" data-page="' + t.page + '" data-i="' + i + '" style="margin-left:' + (Math.min(2, t.level) * 12) + 'px">' +
      '<span class="toc-num">p.' + t.page + '</span>' +
      '<span><span class="toc-name">' + esc(t.title) + '</span>' + (t.custom ? '' : '<div class="toc-sub">PDF 책갈피</div>') + '</span>' +
    '</button>'
  ).join('');
  highlightToc();
}

function tocIndexForPage(page) {
  let best = -1;
  for (let i = 0; i < S.toc.length; i++) {
    if (S.toc[i].page <= page) best = i; else break;
  }
  return best;
}

function highlightToc() {
  const list = document.querySelectorAll('#tocList .toc-item');
  if (!list.length) return;
  const idx = tocIndexForPage(S.page);
  list.forEach((el) => el.classList.toggle('active', parseInt(el.dataset.i, 10) === idx));
  if ($('sideDrawer').classList.contains('open')) {
    const act = $('tocList').querySelector('.toc-item.active');
    if (act) { try { act.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }
}

function chapterForPage(page) {
  const idx = tocIndexForPage(page);
  return idx >= 0 ? S.toc[idx].title : '';
}

function setDrawerTab(tab) {
  S.drawerTab = tab;
  $('tabToc').classList.toggle('active', tab === 'toc');
  $('tabThumbs').classList.toggle('active', tab === 'thumbs');
  $('tocPane').hidden = tab !== 'toc';
  $('thumbPane').hidden = tab !== 'thumbs';
  if (tab === 'thumbs') renderThumbs();
}

async function renderThumbs() {
  const grid = $('thumbGrid');
  if (!S.book || !S.pdfDoc) return;
  if (S.thumbsBuiltFor !== S.book.id + ':' + S.numPages) {
    S.thumbsBuiltFor = S.book.id + ':' + S.numPages;
    grid.innerHTML = '';
    for (let i = 0; i < S.numPages; i++) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'thumb-btn'; b.dataset.page = String(i + 1);
      const cv = document.createElement('canvas');
      b.appendChild(cv);
      const sp = document.createElement('span'); sp.textContent = String(i + 1);
      b.appendChild(sp);
      grid.appendChild(b);
    }
    markActiveThumb();
    for (let i = 0; i < S.numPages; i++) {
      if (!S.pdfDoc) break;
      try {
        const page = await S.pdfDoc.getPage(i + 1);
        const base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: 240 / base.width });
        const cv = grid.children[i].querySelector('canvas');
        cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
        await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      } catch (e) {}
      await sleep(0);
    }
  }
  markActiveThumb();
}

function markActiveThumb() {
  document.querySelectorAll('#thumbGrid .thumb-btn').forEach((b) => {
    b.classList.toggle('active', parseInt(b.dataset.page, 10) === S.page);
  });
}

function normalizeText(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

async function ensureTextIndex(onProgress) {
  if (S.textIndex) return S.textIndex;
  if (S.textIndexPromise) return S.textIndexPromise;
  S.textIndexPromise = (async () => {
    const pages = [];
    for (let i = 0; i < S.numPages; i++) {
      if (onProgress) onProgress(i + 1, S.numPages);
      let txt = '';
      try {
        const page = await S.pdfDoc.getPage(i + 1);
        const tc = await page.getTextContent();
        txt = normalizeText(tc.items.map((it) => it.str || '').join(' '));
      } catch (e) { txt = ''; }
      const cc = [];
      const map = [];
      for (let k = 0; k < txt.length; k++) {
        const ch = txt[k];
        if (/\s/.test(ch)) continue;
        cc.push(ch.toLowerCase());
        map.push(k);
      }
      pages.push({ text: txt, lower: txt.toLowerCase(), compact: cc.join(''), map: map });
      await sleep(0);
    }
    S.textIndex = pages;
    return pages;
  })();
  try { return await S.textIndexPromise; }
  finally { S.textIndexPromise = null; }
}

function findMatches(pg, q) {
  const res = [];
  const qLower = q.toLowerCase();
  let from = 0;
  while (res.length < 20) {
    const i = pg.lower.indexOf(qLower, from);
    if (i < 0) break;
    res.push({ s: i, e: i + qLower.length, compact: false });
    from = i + Math.max(1, qLower.length);
  }
  if (res.length) return res;
  const qc = qLower.replace(/\s+/g, '');
  if (!qc) return res;
  from = 0;
  while (res.length < 20) {
    const i = pg.compact.indexOf(qc, from);
    if (i < 0) break;
    res.push({ s: pg.map[i], e: pg.map[i + qc.length - 1] + 1, compact: true });
    from = i + Math.max(1, qc.length);
  }
  return res;
}

function makeSnippet(pg, m, query) {
  const R = 36;
  const s = Math.max(0, m.s - R);
  const e = Math.min(pg.text.length, m.e + R + 16);
  const pre = s > 0 ? '…' : '';
  const post = e < pg.text.length ? '…' : '';
  const core = pg.text.slice(s, e);
  let out = '';
  if (m.compact) {
    const ms = m.s - s, me = m.e - s;
    out = esc(core.slice(0, ms)) + '<mark>' + esc(core.slice(ms, me)) + '</mark>' + esc(core.slice(me));
  } else {
    const qLower = query.toLowerCase();
    const low = core.toLowerCase();
    let pos = 0;
    while (true) {
      const i = low.indexOf(qLower, pos);
      if (i < 0) break;
      out += esc(core.slice(pos, i)) + '<mark>' + esc(core.slice(i, i + qLower.length)) + '</mark>';
      pos = i + qLower.length;
    }
    out += esc(core.slice(pos));
  }
  return pre + out + post;
}

async function runSearch(q) {
  q = String(q || '').trim();
  const seq = ++S.searchSeq;
  if (!q) { $('searchResults').innerHTML = ''; $('searchProgress').textContent = ''; S.searchResults = null; return; }
  $('searchProgress').textContent = '검색 준비 중…';
  $('searchResults').innerHTML = '';
  let pages;
  try {
    pages = await ensureTextIndex((i, n) => { if (seq === S.searchSeq) $('searchProgress').textContent = '검색 준비 중 ' + i + '/' + n + '…'; });
  } catch (e) {
    $('searchProgress').textContent = '';
    $('searchResults').innerHTML = '<div class="sr-empty">검색 색인을 만들지 못했어요.</div>';
    return;
  }
  if (seq !== S.searchSeq) return;
  $('searchProgress').textContent = '“‘' + q + '’” 찾는 중…';
  await sleep(10);
  if (seq !== S.searchSeq) return;
  const results = [];
  let total = 0;
  for (let p = 0; p < pages.length; p++) {
    const ms = findMatches(pages[p], q);
    if (ms.length) {
      total += ms.length;
      results.push({ page: p + 1, count: ms.length, snippets: ms.slice(0, 3).map((m) => makeSnippet(pages[p], m, q)) });
    }
  }
  S.searchResults = results;
  renderSearchResults(q, results, total);
}

function renderSearchResults(q, results, total) {
  if (!results.length) {
    $('searchProgress').textContent = '';
    $('searchResults').innerHTML = '<div class="sr-empty">“‘' + esc(q) + '’”에 대한 검색 결과가 없어요.<br>다른 단어로 찾아보세요.</div>';
    return;
  }
  $('searchProgress').textContent = '“‘' + q + '’” — ' + results.length + '쪽 · ' + total + '건';
  let html = '';
  results.forEach((r) => {
    const chap = chapterForPage(r.page);
    r.snippets.forEach((sn, k) => {
      html +=
        '<button class="sr-item" type="button" data-page="' + r.page + '">' +
          '<div class="sr-top"><span class="sr-page">p.' + r.page + '</span>' +
            (chap ? '<span class="sr-chap">' + esc(chap) + '</span>' : '') +
            (k === 0 && r.count > 1 ? '<span class="sr-cnt">' + r.count + '건</span>' : '') +
          '</div>' +
          '<div class="sr-snip">' + sn + '</div>' +
        '</button>';
    });
  });
  $('searchResults').innerHTML = html;
}

/* ─────────────────────────  Side panels  ───────────────────────── */

function openSidePanel(which) {
  const wasOpen = anyPanelOpen();
  $('sideDrawer').classList.remove('open');
  $('searchPanel').classList.remove('open');
  if (which === 'toc') {
    $('sideDrawer').classList.add('open');
    $('panelBackdrop').classList.add('show');
    setDrawerTab(S.drawerTab || 'toc');
    highlightToc();
  } else if (which === 'search') {
    $('searchPanel').classList.add('open');
    $('panelBackdrop').classList.add('show');
    setTimeout(() => { try { $('searchInput').focus(); } catch (e) {} }, 260);
    if ($('searchInput').value.trim()) runSearch($('searchInput').value);
  }
  syncActionStates();
}
function closeAllPanels() {
  $('sideDrawer').classList.remove('open');
  $('searchPanel').classList.remove('open');
  $('panelBackdrop').classList.remove('show');
  syncActionStates();
}
function anyPanelOpen() {
  return $('sideDrawer').classList.contains('open') || $('searchPanel').classList.contains('open');
}
function syncActionStates() {
  $('btnToc').classList.toggle('active', $('sideDrawer').classList.contains('open'));
  $('btnSearch').classList.toggle('active', $('searchPanel').classList.contains('open'));
}

/* ─────────────────────────  Admin : PIN · drawer  ───────────────────────── */

function openAdmin(tab) {
  if (!S.admin) {
    S.pendingAdminTab = tab || 'up';
    $('pinErr').textContent = '';
    $('pinInput').value = '';
    $('pinModal').classList.add('open');
    setTimeout(() => { try { $('pinInput').focus(); } catch (e) {} }, 80);
    return;
  }
  S.adminTab = tab || S.adminTab || 'up';
  setAdminTab(S.adminTab);
  $('adminDrawer').classList.add('open');
  $('adminBackdrop').classList.add('show');
  renderAdminList();
  fillSettingsForm();
  if (!$('upDate').value) $('upDate').value = todayISO();
  $('btnFolder').href = S.folderUrl || '#';
}
function closeAdmin() {
  $('adminDrawer').classList.remove('open');
  $('adminBackdrop').classList.remove('show');
}
function setAdminTab(t) {
  S.adminTab = t;
  document.querySelectorAll('.ad-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  const map = { up: 'paneUp', manage: 'paneManage', settings: 'paneSettings' };
  Object.keys(map).forEach((k) => $(map[k]).classList.toggle('active', k === t));
}
function lockAdmin() {
  S.admin = false; S.pin = '';
  try { localStorage.removeItem(STORE_PIN); } catch (e) {}
  closeAdmin();
  $('rdEditBtn').hidden = true;
  renderHeader();
  toast('🔒 관리자 잠금을 풀었습니다');
  refreshLibrary(true).catch(() => {});
}

async function submitPin() {
  const pin = $('pinInput').value.trim();
  if (!pin) { $('pinErr').textContent = 'PIN을 입력해 주세요.'; return; }
  $('pinOk').disabled = true;
  try {
    const r = await apiPost({ action: 'verify_pin', pin: pin });
    if (!r || !r.ok) { $('pinErr').textContent = (r && r.error) || 'PIN이 맞지 않습니다.'; return; }
    S.admin = true; S.pin = pin;
    try { localStorage.setItem(STORE_PIN, pin); } catch (e) {}
    $('pinModal').classList.remove('open');
    renderHeader();
    $('rdEditBtn').hidden = false;
    await refreshLibrary(true);
    openAdmin(S.pendingAdminTab || 'up');
  } catch (e) {
    $('pinErr').textContent = '확인 중 오류가 났어요. 다시 시도해 주세요.';
  } finally {
    $('pinOk').disabled = false;
  }
}

/* ─────────────────────────  Admin : 업로드  ───────────────────────── */

function hideUpMsg() { $('upMsg').classList.remove('show', 'err', 'ok'); $('upMsg').textContent = ''; }
function showUpMsg(kind, text) {
  const el = $('upMsg');
  el.className = 'ad-msg show ' + kind;
  el.textContent = text;
}
function toastNoop() {}

function tocRowHtml(title, page) {
  return '<div class="toc-edit-row">' +
    '<input class="toc-t" type="text" placeholder="목차 제목" maxlength="120" value="' + esc(title || '') + '">' +
    '<input class="toc-p" type="number" min="1" placeholder="쪽" value="' + esc(page || '') + '">' +
    '<button type="button" class="toc-del" aria-label="목차 삭제">✕</button>' +
  '</div>';
}
function renderTocRows(containerId, rows) {
  $(containerId).innerHTML = (rows || []).map((r) => tocRowHtml(r.title, r.page)).join('');
}
function appendTocRow(containerId) {
  const el = $(containerId);
  el.insertAdjacentHTML('beforeend', tocRowHtml('', ''));
  const last = el.lastElementChild;
  if (last) { try { last.querySelector('.toc-t').focus(); } catch (e) {} }
}
function collectToc(containerId) {
  const out = [];
  document.querySelectorAll('#' + containerId + ' .toc-edit-row').forEach((row) => {
    const t = row.querySelector('.toc-t').value.trim();
    const p = parseInt(row.querySelector('.toc-p').value, 10);
    if (t && p > 0) out.push({ title: t, page: p });
    else if (t) out.push({ title: t, page: 1 });
  });
  return out;
}

async function handleFile(file) {
  hideUpMsg();
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  if (!isPdf) { showUpMsg('err', 'PDF 파일만 올릴 수 있습니다.'); return; }
  if (file.size > MAX_PDF_BYTES) { showUpMsg('err', 'PDF가 너무 큽니다. 30MB 이하만 올릴 수 있습니다.'); return; }
  draft.file = file; draft.pageCount = 0; draft.cover = '';
  $('upPreview').hidden = false;
  $('upFileName').textContent = file.name;
  $('upFileMeta').textContent = '분석하는 중… (' + fmtBytes(file.size) + ')';
  $('upCoverImg').removeAttribute('src');
  $('upTitle').value = file.name.replace(/\.pdf$/i, '').trim();
  if (!$('upDate').value) $('upDate').value = todayISO();
  $('upSubmit').disabled = true;
  try {
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(buf.slice(0)), cMapUrl: CMAP_URL, cMapPacked: true, standardFontDataUrl: STD_FONTS, isEvalSupported: false,
    }).promise;
    draft.pageCount = pdf.numPages;
    let outline = [];
    try { outline = await extractOutline(pdf); } catch (e) { outline = []; }
    renderTocRows('upTocRows', outline.filter((o) => o.page != null).map((o) => ({ title: o.title, page: o.page })));
    try {
      const p1 = await pdf.getPage(1);
      const base = p1.getViewport({ scale: 1 });
      const scale = Math.min(640 / base.width, 3);
      const vp = p1.getViewport({ scale: scale });
      const cv = document.createElement('canvas');
      cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      await p1.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      draft.cover = cv.toDataURL('image/jpeg', 0.82);
      $('upCoverImg').src = draft.cover;
    } catch (e) { draft.cover = ''; }
    try { pdf.destroy(); } catch (e) {}
    $('upFileMeta').textContent = fmtBytes(file.size) + ' · ' + draft.pageCount + '쪽 · 책갈피 ' + outline.filter((o) => o.page != null).length + '개';
    $('upSubmit').disabled = false;
    hideUpMsg();
  } catch (err) {
    draft.file = null;
    $('upFileMeta').textContent = 'PDF를 읽지 못했습니다.';
    showUpMsg('err', 'PDF를 해석할 수 없습니다: ' + ((err && err.message) ? err.message : err));
  }
}

function resetUploadForm() {
  draft.file = null; draft.pageCount = 0; draft.cover = '';
  $('pdfFile').value = '';
  $('upPreview').hidden = true;
  $('upTitle').value = '';
  $('upDesc').value = '';
  $('upFeatured').checked = false;
  $('upCategory').value = '주보';
  $('upDate').value = todayISO();
  $('upTocRows').innerHTML = '';
  $('upCoverImg').removeAttribute('src');
  $('upProgress').classList.remove('show');
  $('upProgressBar').style.width = '0';
  $('upProgText').textContent = '';
  $('upSubmit').disabled = false;
}

async function submitUpload() {
  if (!draft.file) { showUpMsg('err', '먼저 PDF를 선택해 주세요.'); return; }
  const title = $('upTitle').value.trim();
  if (!title) { showUpMsg('err', '제목을 입력해 주세요.'); return; }
  const base = {
    pin: S.pin,
    category: $('upCategory').value,
    title: title,
    date: $('upDate').value || todayISO(),
    description: $('upDesc').value.trim(),
    featured: $('upFeatured').checked,
    pageCount: draft.pageCount,
    tocJson: JSON.stringify(collectToc('upTocRows')),
    filename: draft.file.name,
    coverBase64: draft.cover || '',
  };
  $('upSubmit').disabled = true;
  hideUpMsg();
  const prog = $('upProgress'), bar = $('upProgressBar'), pt = $('upProgText');
  prog.classList.add('show'); bar.style.width = '2%'; pt.textContent = '준비 중…';
  try {
    let res;
    if (draft.file.size <= SINGLE_UPLOAD_LIMIT) {
      pt.textContent = 'PDF를 올리는 중…';
      const ab = await draft.file.arrayBuffer();
      const b64 = u8ToB64(new Uint8Array(ab));
      bar.style.width = '55%';
      res = await apiPost(Object.assign({ action: 'upload_pdf', dataBase64: b64 }, base), { timeout: 120000 });
      bar.style.width = '100%';
    } else {
      pt.textContent = '업로드 시작…';
      const start = await apiPost({ action: 'upload_start', pin: S.pin, filename: draft.file.name, size: draft.file.size }, { timeout: 30000 });
      if (!start || !start.ok) throw new Error((start && start.error) || '업로드를 시작할 수 없습니다.');
      const chunkSize = start.chunkSize || 1572864;
      const ab = await draft.file.arrayBuffer();
      const u8 = new Uint8Array(ab);
      const totalChunks = Math.ceil(u8.length / chunkSize);
      for (let i = 0; i < totalChunks; i++) {
        const slice = u8.subarray(i * chunkSize, Math.min(u8.length, (i + 1) * chunkSize));
        const r = await apiPost({ action: 'upload_chunk', pin: S.pin, token: start.token, index: i, dataBase64: u8ToB64(slice) }, { timeout: 90000 });
        if (!r || !r.ok) throw new Error((r && r.error) || '조각 업로드 실패');
        bar.style.width = Math.max(6, Math.round((i + 1) / totalChunks * 90)) + '%';
        pt.textContent = '올리는 중… (' + (i + 1) + '/' + totalChunks + ')';
      }
      pt.textContent = '마무리 중…';
      res = await apiPost(Object.assign({ action: 'upload_finish', token: start.token }, base), { timeout: 120000 });
      bar.style.width = '100%';
    }
    if (!res || !res.ok) throw new Error((res && res.error) || '업로드에 실패했습니다.');
    pt.textContent = '✅ 올렸습니다';
    toast('📖 서재에 올라왔습니다');
    resetUploadForm();
    await refreshLibrary(true);
    setAdminTab('manage');
  } catch (err) {
    prog.classList.remove('show');
    pt.textContent = '';
    showUpMsg('err', (err && err.message) ? err.message : '업로드 중 오류가 났습니다.');
  } finally {
    $('upSubmit').disabled = false;
  }
}

/* ─────────────────────────  Admin : 관리  ───────────────────────── */

function renderAdminList() {
  const el = $('mgList');
  if (!el) return;
  const list = (S.allBooks && S.allBooks.length) ? S.allBooks : S.books;
  const hint = $('mgHint');
  if (hint) hint.textContent = list.length ? ('서재에 ' + list.length + '권이 있습니다. 편집·대표 지정·삭제가 가능합니다.') : '아직 올라간 주보·책자가 없습니다.';
  if (!list.length) { el.innerHTML = '<div class="sr-empty">📚 아직 올라간 책이 없어요.</div>'; return; }
  el.innerHTML = list.map((b) =>
    '<div class="mg-item" data-id="' + esc(b.id) + '">' +
      '<div class="mg-cover">' + (b.coverUrl ? '<img src="' + esc(b.coverUrl) + '" alt="" referrerpolicy="no-referrer" onerror="this.style.display=\'none\'">' : '') + '</div>' +
      '<div class="mg-info">' +
        '<div class="mg-title">' + esc(b.title) + '</div>' +
        '<div class="mg-meta">' +
          '<span class="chip">' + esc(b.category) + '</span>' +
          '<span>' + esc(fmtDateShort(b.date)) + '</span>' +
          (b.pageCount ? '<span>· ' + b.pageCount + '쪽</span>' : '') +
          (b.featured ? '<span class="chip gold">★ 대표</span>' : '') +
          (b.hidden ? '<span class="chip hid">숨김</span>' : '') +
        '</div>' +
        '<div class="row-btns">' +
          '<button class="btn-sm" type="button" data-act="edit">✏️ 편집</button>' +
          (b.hidden
            ? '<button class="btn-sm" type="button" data-act="restore">↩︎ 복원</button>'
            : '<button class="btn-sm ' + (b.featured ? 'on' : '') + '" type="button" data-act="feat">' + (b.featured ? '★ 대표 해제' : '☆ 대표 지정') + '</button>') +
          (!b.hidden ? '<button class="btn-danger" type="button" data-act="del">삭제</button>' : '') +
        '</div>' +
      '</div>' +
    '</div>'
  ).join('');
}

function findBookById(id) {
  return (S.allBooks || []).find((b) => b.id === id) || S.books.find((b) => b.id === id) || null;
}

async function onManageClick(ev) {
  const item = ev.target.closest('.mg-item');
  if (!item) return;
  const btn = ev.target.closest('[data-act]');
  if (!btn) return;
  const id = item.dataset.id;
  const book = findBookById(id);
  if (!book) return;
  const act = btn.dataset.act;
  if (act === 'edit') { openEditModal(book); return; }
  if (act === 'feat') {
    btn.disabled = true;
    try {
      const r = await apiPost({ action: 'update_book', pin: S.pin, id: id, featured: !book.featured });
      if (!r.ok) throw new Error(r.error || '변경 실패');
      toast(r.book && r.book.featured ? '★ 대표로 지정했습니다' : '대표 지정을 해제했습니다');
      await refreshLibrary(true);
    } catch (e) { toast('변경 오류: ' + (e.message || e)); btn.disabled = false; }
    return;
  }
  if (act === 'restore') {
    btn.disabled = true;
    try {
      const r = await apiPost({ action: 'update_book', pin: S.pin, id: id, hidden: false });
      if (!r.ok) throw new Error(r.error || '복원 실패');
      toast('↩︎ 서재에 복원했습니다');
      await refreshLibrary(true);
    } catch (e) { toast('복원 오류: ' + (e.message || e)); btn.disabled = false; }
    return;
  }
  if (act === 'del') {
    const ok = await askConfirm('삭제할까요?', '「' + book.title + '」을(를) 서재에서 내립니다. 드라이브 파일은 휴지통으로 이동합니다.', '삭제');
    if (!ok) return;
    try {
      const r = await apiPost({ action: 'delete_book', pin: S.pin, id: id });
      if (!r.ok) throw new Error(r.error || '삭제 실패');
      toast('🗑️ 삭제했습니다');
      await refreshLibrary(true);
      if (S.book && S.book.id === id) closeReader();
    } catch (e) { toast('삭제 오류: ' + (e.message || e)); }
  }
}

async function syncDrive() {
  const btn = $('btnSync');
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = '⏳ 동기화 중…';
  try {
    const r = await apiGet({ api: 'sync_drive', pin: S.pin }, { timeout: 60000 });
    if (!r || !r.ok) throw new Error((r && r.error) || '동기화 실패');
    toast(r.added ? ('📂 드라이브에서 ' + r.added + '권을 추가했습니다') : '드라이브에 새 PDF가 없습니다');
    await refreshLibrary(true);
  } catch (e) {
    toast('동기화 오류: ' + (e.message || e));
  } finally {
    btn.disabled = false; btn.textContent = old;
  }
}

/* ─────────────────────────  Admin : 편집 모달  ───────────────────────── */

function openEditModal(book) {
  editBookId = book.id;
  $('edTitle').value = book.title || '';
  $('edCategory').value = CATS.indexOf(book.category) > 0 ? book.category : '기타';
  $('edDate').value = book.date || '';
  $('edDesc').value = book.description || '';
  $('edFeatured').checked = !!book.featured;
  renderTocRows('edTocRows', parseCustomToc(book));
  $('edMsg').classList.remove('show', 'err', 'ok');
  $('edMsg').textContent = '';
  $('editModal').classList.add('open');
}
function showEdMsg(kind, text) {
  const el = $('edMsg');
  el.className = 'ad-msg show ' + kind;
  el.textContent = text;
}
async function saveEdit() {
  const title = $('edTitle').value.trim();
  if (!title) { showEdMsg('err', '제목을 입력해 주세요.'); return; }
  $('edSave').disabled = true;
  try {
    const r = await apiPost({
      action: 'update_book', pin: S.pin, id: editBookId,
      title: title,
      category: $('edCategory').value,
      date: $('edDate').value,
      description: $('edDesc').value.trim(),
      featured: $('edFeatured').checked,
      tocJson: JSON.stringify(collectToc('edTocRows')),
    });
    if (!r || !r.ok) throw new Error((r && r.error) || '저장에 실패했습니다.');
    $('editModal').classList.remove('open');
    toast('✏️ 저장했습니다');
    const curId = editBookId;
    await refreshLibrary(true);
    if (S.book && S.book.id === curId) {
      const nb = findBookById(curId);
      if (nb) {
        S.book = nb;
        $('rdTitle').textContent = nb.title;
        $('btnDownload').href = nb.downloadUrl || nb.pdfUrl || '#';
        buildToc();
      }
    }
  } catch (e) {
    showEdMsg('err', (e && e.message) ? e.message : '저장 오류');
  } finally {
    $('edSave').disabled = false;
  }
}

/* ─────────────────────────  Admin : 설정  ───────────────────────── */

function fillSettingsForm() {
  if (!$('stTitle')) return;
  $('stTitle').value = S.settings.siteTitle || '';
  $('stSubtitle').value = S.settings.subtitle || '';
  $('stBanner').value = S.settings.bannerNote || '';
}
function showStMsg(kind, text) {
  const el = $('stMsg');
  el.className = 'ad-msg show ' + kind;
  el.textContent = text;
}
async function saveSettings() {
  const payload = {
    action: 'save_settings', pin: S.pin,
    siteTitle: $('stTitle').value.trim(),
    subtitle: $('stSubtitle').value.trim(),
    bannerNote: $('stBanner').value.trim(),
  };
  if (!payload.siteTitle) { showStMsg('err', '서재 제목을 입력해 주세요.'); return; }
  $('stSave').disabled = true;
  try {
    const r = await apiPost(payload);
    if (!r || !r.ok) throw new Error((r && r.error) || '저장에 실패했습니다.');
    S.settings = r.settings || S.settings;
    renderHeader();
    showStMsg('ok', '✅ 저장했습니다');
    toast('설정을 저장했습니다');
  } catch (e) {
    showStMsg('err', (e && e.message) ? e.message : '저장 오류');
  } finally {
    $('stSave').disabled = false;
  }
}

/* ─────────────────────────  Confirm modal  ───────────────────────── */

function askConfirm(title, msg, okLabel) {
  $('cfTitle').textContent = title;
  $('cfMsg').textContent = msg;
  $('cfOk').textContent = okLabel || '삭제';
  $('confirmModal').classList.add('open');
  return new Promise((resolve) => { confirmResolve = resolve; });
}
function closeConfirm(v) {
  $('confirmModal').classList.remove('open');
  if (confirmResolve) { const r = confirmResolve; confirmResolve = null; r(v); }
}
function closeModals() {
  $('pinModal').classList.remove('open');
  $('editModal').classList.remove('open');
  if ($('confirmModal').classList.contains('open')) closeConfirm(false);
}

/* ─────────────────────────  Events  ───────────────────────── */

function bindEvents() {
  // header / library
  $('adminHeaderBtn').addEventListener('click', () => openAdmin(S.adminTab || 'up'));
  $('adminQuickBtn').addEventListener('click', () => openAdmin('up'));
  $('filterPills').addEventListener('click', (e) => {
    const p = e.target.closest('.pill');
    if (!p) return;
    S.filter = p.dataset.cat;
    renderFilters(); renderGrid();
  });
  $('libSearch').addEventListener('input', (e) => { S.q = e.target.value; renderGrid(); });
  $('grid').addEventListener('click', (e) => {
    const c = e.target.closest('.card');
    if (c) openReader(c.dataset.id, 1);
  });

  // reader top
  $('rdBack').addEventListener('click', closeReader);
  $('btnToc').addEventListener('click', () => { if ($('sideDrawer').classList.contains('open') && S.drawerTab === 'toc') closeAllPanels(); else { S.drawerTab = 'toc'; openSidePanel('toc'); } });
  $('btnSearch').addEventListener('click', () => { if ($('searchPanel').classList.contains('open')) closeAllPanels(); else openSidePanel('search'); });
  $('btnShare').addEventListener('click', shareCurrent);
  $('btnFull').addEventListener('click', toggleFullscreen);
  $('rdEditBtn').addEventListener('click', () => {
    if (!S.book) return;
    const b = findBookById(S.book.id) || S.book;
    openAdmin('manage');
    openEditModal(b);
  });
  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement;
    $('btnFull').classList.toggle('active', on);
    const lb = $('btnFull').querySelector('.lb');
    if (lb) lb.textContent = on ? '나가기' : '전체화면';
  });

  // reader bottom
  $('rdPrev').addEventListener('click', prevPage);
  $('rdNext').addEventListener('click', nextPage);
  $('pageSlider').addEventListener('input', (e) => {
    const p = clampPage(e.target.value);
    $('pageBadge').textContent = (S.mode === 'spread') ? $('pageBadge').textContent : (p + ' / ' + (S.numPages || 1));
    $('pageInput').value = String(p);
  });
  $('pageSlider').addEventListener('change', (e) => {
    const p = clampPage(e.target.value);
    if (p !== S.page) { S.page = p; updatePageUi(); writeHash(true); const idx = p - 1; if (S.flip) { try { S.flip.turnToPage(idx); } catch (err) {} } ensureAround(idx); }
  });
  $('pageInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); goPage(e.target.value, false); e.target.blur(); } });
  $('pageInput').addEventListener('change', (e) => { goPage(e.target.value, false); });
  $('zoomIn').addEventListener('click', () => setZoom(S.zoom + 0.2));
  $('zoomOut').addEventListener('click', () => setZoom(S.zoom - 0.2));
  $('zoomFit').addEventListener('click', () => setZoom(1));
  $('rdRetry').addEventListener('click', async () => {
    if (!S.book) return;
    const b = S.book; const p = S.page;
    $('rdError').classList.remove('show');
    S.book = null;
    S.pdfCache.delete(b.id);
    await openReader(b.id, p, { fromHash: true });
  });

  // side panels
  $('tabToc').addEventListener('click', () => setDrawerTab('toc'));
  $('tabThumbs').addEventListener('click', () => setDrawerTab('thumbs'));
  $('sideClose').addEventListener('click', closeAllPanels);
  $('searchClose').addEventListener('click', closeAllPanels);
  $('panelBackdrop').addEventListener('click', closeAllPanels);
  $('tocList').addEventListener('click', (e) => {
    const it = e.target.closest('.toc-item');
    if (!it) return;
    goPage(parseInt(it.dataset.page, 10), false);
    closeAllPanels();
  });
  $('thumbGrid').addEventListener('click', (e) => {
    const b = e.target.closest('.thumb-btn');
    if (!b) return;
    goPage(parseInt(b.dataset.page, 10), false);
    closeAllPanels();
  });
  $('searchBtn').addEventListener('click', () => runSearch($('searchInput').value));
  $('searchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runSearch(e.target.value); } });
  let searchDeb = null;
  $('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchDeb);
    const v = e.target.value;
    if (!v.trim()) { S.searchSeq++; $('searchResults').innerHTML = ''; $('searchProgress').textContent = ''; return; }
    if (v.trim().length >= 2) searchDeb = setTimeout(() => runSearch(v), 450);
  });
  $('searchResults').addEventListener('click', (e) => {
    const it = e.target.closest('.sr-item');
    if (!it) return;
    goPage(parseInt(it.dataset.page, 10), false);
    closeAllPanels();
  });

  // admin
  $('adClose').addEventListener('click', closeAdmin);
  $('adLock').addEventListener('click', lockAdmin);
  $('adminBackdrop').addEventListener('click', closeAdmin);
  $('stLock').addEventListener('click', lockAdmin);
  document.querySelectorAll('.ad-tab').forEach((b) => b.addEventListener('click', () => setAdminTab(b.dataset.tab)));

  $('pinOk').addEventListener('click', submitPin);
  $('pinCancel').addEventListener('click', () => $('pinModal').classList.remove('open'));
  $('pinModal').addEventListener('click', (e) => { if (e.target === $('pinModal')) $('pinModal').classList.remove('open'); });
  $('pinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitPin(); } });

  // upload
  $('dropZone').addEventListener('click', () => $('pdfFile').click());
  $('dropZone').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('pdfFile').click(); } });
  $('dropZone').addEventListener('dragover', (e) => { e.preventDefault(); $('dropZone').classList.add('drag'); });
  $('dropZone').addEventListener('dragleave', () => $('dropZone').classList.remove('drag'));
  $('dropZone').addEventListener('drop', (e) => {
    e.preventDefault(); $('dropZone').classList.remove('drag');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });
  $('pdfFile').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) handleFile(f); e.target.value = ''; });
  $('upTocAdd').addEventListener('click', () => appendTocRow('upTocRows'));
  $('edTocAdd').addEventListener('click', () => appendTocRow('edTocRows'));
  $('upTocRows').addEventListener('click', (e) => { const b = e.target.closest('.toc-del'); if (b) b.closest('.toc-edit-row').remove(); });
  $('edTocRows').addEventListener('click', (e) => { const b = e.target.closest('.toc-del'); if (b) b.closest('.toc-edit-row').remove(); });
  $('upSubmit').addEventListener('click', submitUpload);
  $('upReset').addEventListener('click', resetUploadForm);

  // manage
  $('mgList').addEventListener('click', onManageClick);
  $('btnSync').addEventListener('click', syncDrive);
  $('btnFolder').addEventListener('click', (e) => { if (!S.folderUrl) { e.preventDefault(); toast('드라이브 폴더 주소를 불러오지 못했어요'); } else { $('btnFolder').href = S.folderUrl; } });

  // edit modal
  $('edClose').addEventListener('click', () => $('editModal').classList.remove('open'));
  $('edCancel').addEventListener('click', () => $('editModal').classList.remove('open'));
  $('edSave').addEventListener('click', saveEdit);
  $('editModal').addEventListener('click', (e) => { if (e.target === $('editModal')) $('editModal').classList.remove('open'); });

  // settings
  $('stSave').addEventListener('click', saveSettings);

  // confirm
  $('cfOk').addEventListener('click', () => closeConfirm(true));
  $('cfCancel').addEventListener('click', () => closeConfirm(false));
  $('confirmModal').addEventListener('click', (e) => { if (e.target === $('confirmModal')) closeConfirm(false); });

  // keyboard
  document.addEventListener('keydown', onKeyDown);

  // resize + hash
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(onResize, 220); });
  window.addEventListener('orientationchange', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(onResize, 320); });
  window.addEventListener('popstate', onHashChange);
  window.addEventListener('hashchange', onHashChange);
}

function onKeyDown(ev) {
  const tag = (ev.target && ev.target.tagName) || '';
  const inField = (tag === 'INPUT' && ev.target.type !== 'range' && ev.target.type !== 'checkbox') || tag === 'TEXTAREA' || tag === 'SELECT';

  if ($('pinModal').classList.contains('open')) {
    if (ev.key === 'Escape') { $('pinModal').classList.remove('open'); ev.preventDefault(); }
    return; // Enter handled by input's own handler
  }
  if ($('editModal').classList.contains('open') || $('confirmModal').classList.contains('open')) {
    if (ev.key === 'Escape') { closeModals(); ev.preventDefault(); }
    return;
  }
  if ($('adminDrawer').classList.contains('open') && ev.key === 'Escape' && !inField) { closeAdmin(); return; }

  if (!$('reader').classList.contains('show')) return;
  if (inField) return;
  if (ev.key === 'ArrowRight' || ev.key === 'PageDown') { ev.preventDefault(); nextPage(); }
  else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); prevPage(); }
  else if (ev.key === 'Home') { ev.preventDefault(); goPage(1, false); }
  else if (ev.key === 'End') { ev.preventDefault(); goPage(S.numPages, false); }
  else if (ev.key === 'Escape') {
    if (anyPanelOpen()) closeAllPanels();
    else if ($('adminDrawer').classList.contains('open')) closeAdmin();
    else closeReader();
  }
}

/* ─────────────────────────  Init  ───────────────────────── */

async function init() {
  bindEvents();
  $('grid').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
  try {
    const saved = localStorage.getItem(STORE_PIN);
    if (saved) {
      try {
        const r = await apiPost({ action: 'verify_pin', pin: saved });
        if (r && r.ok) { S.admin = true; S.pin = saved; }
        else localStorage.removeItem(STORE_PIN);
      } catch (e) {}
    }
  } catch (e) {}
  try {
    await refreshLibrary(false);
  } catch (e) {
    showLibError(e);
  }
  const parsed = parseHash();
  if (parsed) openReader(parsed.id, parsed.page, { fromHash: true });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
