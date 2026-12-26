# KYSPC 주보·책자 플립북 (Kyspc-booklet)

코이노스영생장로교회(KYSPC) **열다섯 번째 교회 웹앱** — 주보(週報)·책자·요람·수련회 책자·보고서 PDF를
**책장을 넘기듯 읽는 디지털 서재**입니다. 목차(자동 + 직접 입력), 한글·English 본문 검색, PDF 다운로드,
딥링크 공유, 관리자(PIN `15015`) PDF 업로드를 한 화면에 담았습니다.

- 앱 주소: <https://pd15015.github.io/Kyspc-booklet/> (GitHub Pages `main` / `(root)` 활성화 후)
- 백엔드(Apps Script 웹앱): `https://script.google.com/macros/s/AKfycbwUILOHvwxXPcuv2pKBXBxrAGB4tvJnXWRXrMfQw6uSx98Q4ca-YBPzwo_m237ZzDYF/exec`
- 구글 시트(`pd@kychurch.com`): `KYSPC 주보·책자 라이브러리` — <https://docs.google.com/spreadsheets/d/1HZsYoTTcriDjzyUFHZ-LxibgBKluhtu_TyPO33Jfoac/edit>
- 드라이브 폴더(`pd@kychurch.com`): `KYSPC_주보책자` — <https://drive.google.com/drive/folders/12I7Q0Gbg_Qq8XIkVz1SXsFTKl5X-JZrA>
- Apps Script 프로젝트: `KYSPC 주보·책자 라이브러리` — <https://script.google.com/u/0/home/projects/1MYiUaHynr797o90HPsUeC6_ypwfTP7OQMvv54zcsf60FTMRwwt8F0jXK/edit>
- GitHub 저장소: <https://github.com/pd15015/Kyspc-booklet>
- 관리자 PIN: `15015` — 시트 `Settings.adminPin` 행에만 있습니다(공개 저장소의 `Code.gs` 는 자리표시자 `ADMIN_PIN_HERE`).

## 화면 구성

### 1) 서재 (홈)
- **히어로**: 깊은 남색 그라데이션(`#0f1f3d` → `#1b325c`) + 골드(`#c9a252`) + 크림(`#faf6ef`) 배경, 흰색 KYSPC 로고,
  `KYSPC DIGITAL LIBRARY` 배지, 서재 제목·부제, 금색 **`⬆️ 관리자 올리기`** 버튼, `🔐 관리자` 버튼.
- **상단 공지 띠**(`Settings.bannerNote`)가 있으면 히어로 아래에 표시.
- **최신 대표 카드**: 표지(드라이브 썸네일, 없으면 남색 플레이스홀더)·`★ 최신 대표` 배지·분류·제목·날짜(요일 포함)·쪽수·설명,
  금색 **`📖 책장 넘겨 보기`** + **`⬇️ PDF 받기`**.
- **고정 필터 바**: 분류 알약 `전체 · 주보 · 책자 · 보고서 · 수련회 · 기타`(권수 표시) + 서재 검색(제목·설명).
- **책꽂이 그리드**: 모바일 2열, 640px↑ 3열, 980px↑ 4열. 표지·분류 배지·대표 배지·제목·날짜·쪽수.
- **빈 상태**: “아직 서재가 비어 있어요” + 관리자 올리기 버튼.

### 2) 플립북 리더 (`#b=<책 id>&p=<페이지>` 딥링크)
- **페이지 넘김**: [StPageFlip](https://github.com/Nodlik/StPageFlip) 2.0.7 — 데스크톱/태블릿 가로(폭 ≥ 768px & 가로)는
  **양면 펼침 + 책등(spine) 주름**, 휴대폰 세로는 **한 장씩** 부드러운 넘김. 코너 드래그·스와이프·클릭으로 넘김.
- **상단 바**: `← 서재로`, 제목 + `2–3 / 6` 쪽 배지, `목차` · `검색` · `다운로드`(Drive 직링크) · `공유` · `전체화면`
  (+ 관리자 모드에서 `✏️ 편집`). 모바일에서는 두 줄(제목 줄 + 동작 칩 줄).
- **하단 컨트롤**: `‹ 이전` · 페이지 슬라이더 · `다음 ›`, 페이지 입력(번호 + Enter), 확대 `− / ＋`(100→200%) · `맞춤`.
- **키보드**: `←/→`(PageUp/PageDown), `Home/End`, `Esc`(패널 닫기 → 리더 닫기).
- **사이드 드로어 — 목차 / 페이지 미리보기**:
  - 목차: 직접 입력한 `tocJson` + PDF 내장 책갈피(`getOutline()`)를 **합쳐서** 표시(같은 페이지는 직접 입력이 우선). 현재 장은 금색으로 강조, 누르면 바로 이동.
  - 미리보기: 모든 페이지의 썸네일 그리드(눌러서 이동).
- **검색 패널**: 처음 검색할 때 PDF.js `getTextContent()` 로 전체 쪽을 색인(`검색 준비 중 3/6…`).
  **한글·English 대소문자 무시** 검색, 공백 차이를 무시하는 보조 색인(`기다림의자리` ↔ `기다림의 자리`) 지원.
  결과는 `p.쪽번호 · 장 제목 · 건수` + `<mark>` 강조 발췌, 누르면 해당 쪽으로 이동.
- **공유**: `navigator.share` → 안 되면 딥링크 클립보드 복사(#b=책&p=쪽).
- **PDF 로딩 (CORS 안전)**: Drive `uc?export=download` 는 브라우저 교차 출처 `fetch` 가 막히므로,
  `pdf_info` 로 크기를 받고 `pdf`(≤8MB, base64 JSON) 또는 `pdf_chunk`(1.5MB씩 base64)로 Apps Script 를 통해 받아
  `Uint8Array` 로 이어 붙인 뒤 PDF.js 에 넘깁니다. **PDF.js CMap**(`UniKS-UCS2-H` 등)과 표준 폰트를 jsDelivr 에서 받아
  한글 CID 폰트·책갈피·텍스트 추출을 처리합니다. 콘솔 CORS 오류 0건(Playwright 검증).

### 3) 관리자 드로어 (PIN `15015`, `localStorage` 기억)
- **⬆️ PDF 올리기**: PDF 선택 → 브라우저에서 PDF.js 로 **쪽수·책갈피(목차 초안)·1쪽 표지 JPEG** 자동 생성 →
  제목(파일명 기본값)·분류(기본 `주보`)·날짜·설명·`최신 대표` 토글·목차 행(제목+쪽) 편집 → 진행 바와 함께 업로드.
  4MB 이하는 `upload_pdf` 한 번에, 그보다 크면 `upload_start → upload_chunk × N → upload_finish`(1.5MB 조각). 30MB 상한 안내.
- **🗂 관리**: 전체 목록(숨김 포함) — `✏️ 편집`(제목·분류·날짜·설명·대표·목차), `☆/★ 대표 지정`, `삭제`(숨김+드라이브 휴지통),
  숨긴 책은 `↩︎ 복원`, `📂 드라이브 폴더 열기`, `🔄 드라이브 동기화`(폴더에 직접 넣은 PDF 를 스캔해 Books 에 추가).
- **⚙️ 설정**: 서재 제목·부제·상단 공지 띠, `🔒 관리자 잠금`.

## API (`Code.gs`, GET · POST 모두 지원, GET 에 `callback=함수명` 이면 JSONP)

| 요청 | 설명 |
| --- | --- |
| `GET ?api=list[&pin=…&includeHidden=1]` | `{ ok, settings(adminPin 없음), books, meta{count,categories,folderUrl,isAdmin} }` — 숨김 제외, **대표 → 날짜 내림차순 → 생성일** 순 |
| `GET ?api=pdf_info&id=…` | `{ ok, size, chunkSize, chunks, pageCount }` |
| `GET ?api=pdf_chunk&id=…&start=<byte>&size=<≤1.5MB>` | `{ ok, data(base64), start, length, total, done }` (`index=` 로 조각 번호도 가능) |
| `GET ?api=pdf&id=…` | 8MB 이하 한 번에 `{ ok, data(base64) }`, 넘으면 `code:'too_large'` |
| `POST { action:'upload_pdf', pin, category, title, date, description, featured, pageCount, tocJson, filename, dataBase64, coverBase64 }` | PDF(+표지 JPEG) 저장, 링크 있는 사람 보기, Books 행 추가. 30MB 초과 시 `code:'too_big'` |
| `POST { action:'upload_start', pin, filename, size }` | `{ token, chunkSize }` — 큰 PDF 조각 업로드 시작 |
| `POST { action:'upload_chunk', pin, token, index, dataBase64 }` | 조각 저장(같은 번호 재전송 시 덮어씀) |
| `POST { action:'upload_finish', pin, token, …upload_pdf 와 같은 메타 }` | 조각을 합쳐 PDF 생성·조각 휴지통·행 추가 |
| `POST { action:'update_book', pin, id, title?, category?, date?, description?, featured?, tocJson?, pageCount?, hidden? }` | 편집. `featured:true` 면 다른 책의 대표 해제 |
| `POST { action:'delete_book', pin, id, purge? }` | 기본: `hidden=true` + 드라이브 파일(표지 포함) 휴지통 / `purge:true`: 행 삭제(테스트 정리용) |
| `POST { action:'save_settings', pin, siteTitle?, subtitle?, bannerNote?, adminPin? }` | 설정 저장 |
| `POST { action:'verify_pin', pin }` | PIN 확인 |
| `GET/POST ?api=sync_drive&pin=<PIN>` | `KYSPC_주보책자` 폴더의 PDF 중 Books 에 없는 것을 추가(파일명에서 분류·날짜 추론) |

POST 는 `Content-Type: text/plain` JSON 본문으로 CORS 프리플라이트를 피합니다. 프론트는 `fetch` GET(20초 타임아웃) →
JSONP 폴백 → 1회 재시도.

## 시트 탭

| 탭 | 내용 |
| --- | --- |
| `Books` | `id`, `category`(`주보`·`책자`·`보고서`·`수련회`·`기타`), `title`, `date`(`YYYY-MM-DD`), `description`, `coverFileId`, `coverUrl`, `driveFileId`, `pdfUrl`, `downloadUrl`, `pageCount`, `tocJson`(`[{"title","page"}]`), `featured`, `createdAt`, `hidden` — 본문 서식은 텍스트(`@`)로 고정해 날짜·JSON 이 자동 변환되지 않게 함 |
| `Settings` | `key`, `value` — `siteTitle`(`KYSPC 주보·책자`), `subtitle`(`코이노스영생장로교회 디지털 서재`), `bannerNote`(빈값), `adminPin`(`15015`) |

## 파일

- `index.html` — 단일 파일 프론트엔드(빌드 없음, `app.js` 가 `<script id="app">` 안에 인라인됨).
- `app.js` — 프론트엔드 소스(수정 후 `python3 build.py` 로 index.html 에 인라인).
- `Code.gs` — Apps Script 백엔드 (`setup()` 최초 1회 실행으로 `Books`·`Settings` 탭과 `KYSPC_주보책자` 폴더 생성, 시트 컨테이너 바인딩).
- `manifest.webmanifest`, `assets/icons/*`, `make_icons.py`, `assets/kyspc-logo.png`(흰색 로고)
- `sample/make_sample_pdf.py`, `sample/sample-bulletin.pdf` — ReportLab + Noto Sans/Serif CJK KR 로 만든 6쪽 한글 샘플 주보(책갈피 6개, English Summary 쪽 포함). 테스트·데모 전용.
- `test_local.py` — Playwright(390×844 모바일 / 1280×800 데스크톱)로 라이브 `/exec` 연동을 검증(업로드→서재→플립북→목차→검색→공유→딥링크→관리→삭제 정리)하고 스크린샷을 `downloads/` 에 남깁니다.

```bash
python3 work/kyspc-booklet/build.py            # app.js → index.html 인라인
LD_LIBRARY_PATH=/workspace/work/chromium-libs python3 work/kyspc-booklet/test_local.py
```

## 운영 메모

- **Drive 썸네일**: `https://drive.google.com/thumbnail?id=<coverFileId>&sz=w600`. 썸네일은 `Referer` 가 있으면 429 가 나는 경우가 있어
  `<meta name="referrer" content="no-referrer">` 와 `<img referrerpolicy="no-referrer">` 를 넣었습니다. 폴더·파일 모두 “링크가 있는 사람 보기”.
- **큰 PDF**: 조각 파일은 폴더에 `_part_<token>_<idx>` 이름으로 잠시 생겼다가 `upload_finish` 에서 휴지통으로 갑니다. `sync_drive` 는 `_`·`.` 로 시작하는 파일을 건너뜁니다.
- **드라이브에 직접 넣은 PDF**: `관리 → 🔄 드라이브 동기화` — 파일명에 `주보`/`수련회`/`보고서`/`책자` 가 있으면 분류를 추정하고 `2026-12-27`·`20261227` 같은 날짜를 뽑아냅니다. 표지·쪽수는 비어 있어 플레이스홀더로 보입니다(관리자에서 편집하거나 앱으로 올리면 자동 생성).
- **재배포**: 배포 관리 → 수정 → 새 버전으로 올리면 `/exec` 주소가 그대로 유지됩니다.
- **처음부터 다시 배포할 때**: (1) 새 스프레드시트 → 확장 프로그램 → Apps Script → `Code.gs` 붙여넣기 → `setup()` 실행(권한 승인)
  → 시트 `Settings.adminPin` 값을 `15015` 로 → 배포(웹앱, 실행: 나, 액세스: Anyone) → `/exec` 주소를 `app.js` 의 `API` 상수에 넣고 `build.py`
  → GitHub `main` 푸시 → 저장소 Settings → Pages `main` / `(root)` 저장.
