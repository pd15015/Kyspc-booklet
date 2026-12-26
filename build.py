#!/usr/bin/env python3
"""Inline app.js into index.html (between <script id="app"> ... </script>)."""
from pathlib import Path
HERE = Path(__file__).resolve().parent
html = (HERE / "index.html").read_text(encoding="utf-8")
app = (HERE / "app.js").read_text(encoding="utf-8")
start_tag = '<script id="app">'
i = html.index(start_tag)
j = html.index('</script>', i)
new = html[:i] + start_tag + "\n" + app + "\n" + html[j:]
(HERE / "index.html").write_text(new, encoding="utf-8")
print("built index.html:", len(new), "bytes")
