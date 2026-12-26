#!/usr/bin/env python3
"""Build a realistic 6-page Korean sample weekly bulletin PDF for the
KYSPC 주보·책자 플립북 E2E test (ReportLab + Noto Sans/Serif CJK KR)."""
from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor

HERE = Path(__file__).resolve().parent
SANS = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"
SERIF = "/usr/share/fonts/pickle-hwp/NotoSerifCJKkr-Regular.ttf"
LOGO = str(HERE.parent / "assets" / "kyspc-logo.png")
OUT = str(Path(__file__).resolve().parent / "sample-bulletin.pdf")

pdfmetrics.registerFont(TTFont("NotoKr", SANS))
pdfmetrics.registerFont(TTFont("NotoSerifKr", SERIF))

W, H = A4
NAVY = HexColor("#0f1f3d")
NAVY2 = HexColor("#1b325c")
GOLD = HexColor("#c9a252")
GOLD_LIGHT = HexColor("#e3c57e")
CREAM = HexColor("#faf6ef")
INK = HexColor("#1a2333")
MUTED = HexColor("#5b6478")
WHITE = HexColor("#ffffff")


def wrap(c, text, font, size, max_w):
    lines = []
    for para in text.split("\n"):
        if not para:
            lines.append("")
            continue
        cur = ""
        for ch in para:
            t = cur + ch
            if c.stringWidth(t, font, size) > max_w and cur:
                lines.append(cur)
                cur = ch
            else:
                cur = t
        if cur:
            lines.append(cur)
    return lines


def text_block(c, text, x, y, font, size, leading, color, max_w, align="left"):
    c.setFont(font, size)
    c.setFillColor(color)
    for line in wrap(c, text, font, size, max_w):
        if line:
            if align == "center":
                c.drawCentredString(x + max_w / 2, y, line)
            else:
                c.drawString(x, y, line)
        y -= leading
    return y


def footer(c, page_no, label):
    c.setStrokeColor(GOLD)
    c.setLineWidth(0.8)
    c.line(48, 42, W - 48, 42)
    c.setFont("NotoKr", 8)
    c.setFillColor(MUTED)
    c.drawString(48, 28, "코이노스영생장로교회  ·  KYSPC  ·  www.kyspc.org")
    c.drawRightString(W - 48, 28, f"{label}  ·  {page_no} / 6")


def page_bg(c, fill=CREAM, band=False):
    c.setFillColor(fill)
    c.rect(0, 0, W, H, fill=1, stroke=0)
    if band:
        c.setFillColor(NAVY)
        c.rect(0, H - 70, W, 70, fill=1, stroke=0)
        c.setFillColor(GOLD)
        c.rect(0, H - 74, W, 4, fill=1, stroke=0)


c = canvas.Canvas(OUT, pagesize=A4)
c.setTitle("KYSPC 주보 2026-12-27")
c.setAuthor("코이노스영생장로교회")
c.setSubject("주일예배 주보 (샘플)")

# ── Page 1: 표지 ────────────────────────────────────────────────
c.bookmarkPage("p1")
c.addOutlineEntry("표지 — 2026.12.27 주일 주보", "p1", level=0, closed=False)
c.setFillColor(NAVY)
c.rect(0, 0, W, H, fill=1, stroke=0)
c.setFillColor(NAVY2)
c.rect(0, 0, W, H * 0.42, fill=1, stroke=0)
c.setFillColor(GOLD)
c.rect(64, H - 120, 86, 3, fill=1, stroke=0)
if __import__("os").path.exists(LOGO):
    c.drawImage(LOGO, 64, H - 105, width=210, height=210 * 163 / 644, mask="auto")
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 11)
c.drawString(64, H - 160, "K O I N O S   Y O U N G S A E N G   P R E S B Y T E R I A N   C H U R C H")
c.setFillColor(WHITE)
c.setFont("NotoSerifKr", 46)
c.drawString(64, H - 230, "주일예배 주보")
c.setFont("NotoKr", 15)
c.setFillColor(GOLD_LIGHT)
c.drawString(64, H - 262, "2026년 12월 27일  ·  주일  ·  대강절 네 번째 주일")
c.setStrokeColor(GOLD)
c.setLineWidth(1)
c.line(64, H - 284, W - 64, H - 284)
c.setFillColor(WHITE)
c.setFont("NotoSerifKr", 30)
c.drawString(64, H - 346, "“주님께서 오시는 길을 준비하라”")
c.setFont("NotoKr", 13)
c.setFillColor(GOLD_LIGHT)
c.drawString(64, H - 376, "이사야 40:3  ·  마가복음 1:3")
text_block(c,
           "새벽을 여는 기도로 하루를 시작하고, 함께 모여 말씀을 듣고,\n"
           "가난한 이웃과 기쁨을 나누는 공동체 — 코이노스영생장로교회입니다.",
           64, H - 440, "NotoKr", 12.5, 22, HexColor("#d9e2f2"), W - 128)
c.setFillColor(NAVY)
c.roundRect(64, 90, W - 128, 84, 12, fill=1, stroke=0)
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 10)
c.drawString(84, 146, "예배 시간  WORSHIP SERVICE")
c.setFillColor(WHITE)
c.setFont("NotoKr", 13)
c.drawString(84, 122, "1부   오전 9:00   ·   2부   오전 11:00   ·   청년부(YG)   오후 1:30")
c.setFont("NotoKr", 9)
c.setFillColor(GOLD_LIGHT)
c.drawString(84, 102, "담임목사  다니엘 강   ·   코이노스영생장로교회  KYSPC")
c.showPage()

# ── Page 2: 목회 칼럼 ───────────────────────────────────────────
c.bookmarkPage("p2")
c.addOutlineEntry("목회 칼럼 — 기다림의 자리", "p2", level=0, closed=False)
page_bg(c, CREAM, band=True)
c.setFillColor(WHITE)
c.setFont("NotoSerifKr", 20)
c.drawString(48, H - 46, "목회 칼럼")
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 9)
c.drawRightString(W - 48, H - 44, "PASTOR'S COLUMN")
text_block(c, "기다림의 자리에서", 48, H - 120, "NotoSerifKr", 24, 32, NAVY, W - 96)
text_block(c, "다니엘 강 목사", 48, H - 150, "NotoKr", 10.5, 16, MUTED, W - 96)
c.setStrokeColor(GOLD)
c.setLineWidth(1.2)
c.line(48, H - 168, 150, H - 168)

body = (
    "대강절의 네 번째 촛불을 켜는 오늘, 우리는 임마누엘의 오심을 기다립니다. "
    "기다림은 비어 있는 시간이 아니라, 주님을 향해 마음을 정돈하는 거룩한 자리입니다.\n"
    "\n"
    "이사야 선지자는 광야에서 외치는 소리를 전합니다. “외치는 자의 소리여, "
    "너희는 광야에서 여호와의 길을 예비하라.” 그 길은 우리의 자랑이 아니라 "
    "우리의 겸손 위에 놓입니다.\n"
    "\n"
    "한 해를 마무리하며 우리는 지난날의 수고를 돌아봅니다. 때로는 지치고, "
    "때로는 기도의 응답이 더디다고 느낍니다. 그러나 말씀은 오늘도 우리를 부릅니다. "
    "“수고하고 무거운 짐 진 자들아 다 내게로 오라 내가 너희를 쉬게 하리라.”\n"
    "\n"
    "이번 주에는 가족과 이웃에게 평화의 인사를 나누고, 마음의 문을 열어 "
    "주님을 모실 자리를 준비합시다. 기다림의 끝에는 언제나 은혜가 있습니다.\n"
    "\n"
    "Grace and peace to you on this fourth Sunday of Advent. "
    "Prepare the way of the Lord in your heart and in your home."
)
text_block(c, body, 48, H - 210, "NotoKr", 12.5, 24, INK, W - 96)
c.setFillColor(NAVY)
c.roundRect(48, 70, W - 96, 62, 10, fill=1, stroke=0)
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 10)
c.drawString(66, 112, "이번 주 말씀  KEY VERSE")
c.setFillColor(WHITE)
c.setFont("NotoSerifKr", 13)
c.drawString(66, 90, "“외치는 자의 소리여 … 여호와의 길을 예비하라” — 이사야 40:3")
footer(c, 2, "목회 칼럼")
c.showPage()

# ── Page 3: 예배 순서 ───────────────────────────────────────────
c.bookmarkPage("p3")
c.addOutlineEntry("예배 순서", "p3", level=0, closed=False)
page_bg(c, WHITE)
c.setFillColor(NAVY)
c.rect(0, H - 110, W, 110, fill=1, stroke=0)
c.setFillColor(GOLD)
c.rect(0, H - 114, W, 4, fill=1, stroke=0)
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 9.5)
c.drawString(48, H - 38, "ORDER OF WORSHIP  ·  2부 예배  오전 11:00")
c.setFillColor(WHITE)
c.setFont("NotoSerifKr", 28)
c.drawString(48, H - 82, "주일예배 순서")

rows = [
    ("묵도", "Prayer of Preparation", "다 같이", "조용히 주님의 임재를 기다립니다"),
    ("찬양", "Praise", "찬양팀", "주 품에  ·  임마누엘  ·  오 오라 임마누엘"),
    ("신앙고백", "Apostles' Creed", "다 같이", "사도신경"),
    ("사죄의 확신", "Assurance of Pardon", "인도자", "시편 103:8-12"),
    ("성경봉독", "Scripture Reading", "인도자", "이사야 40:1-11"),
    ("설교", "Sermon", "다니엘 강 목사", "기다림의 자리에서"),
    ("봉헌", "Offering", "다 같이", "감사와 정성으로 드립니다"),
    ("합심기도", "Prayer", "다 같이", "성도와 교회, 그리고 이웃을 위하여"),
    ("축도", "Benediction", "다니엘 강 목사", "민수기 6:24-26"),
]
y = H - 160
for i, (k, en, who, desc) in enumerate(rows):
    if i % 2 == 0:
        c.setFillColor(HexColor("#f3eee2"))
        c.roundRect(48, y - 8, W - 96, 46, 6, fill=1, stroke=0)
    c.setFillColor(GOLD)
    c.circle(66, y + 13, 3.4, fill=1, stroke=0)
    c.setFillColor(NAVY)
    c.setFont("NotoKr", 13.2)
    c.drawString(82, y + 16, k)
    c.setFont("NotoKr", 8.6)
    c.setFillColor(MUTED)
    c.drawString(82, y + 3, en)
    c.setFont("NotoKr", 11)
    c.setFillColor(INK)
    c.drawString(250, y + 16, who)
    c.setFont("NotoKr", 10.5)
    c.setFillColor(MUTED)
    c.drawString(250, y + 3, desc)
    y -= 54
footer(c, 3, "예배 순서")
c.showPage()

# ── Page 4: 교회 소식 ───────────────────────────────────────────
c.bookmarkPage("p4")
c.addOutlineEntry("교회 소식 · 광고", "p4", level=0, closed=False)
page_bg(c, CREAM, band=True)
c.setFillColor(WHITE)
c.setFont("NotoSerifKr", 20)
c.drawString(48, H - 46, "교회 소식 · 광고")
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 9)
c.drawRightString(W - 48, H - 44, "ANNOUNCEMENTS")

news = [
    ("송구영신예배", "12월 31일(목) 밤 11시 30분, 본당에서 송구영신예배를 드립니다. 한 해를 감사로 마무리하고 새해를 주님께 맡기는 시간이 되길 바랍니다."),
    ("신년감사주일", "2027년 1월 3일(주일)은 신년감사주일입니다. 각 가정의 감사 제목을 함께 나눠 주세요."),
    ("중고등부 겨울 수련회", "12월 27일(주일)~30일(수) Pine Creek Retreat Center에서 열립니다. 기도와 안전을 위해 함께 기도해 주세요."),
    ("새가족 환영", "오늘 처음 오신 분들을 진심으로 환영합니다. 예배 후 새가족실에서 환영 모임이 있습니다."),
    ("주일 주차", "주차장이 협소하오니 가급적 카풀을 이용해 주시고, 주차 스탬프 앱을 꼭 확인해 주세요."),
    ("성경 읽기", "2027년 1월 1일부터 1년 1독 성경 읽기가 시작됩니다. 날샘 묵상 앱에서 본문을 확인하실 수 있습니다."),
]
y = H - 140
for title, desc in news:
    c.setFillColor(GOLD)
    c.rect(48, y + 10, 4, 16, fill=1, stroke=0)
    c.setFillColor(NAVY)
    c.setFont("NotoKr", 14)
    c.drawString(64, y + 12, title)
    y = text_block(c, desc, 64, y - 12, "NotoKr", 11.5, 20, INK, W - 112) - 18
footer(c, 4, "교회 소식")
c.showPage()

# ── Page 5: 기도 제목 ───────────────────────────────────────────
c.bookmarkPage("p5")
c.addOutlineEntry("기도 제목", "p5", level=0, closed=False)
page_bg(c, WHITE)
c.setFillColor(NAVY)
c.rect(0, H - 110, W, 110, fill=1, stroke=0)
c.setFillColor(GOLD)
c.rect(0, H - 114, W, 4, fill=1, stroke=0)
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 9.5)
c.drawString(48, H - 38, "PRAYER REQUESTS  ·  이번 주 기도 제목")
c.setFillColor(WHITE)
c.setFont("NotoSerifKr", 28)
c.drawString(48, H - 82, "함께 기도해요")

prayers = [
    ("1. 주님의 오심을 기다리며", "대강절의 기다림 가운데 마음을 정돈하고, 매일의 삶에서 주님을 예배하는 은혜를 구합니다."),
    ("2. 중고등부 겨울 수련회", "12월 27일~30일 진행되는 수련회 가운데 주님의 말씀이 살아 역사하도록, 학생과 인도자 모두를 지켜 주소서."),
    ("3. 새해를 준비하는 가정", "2027년을 앞두고 각 가정이 감사와 화평으로 새해를 맞이하도록 기도합니다."),
    ("4. 병들고 어려운 이웃", "치료 중인 성도와 홀로 계신 어르신, 어려운 이웃을 위로하시고 필요한 것을 채워 주소서."),
    ("5. 다음 세대", "주일학교 어린이와 학부모가 말씀 안에서 자라가도록 기도합니다."),
]
y = H - 150
for i, (t, d) in enumerate(prayers):
    c.setFillColor(HexColor("#f3eee2"))
    c.roundRect(48, y - 56, W - 96, 78, 10, fill=1, stroke=0)
    c.setFillColor(NAVY)
    c.setFont("NotoKr", 13.5)
    c.drawString(66, y, t)
    text_block(c, d, 66, y - 20, "NotoKr", 11, 18, INK, W - 132)
    y -= 96
c.setFillColor(NAVY)
c.roundRect(48, 64, W - 96, 58, 10, fill=1, stroke=0)
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 10)
c.drawString(66, 100, "온라인 헌금  ONLINE GIVING")
c.setFillColor(WHITE)
c.setFont("NotoKr", 11.5)
c.drawString(66, 80, "Tithe.ly 또는 교회 홈페이지의 헌금 QR을 이용해 주세요.")
footer(c, 5, "기도 제목")
c.showPage()

# ── Page 6: English Summary ─────────────────────────────────────
c.bookmarkPage("p6")
c.addOutlineEntry("English Summary", "p6", level=0, closed=False)
page_bg(c, CREAM, band=True)
c.setFillColor(WHITE)
c.setFont("NotoSerifKr", 20)
c.drawString(48, H - 46, "English Summary")
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 9)
c.drawRightString(W - 48, H - 44, "KYSPC WEEKLY BULLETIN")
text_block(c, "Welcome to KYSPC", 48, H - 126, "NotoSerifKr", 24, 32, NAVY, W - 96)
en = (
    "We are glad you are here. KoinoS Youngsaeng Presbyterian Church (KYSPC) is a "
    "Korean-American community gathered around the Word of God, prayer, and fellowship.\n"
    "\n"
    "Today is the fourth Sunday of Advent. The theme of the sermon is "
    "\"Making Room for the Coming Lord\" from Isaiah 40:1-11 and Mark 1:3. "
    "We wait with hope, because the promise is sure: Emmanuel, God with us.\n"
    "\n"
    "Service times: 1st Service 9:00 AM, 2nd Service 11:00 AM, "
    "Young Generation (YG) 1:30 PM. Interpretation is available during the 2nd Service.\n"
    "\n"
    "Weekly prayer: for the youth winter retreat (Dec 27-30), for families preparing "
    "for the new year, for those who are ill, and for the next generation.\n"
    "\n"
    "Next Sunday, January 3, 2027, we celebrate the New Year Thanksgiving Service. "
    "Grace and peace be with you all."
)
text_block(c, en, 48, H - 170, "NotoKr", 12.5, 23, INK, W - 96)
c.setFillColor(NAVY)
c.roundRect(48, 70, W - 96, 62, 10, fill=1, stroke=0)
c.setFillColor(GOLD_LIGHT)
c.setFont("NotoKr", 10)
c.drawString(66, 112, "DOWNLOAD  ·  공유")
c.setFillColor(WHITE)
c.setFont("NotoKr", 11.5)
c.drawString(66, 90, "이 주보는 KYSPC 주보·책자 앱에서 언제든 다시 볼 수 있습니다.")
footer(c, 6, "English Summary")
c.showPage()

c.save()
print("saved", OUT)
