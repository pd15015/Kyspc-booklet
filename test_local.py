#!/usr/bin/env python3
"""Playwright E2E for KYSPC 주보·책자 플립북 (work/kyspc-booklet/index.html).

실행: LD_LIBRARY_PATH=/workspace/work/chromium-libs python3 work/kyspc-booklet/test_local.py

라이브 /exec 백엔드(pd@kychurch.com)에 샘플 주보(sample/sample-bulletin.pdf)를
관리자 UI로 올려 → 서재·플립북·목차·검색·공유·딥링크·데스크톱 펼침면을 검증하고
미리보기 스크린샷을 downloads/ 에 남긴 뒤, 테스트 행과 드라이브 파일을 정리한다.
"""
import asyncio
import base64
import http.server
import json
import os
import re
import socketserver
import sys
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent
WORKSPACE = ROOT.parent.parent
DOWN = WORKSPACE / "downloads"
TMP = WORKSPACE / "tmp" / "booklet"
SAMPLE = ROOT / "sample" / "sample-bulletin.pdf"
EXEC_URL = "https://script.google.com/macros/s/AKfycbwUILOHvwxXPcuv2pKBXBxrAGB4tvJnXWRXrMfQw6uSx98Q4ca-YBPzwo_m237ZzDYF/exec"
PORT = 8135
BASE = f"http://127.0.0.1:{PORT}/index.html"
ADMIN_PIN = os.environ.get("KYSPC_ADMIN_PIN", "15015")

fails = []
passes = []


def check(name, cond, extra=""):
    if cond:
        passes.append(name)
        print("PASS", name, ("— " + str(extra)) if extra != "" else "")
    else:
        fails.append((name, extra))
        print("FAIL", name, "—", extra)


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def log_message(self, *a):
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server():
    srv = Server(("127.0.0.1", PORT), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def api_get(params, timeout=90):
    with urllib.request.urlopen(EXEC_URL + "?" + urllib.parse.urlencode(params), timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def api_post(payload, timeout=120):
    req = urllib.request.Request(EXEC_URL, data=json.dumps(payload).encode("utf-8"),
                                 headers={"Content-Type": "text/plain;charset=utf-8"}, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def cleanup_all():
    try:
        d = api_get({"api": "list", "pin": ADMIN_PIN, "includeHidden": "1"})
        for b in d.get("books", []):
            api_post({"action": "delete_book", "pin": ADMIN_PIN, "id": b["id"], "purge": True})
        r = api_post({"action": "save_settings", "pin": ADMIN_PIN, "bannerNote": ""})
        return True
    except Exception as ex:  # noqa
        print("WARN cleanup:", ex)
        return False


async def wait_reader_ready(page, timeout=60000):
    await page.wait_for_function(
        """() => {
            const r = document.querySelector('#reader');
            return r && r.classList.contains('show')
              && !document.querySelector('#rdLoading').classList.contains('show')
              && !document.querySelector('#rdError').classList.contains('show')
              && document.querySelectorAll('#bookHost canvas.pg-canvas').length > 0;
        }""", timeout=timeout)


async def wait_badge(page, expect, timeout=8000):
    try:
        await page.wait_for_function(
            "(t) => (document.querySelector('#pageBadge').textContent || '').trim() === t",
            arg=expect, timeout=timeout)
        return True
    except Exception:
        return False


async def canvas_has_ink(page):
    return await page.evaluate(
        """() => {
            const cvs = [...document.querySelectorAll('#bookHost canvas.pg-canvas')];
            for (const c of cvs) {
                const el = c.parentElement;
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || c.width < 10) continue;
                try {
                    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
                    let ink = 0;
                    for (let i = 0; i < d.length; i += 4 * 389) {
                        if (d[i] < 235 || d[i+1] < 235 || d[i+2] < 235) ink++;
                    }
                    if (ink > 4) return true;
                } catch (e) {}
            }
            return false;
        }""")


def attach_console(page, bag):
    def on_console(msg):
        if msg.type == "error":
            bag.append("console.error: " + msg.text)
    def on_pageerror(err):
        bag.append("pageerror: " + str(err))
    page.on("console", on_console)
    page.on("pageerror", on_pageerror)


async def main():
    assert SAMPLE.exists(), "sample PDF missing"
    TMP.mkdir(parents=True, exist_ok=True)
    DOWN.mkdir(parents=True, exist_ok=True)
    cleanup_all()
    srv = start_server()
    errs_mobile = []
    errs_desktop = []
    book_id = None
    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            ctx = await browser.new_context(viewport={"width": 390, "height": 844},
                                            permissions=["clipboard-read", "clipboard-write"])
            page = await ctx.new_page()
            attach_console(page, errs_mobile)

            # ── 1. Library empty state ────────────────────────────────
            await page.goto(BASE, wait_until="domcontentloaded")
            await page.wait_for_selector("#emptyState:not([hidden]) .btn-gold", timeout=30000)
            check("empty state shows when library has 0 books",
                  "아직 서재가 비어 있어요" in await page.inner_text("#emptyState"))
            check("hero title default", (await page.inner_text("#libTitle")).strip() == "KYSPC 주보·책자")

            # ── 2. Admin PIN → upload tab ──────────────────────────────
            await page.click("#adminQuickBtn")
            await page.wait_for_selector("#pinModal.open", timeout=5000)
            await page.fill("#pinInput", "0000")
            await page.click("#pinOk")
            await page.wait_for_function("() => document.querySelector('#pinErr').textContent.length > 0", timeout=20000)
            check("wrong PIN shows error", "PIN" in await page.inner_text("#pinErr"))
            await page.fill("#pinInput", ADMIN_PIN)
            await page.click("#pinOk")
            await page.wait_for_selector("#adminDrawer.open", timeout=20000)
            check("admin drawer opens after PIN 15015", await page.is_visible("#paneUp"))

            # ── 3. Upload PDF via Admin UI ──────────────────────────────
            await page.set_input_files("#pdfFile", str(SAMPLE))
            await page.wait_for_selector("#upPreview:not([hidden])", timeout=10000)
            await page.wait_for_function(
                "() => (document.querySelector('#upFileMeta').textContent || '').includes('6쪽')", timeout=30000)
            meta = await page.inner_text("#upFileMeta")
            check("client-side PDF page count detected (6쪽)", "6쪽" in meta, meta)
            toc_rows = await page.locator("#upTocRows .toc-edit-row").count()
            check("client-side outline → TOC rows (6)", toc_rows == 6, toc_rows)
            first_toc_title = await page.input_value("#upTocRows .toc-edit-row:first-child .toc-t")
            check("outline TOC prefill title", "표지" in first_toc_title, first_toc_title)
            cover_src = await page.get_attribute("#upCoverImg", "src")
            check("client-side cover JPEG generated", bool(cover_src and cover_src.startswith("data:image/jpeg")),
                  (cover_src or "")[:32])
            await page.fill("#upTitle", "2026년 12월 27일 주일 주보")
            await page.select_option("#upCategory", "주보")
            await page.fill("#upDate", "2026-12-27")
            await page.fill("#upDesc", "대강절 네 번째 주일 · 기다림의 자리 — 샘플 주보")
            await page.click(".toggle-row:has(#upFeatured) .switch span")
            await page.click("#upSubmit")
            await page.wait_for_function(
                "() => document.querySelector('#paneManage').classList.contains('active') && document.querySelectorAll('#mgList .mg-item').length === 1",
                timeout=60000)
            check("upload via UI succeeded → manage tab shows 1 book",
                  "2026년 12월 27일 주일 주보" in await page.inner_text("#mgList"))
            d = api_get({"api": "list"})
            check("backend list has 1 book after UI upload", d.get("ok") and len(d.get("books", [])) == 1)
            book = d["books"][0]
            book_id = book["id"]
            check("uploaded book has coverUrl (Drive thumbnail)", "thumbnail?id=" in (book.get("coverUrl") or ""), book.get("coverUrl"))
            check("uploaded book has tocJson (6 entries)", len(json.loads(book.get("tocJson") or "[]")) == 6)
            check("uploaded book pageCount 6 & featured", book.get("pageCount") == 6 and book.get("featured") is True)

            # ── 4. Admin manage: edit modal + featured toggle + sync ────
            await page.click("#mgList .mg-item [data-act='edit']")
            await page.wait_for_selector("#editModal.open", timeout=5000)
            check("edit modal filled (title)", (await page.input_value("#edTitle")) == "2026년 12월 27일 주일 주보")
            ed_rows = await page.locator("#edTocRows .toc-edit-row").count()
            check("edit modal shows 6 TOC rows", ed_rows == 6, ed_rows)
            await page.click("#edCancel")
            await page.wait_for_selector("#editModal.open", state="detached", timeout=3000) if False else None
            await page.wait_for_function("() => !document.querySelector('#editModal').classList.contains('open')", timeout=3000)
            # featured toggle off/on
            await page.click("#mgList .mg-item [data-act='feat']")
            await page.wait_for_function("() => !document.querySelector('#mgList .mg-item .chip.gold')", timeout=30000)
            check("featured toggle off works", True)
            await page.click("#mgList .mg-item [data-act='feat']")
            await page.wait_for_function("() => !!document.querySelector('#mgList .mg-item .chip.gold')", timeout=30000)
            check("featured toggle on works", True)
            # drive sync (nothing new)
            await page.click("#btnSync")
            try:
                await page.wait_for_function(
                    "() => (document.querySelector('#toast').textContent || '').includes('드라이브')", timeout=40000)
                sync_ok = True
            except Exception:
                sync_ok = False
            sync_toast = await page.evaluate("() => document.querySelector('#toast').textContent")
            check("drive sync runs", sync_ok and "드라이브" in sync_toast, sync_toast)
            await page.wait_for_function("() => !document.querySelector('#btnSync').disabled", timeout=30000)
            # folder button href
            folder_href = await page.get_attribute("#btnFolder", "href")
            check("drive folder link present", "drive.google.com/drive/folders/" in (folder_href or ""), folder_href)

            # close admin drawer
            await page.click("#adClose")
            await page.wait_for_function("() => !document.querySelector('#adminDrawer').classList.contains('open')", timeout=3000)
            await page.wait_for_timeout(550)

            # ── 5. Library view (mobile 390) ────────────────────────────
            await page.wait_for_selector("#featured .featured", timeout=10000)
            check("featured card shows title", "2026년 12월 27일 주일 주보" in await page.inner_text("#featured"))
            check("featured card shows date & pages", "2026.12.27 (주일)" in await page.inner_text("#featured") and "6쪽" in await page.inner_text("#featured"))
            check("grid card shows book", await page.locator("#grid .card").count() == 1)
            # cover image loaded from Drive thumbnail
            try:
                await page.wait_for_function(
                    "() => { const i = document.querySelector('#featured .f-cover img'); return i && i.complete && i.naturalWidth > 20; }",
                    timeout=15000)
                cover_ok = True
            except Exception:
                cover_ok = False
            check("featured cover image loaded (Drive thumbnail w/ no-referrer)", cover_ok)
            sw = await page.evaluate("() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)")
            check("no horizontal overflow (390 library)", sw <= 391, sw)
            await page.screenshot(path=str(DOWN / "kyspc-booklet-library-preview.png"))

            # category filter + library search
            await page.click("#filterPills .pill[data-cat='보고서']")
            await page.wait_for_selector("#emptyState:not([hidden])", timeout=3000)
            check("filter 보고서 → empty result state", "찾는 책이 없어요" in await page.inner_text("#emptyState"))
            await page.click("#filterPills .pill[data-cat='전체']")
            await page.fill("#libSearch", "주일")
            await page.wait_for_function("() => document.querySelectorAll('#grid .card').length === 1", timeout=3000)
            await page.fill("#libSearch", "없는책검색")
            await page.wait_for_function("() => document.querySelectorAll('#grid .card').length === 0", timeout=3000)
            await page.fill("#libSearch", "")
            await page.wait_for_function("() => document.querySelectorAll('#grid .card').length === 1", timeout=3000)
            check("library search filters grid", True)

            # ── 6. Open reader from featured button ─────────────────────
            await page.click("#featured [data-open]")
            await wait_reader_ready(page)
            await page.wait_for_function("() => window.innerWidth >= 0")  # settle
            check("reader opens & PDF.js renders pages (no CORS error)", await canvas_has_ink(page))
            check("reader title", (await page.inner_text("#rdTitle")).strip() == "2026년 12월 27일 주일 주보")
            check("mobile portrait → single-page badge 1 / 6", await wait_badge(page, "1 / 6", 5000),
                  await page.inner_text("#pageBadge"))
            check("single-page mode (no spine)", await page.evaluate("() => document.querySelector('#spine').hidden === true"))
            check("deep-link hash set", "#b=" in await page.evaluate("() => location.hash"), await page.evaluate("() => location.hash"))
            dl_href = await page.get_attribute("#btnDownload", "href")
            check("download link is Drive uc download URL", "export=download&id=" in (dl_href or ""), dl_href)
            # download URL reachable (HTTP 200 after redirect)
            try:
                req = urllib.request.Request(dl_href, method="HEAD", headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=40) as r:
                    dl_status = r.status
                    dl_len = r.headers.get("Content-Length")
            except Exception as ex:
                dl_status = str(ex); dl_len = None
            check("download URL reachable (HTTP 200)", dl_status == 200, f"{dl_status} len={dl_len}")

            # ── 7. Page flip (next button + keyboard) ───────────────────
            await page.click("#rdNext")
            check("next → flip animation reaches page 2", await wait_badge(page, "2 / 6", 6000), await page.inner_text("#pageBadge"))
            await page.wait_for_function("() => (location.hash || '').includes('p=2')", timeout=3000)
            check("hash p=2 after flip", True)
            # wait a moment for page 2 to render
            await page.wait_for_function(
                "() => { const cs=[...document.querySelectorAll('#bookHost canvas.pg-canvas')]; return cs.length >= 2; }", timeout=3000)
            check("page 2 canvas has Korean ink after flip", await canvas_has_ink(page))
            await page.screenshot(path=str(DOWN / "kyspc-booklet-flipbook-preview.png"))

            await page.keyboard.press("ArrowRight")
            check("keyboard ArrowRight → page 3", await wait_badge(page, "3 / 6", 6000), await page.inner_text("#pageBadge"))
            await page.keyboard.press("ArrowLeft")
            check("keyboard ArrowLeft → page 2", await wait_badge(page, "2 / 6", 6000), await page.inner_text("#pageBadge"))
            await page.click("#rdPrev")
            check("prev → page 1", await wait_badge(page, "1 / 6", 6000), await page.inner_text("#pageBadge"))

            # slider & page input
            await page.evaluate("() => { const s=document.querySelector('#pageSlider'); s.value='4'; s.dispatchEvent(new Event('input',{bubbles:true})); s.dispatchEvent(new Event('change',{bubbles:true})); }")
            check("slider jump → page 4", await wait_badge(page, "4 / 6", 5000), await page.inner_text("#pageBadge"))
            await page.fill("#pageInput", "5")
            await page.press("#pageInput", "Enter")
            check("page input jump → page 5", await wait_badge(page, "5 / 6", 5000), await page.inner_text("#pageBadge"))

            # zoom
            await page.click("#zoomIn")
            await page.wait_for_function("() => document.querySelector('#zoomVal').textContent === '120%'", timeout=3000)
            check("zoom in → 120% & zoomed class", await page.evaluate("() => document.querySelector('#rdStage').classList.contains('zoomed')"))
            await page.click("#zoomFit")
            await page.wait_for_function("() => document.querySelector('#zoomVal').textContent === '100%'", timeout=3000)
            check("zoom fit → 100%", True)

            # share (clipboard)
            await page.click("#btnShare")
            await page.wait_for_function("() => (document.querySelector('#toast').textContent || '').includes('링크')", timeout=5000)
            clip = ""
            try:
                clip = await page.evaluate("() => navigator.clipboard.readText()")
            except Exception as ex:
                clip = "ERR " + str(ex)
            check("share copies deep-link URL (with page)", clip.startswith("http") and "#b=" in clip and "p=5" in clip, clip)
            share_toast = await page.evaluate("() => document.querySelector('#toast').textContent")
            check("share toast shown", "링크" in share_toast, share_toast)

            # ── 8. TOC drawer (custom) ───────────────────────────────────
            await page.click("#btnToc")
            await page.wait_for_selector("#sideDrawer.open", timeout=3000)
            await page.wait_for_function("() => document.querySelectorAll('#tocList .toc-item').length === 6", timeout=5000)
            toc_titles = await page.locator("#tocList .toc-item .toc-name").all_inner_texts()
            check("TOC drawer lists 6 custom entries", len(toc_titles) == 6, toc_titles[:2])
            active = await page.locator("#tocList .toc-item.active .toc-name").all_inner_texts()
            check("TOC highlights current chapter (page 5 → 기도 제목)", any("기도" in a for a in active), active)
            await page.wait_for_timeout(450)
            await page.screenshot(path=str(TMP / "toc-drawer.png"))
            await page.click("#tocList .toc-item[data-page='3']")
            check("TOC click jumps to page 3", await wait_badge(page, "3 / 6", 5000), await page.inner_text("#pageBadge"))
            await page.wait_for_function("() => !document.querySelector('#sideDrawer').classList.contains('open')", timeout=3000)
            check("TOC drawer closes after jump", True)

            # ── 9. Thumbnails tab ───────────────────────────────────────
            await page.click("#btnToc")
            await page.wait_for_selector("#sideDrawer.open", timeout=3000)
            await page.click("#tabThumbs")
            await page.wait_for_function("() => document.querySelectorAll('#thumbGrid .thumb-btn').length === 6", timeout=5000)
            await page.wait_for_function(
                "() => { const c=document.querySelector('#thumbGrid .thumb-btn canvas'); return c && c.width > 10; }", timeout=15000)
            await page.wait_for_timeout(1200)
            thumb_ink = await page.evaluate(
                """() => { const c=document.querySelector('#thumbGrid .thumb-btn canvas'); const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let ink=0; for(let i=0;i<d.length;i+=4*211){ if(d[i]<235) ink++; } return ink; }""")
            check("thumbnails rendered", thumb_ink > 5, thumb_ink)
            await page.click("#thumbGrid .thumb-btn[data-page='6']")
            check("thumbnail click jumps to page 6", await wait_badge(page, "6 / 6", 5000), await page.inner_text("#pageBadge"))
            await page.wait_for_function("() => !document.querySelector('#sideDrawer').classList.contains('open')", timeout=3000)
            await page.click("#tabToc") if False else None

            # ── 10. Full-text search (Korean + English) ─────────────────
            await page.click("#btnSearch")
            await page.wait_for_selector("#searchPanel.open", timeout=3000)
            await page.fill("#searchInput", "은혜")
            await page.click("#searchBtn")
            await page.wait_for_function("() => document.querySelectorAll('#searchResults .sr-item').length > 0", timeout=30000)
            ko_prog = await page.inner_text("#searchProgress")
            ko_pages = await page.locator("#searchResults .sr-item .sr-page").all_inner_texts()
            ko_marks = await page.locator("#searchResults .sr-item mark").all_inner_texts()
            check("Korean search '은혜' finds page(s)", "p.2" in ko_pages, ko_pages)
            check("Korean search highlights <mark>은혜</mark>", all(m == "은혜" for m in ko_marks) and len(ko_marks) > 0, ko_marks[:4])
            check("search progress shows page count", "쪽" in ko_prog, ko_prog)
            # screenshot with search results open (mobile 390)
            await page.screenshot(path=str(DOWN / "kyspc-booklet-toc-search-preview.png"))
            # click result → jumps
            await page.click("#searchResults .sr-item[data-page='2']")
            check("search result click jumps to its page (2)", await wait_badge(page, "2 / 6", 5000), await page.inner_text("#pageBadge"))
            await page.wait_for_function("() => !document.querySelector('#searchPanel').classList.contains('open')", timeout=3000)
            check("search panel closes after jump", True)

            # English search
            await page.click("#btnSearch")
            await page.wait_for_selector("#searchPanel.open", timeout=3000)
            await page.fill("#searchInput", "grace")
            await page.press("#searchInput", "Enter")
            await page.wait_for_function("() => document.querySelectorAll('#searchResults .sr-item').length > 0", timeout=30000)
            en_pages = await page.locator("#searchResults .sr-item .sr-page").all_inner_texts()
            en_marks = await page.locator("#searchResults .sr-item mark").all_inner_texts()
            check("English search 'grace' finds pages", any(p in en_pages for p in ["p.2", "p.6"]), en_pages)
            check("English search highlighting is case-insensitive (grace/Grace)", any(m.lower() == "grace" for m in en_marks), en_marks[:4])
            # case-insensitive: search "GRACE"
            await page.fill("#searchInput", "GRACE")
            await page.click("#searchBtn")
            await page.wait_for_function("() => document.querySelectorAll('#searchResults .sr-item').length > 0", timeout=30000)
            en2_pages = await page.locator("#searchResults .sr-item .sr-page").all_inner_texts()
            check("uppercase search GRACE matches same pages", sorted(set(en2_pages)) == sorted(set(en_pages)), en2_pages)
            # compact Korean search (space difference: "기다림의자리" vs "기다림의 자리")
            await page.fill("#searchInput", "기다림의자리")
            await page.click("#searchBtn")
            await page.wait_for_function("() => document.querySelectorAll('#searchResults .sr-item').length > 0", timeout=30000)
            sp_pages = await page.locator("#searchResults .sr-item .sr-page").all_inner_texts()
            check("Korean search tolerates spacing ('기다림의자리')", "p.2" in sp_pages, sp_pages)
            # no-result state
            await page.fill("#searchInput", "zzqqxx없는단어")
            await page.press("#searchInput", "Enter")
            await page.wait_for_function("() => document.querySelector('#searchResults').textContent.includes('검색 결과가 없어요')", timeout=30000)
            check("no-result message shown", True)
            await page.click("#searchClose")
            await page.wait_for_function("() => !document.querySelector('#searchPanel').classList.contains('open')", timeout=3000)

            # ── 11. Deep link + reload ───────────────────────────────────
            await page.evaluate("(id) => { location.hash = '#b=' + id + '&p=3'; }", book_id)
            await page.wait_for_timeout(600)
            check("hash change → jumps to page 3", await wait_badge(page, "3 / 6", 8000), await page.inner_text("#pageBadge"))
            await page.reload(wait_until="domcontentloaded")
            await wait_reader_ready(page)
            check("reload on deep link opens reader at page 3", await wait_badge(page, "3 / 6", 8000), await page.inner_text("#pageBadge"))

            # admin quick-edit button visible on reader top bar
            check("admin quick-edit button visible for admin", await page.is_visible("#rdEditBtn"))

            # close reader → back to library
            await page.click("#rdBack")
            await page.wait_for_function("() => !document.querySelector('#reader').classList.contains('show')", timeout=5000)
            check("back button closes reader", not await page.is_visible("#reader"))
            check("hash cleared", (await page.evaluate("() => location.hash")) == "", await page.evaluate("() => location.hash"))
            await page.wait_for_selector("#featured .featured", timeout=5000)

            # ── 12. Outline-only TOC merge (custom toc cleared) ──────────
            api_post({"action": "update_book", "pin": ADMIN_PIN, "id": book_id, "tocJson": ""})
            await page.reload(wait_until="domcontentloaded")
            await page.wait_for_selector("#featured .featured", timeout=20000)
            await page.click("#featured [data-open]")
            await wait_reader_ready(page)
            await page.click("#btnToc")
            await page.wait_for_selector("#sideDrawer.open", timeout=3000)
            await page.wait_for_function("() => document.querySelectorAll('#tocList .toc-item').length === 6", timeout=5000)
            n_outline = await page.locator("#tocList .toc-item.outline").count()
            check("PDF built-in outline fills TOC when custom toc empty", n_outline == 6, n_outline)
            await page.click("#tocList .toc-item[data-page='6']")
            check("outline TOC entry jumps to page 6", await wait_badge(page, "6 / 6", 5000), await page.inner_text("#pageBadge"))
            await page.keyboard.press("Escape")
            await page.wait_for_timeout(300)
            await page.keyboard.press("Escape")
            await page.wait_for_function("() => !document.querySelector('#reader').classList.contains('show')", timeout=5000)
            check("Escape closes reader", True)
            # restore custom TOC via API for cleanliness of reader test data
            api_post({"action": "update_book", "pin": ADMIN_PIN, "id": book_id, "tocJson": json.dumps([
                {"title": "표지 — 2026.12.27 주일 주보", "page": 1},
                {"title": "목회 칼럼 — 기다림의 자리", "page": 2},
                {"title": "예배 순서", "page": 3},
                {"title": "교회 소식 · 광고", "page": 4},
                {"title": "기도 제목", "page": 5},
                {"title": "English Summary", "page": 6},
            ], ensure_ascii=False)})

            # ── 13. Admin settings save (banner note) ────────────────────
            await page.click("#adminHeaderBtn")
            await page.wait_for_selector("#adminDrawer.open", timeout=5000)
            await page.click(".ad-tab[data-tab='settings']")
            await page.fill("#stBanner", "이번 주 주보가 올라왔습니다")
            await page.click("#stSave")
            await page.wait_for_function("() => document.querySelector('#stMsg').textContent.includes('저장')", timeout=20000)
            await page.wait_for_function("() => !document.querySelector('#bannerNote').hidden", timeout=5000)
            check("settings save → banner note strip shown", "이번 주 주보가 올라왔습니다" in await page.inner_text("#bannerNote"))
            await page.fill("#stBanner", "")
            await page.click("#stSave")
            await page.wait_for_function("() => document.querySelector('#bannerNote').hidden === true", timeout=20000)
            check("banner note cleared", True)
            # lock admin via settings
            await page.click("#stLock")
            await page.wait_for_function("() => !document.querySelector('#adminDrawer').classList.contains('open')", timeout=3000)
            check("admin lock works (header shows lock)", "🔐" in await page.inner_text("#adminHeaderBtn"))

            # ── 14. Desktop 1280×800 two-page spread ─────────────────────
            ctx2 = await browser.new_context(viewport={"width": 1280, "height": 800})
            dp = await ctx2.new_page()
            attach_console(dp, errs_desktop)
            await dp.goto(BASE + "#b=" + book_id + "&p=1", wait_until="domcontentloaded")
            await wait_reader_ready(dp)
            check("desktop reader ready", True)
            badge1 = (await dp.inner_text("#pageBadge")).strip()
            check("desktop spread: cover page badge 1 / 6", badge1 == "1 / 6", badge1)
            check("desktop spread: spine crease shown", await dp.evaluate("() => document.querySelector('#spine').hidden === false"))
            hw = await dp.evaluate("() => document.querySelector('#bookHost').getBoundingClientRect().width")
            ph = await dp.evaluate("() => document.querySelector('#bookHost').getBoundingClientRect().height")
            check("desktop spread: host width ≈ 2 pages (aspect ~A4)", 1.3 < (hw / ph) < 1.5, f"{hw:.0f}x{ph:.0f} ratio {hw/ph:.2f}")
            await dp.wait_for_timeout(1500)  # let remaining pages render
            await dp.click("#rdNext")
            check("desktop next → spread 2–3 / 6", await wait_badge(dp, "2–3 / 6", 6000), await dp.inner_text("#pageBadge"))
            await dp.wait_for_timeout(1200)
            check("desktop spread canvas has ink", await canvas_has_ink(dp))
            swd = await dp.evaluate("() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)")
            check("no horizontal overflow (1280 reader)", swd <= 1281, swd)
            await dp.screenshot(path=str(DOWN / "kyspc-booklet-desktop-preview.png"))
            # desktop keyboard + toc with wide layout
            await dp.keyboard.press("ArrowRight")
            check("desktop ArrowRight → spread 4–5 / 6", await wait_badge(dp, "4–5 / 6", 6000), await dp.inner_text("#pageBadge"))
            await dp.keyboard.press("ArrowRight")
            check("desktop ArrowRight → last page 6 / 6", await wait_badge(dp, "6 / 6", 6000), await dp.inner_text("#pageBadge"))
            # resize to narrow → should switch to single mode
            await dp.set_viewport_size({"width": 700, "height": 800})
            await dp.wait_for_timeout(900)
            await dp.wait_for_function("() => document.querySelector('#spine').hidden === true", timeout=5000)
            check("resize desktop→narrow switches to single-page", await dp.evaluate("() => document.querySelector('#spine').hidden === true"))
            await ctx2.close()

            # ── 15. UI delete (hide) + cleanup purge ─────────────────────
            await page.click("#adminHeaderBtn")
            await page.wait_for_selector("#pinModal.open", timeout=3000)
            await page.fill("#pinInput", ADMIN_PIN)
            await page.click("#pinOk")
            await page.wait_for_selector("#adminDrawer.open", timeout=15000)
            await page.click(".ad-tab[data-tab='manage']")
            await page.wait_for_selector("#mgList .mg-item [data-act='del']", timeout=10000)
            await page.click("#mgList .mg-item [data-act='del']")
            await page.wait_for_selector("#confirmModal.open", timeout=3000)
            await page.click("#cfOk")
            await page.wait_for_function("() => document.querySelector('#mgList').textContent.includes('숨김')", timeout=30000)
            check("UI delete hides book (관리 목록에 숨김 표시)", "숨김" in await page.inner_text("#mgList"))
            pub = api_get({"api": "list"})
            check("hidden book gone from public list", len(pub.get("books", [])) == 0)
            check("restore button offered for hidden book", await page.locator("#mgList [data-act='restore']").count() == 1)

            # ── 15b. Chunked upload path from the UI (force chunk mode) ──
            await page.click("#adClose")
            await page.wait_for_timeout(350)
            cpage = await ctx.new_page()
            attach_console(cpage, errs_mobile)
            await cpage.add_init_script("window.__BOOKLET_SINGLE_LIMIT = 1000;")
            await cpage.goto(BASE, wait_until="domcontentloaded")
            await cpage.wait_for_function("() => document.querySelector('#adminHeaderBtn').textContent.includes('🔓')", timeout=20000)
            await cpage.wait_for_timeout(500)
            await cpage.click("#adminHeaderBtn")
            await cpage.wait_for_selector("#adminDrawer.open", timeout=10000)
            await cpage.click(".ad-tab[data-tab='up']")
            await cpage.set_input_files("#pdfFile", str(SAMPLE))
            await cpage.wait_for_function("() => (document.querySelector('#upFileMeta').textContent || '').includes('6쪽')", timeout=30000)
            await cpage.fill("#upTitle", "E2E 청크 업로드 테스트")
            await cpage.click("#upSubmit")
            await cpage.wait_for_function(
                "() => document.querySelector('#paneManage').classList.contains('active') && document.querySelector('#mgList').textContent.includes('E2E 청크 업로드 테스트')",
                timeout=90000)
            check("chunked upload path from UI (upload_start→chunk→finish) works", True)
            d2 = api_get({"api": "list", "pin": ADMIN_PIN, "includeHidden": "1"})
            cbook = [b for b in d2.get("books", []) if b["title"] == "E2E 청크 업로드 테스트"]
            check("chunked upload book stored in backend with 6 pages & toc", len(cbook) == 1 and cbook[0].get("pageCount") == 6 and len(json.loads(cbook[0].get("tocJson") or "[]")) == 6, len(cbook))
            if cbook:
                fc = api_get({"api": "pdf", "id": cbook[0]["id"]})
                check("chunked UI upload PDF bytes are complete", fc.get("ok") and base64.b64decode(fc["data"]) == SAMPLE.read_bytes())
                api_post({"action": "delete_book", "pin": ADMIN_PIN, "id": cbook[0]["id"], "purge": True})
            await cpage.close()

            check("zero console errors (mobile)", len(errs_mobile) == 0, errs_mobile[:4])
            check("zero console errors (desktop)", len(errs_desktop) == 0, errs_desktop[:4])
            await ctx.close()
            await browser.close()
    finally:
        srv.shutdown()
        cleanup_all()

    # final live state
    d = api_get({"api": "list", "pin": ADMIN_PIN, "includeHidden": "1"})
    check("final cleanup: Books has 0 rows", len(d.get("books", [])) == 0, len(d.get("books", [])))
    check("final settings clean", d.get("settings", {}).get("bannerNote") == "" and d.get("settings", {}).get("siteTitle") == "KYSPC 주보·책자")

    print("\n== %d PASS / %d FAIL ==" % (len(passes), len(fails)))
    for n, e in fails:
        print("  FAILED:", n, e)
    sys.exit(0 if not fails else 1)


if __name__ == "__main__":
    asyncio.run(main())
