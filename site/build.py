"""Build site/index.html: template + college/department list (from the collector seed) + a data snapshot from the sheet.

    python site/build.py            # fetch the live sheet (public GViz) and write site/index.html
    python site/build.py --offline  # reuse site/snapshot.json + site/snapshot.meta.json (no network)
"""
import base64
import hashlib
import csv
import json
import re
import os
import subprocess
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
SEED = HERE.parent / "collector" / "data" / "sources_seed.csv"
SHEET, GID = "1dRob98i31VTSJfGOzasqhAUHY26jyB5Tv2OrOj2ZrqE", "513454445"
NCOL = 21  # A..U
OTHER = "기타 학부·전공"
KST = timezone(timedelta(hours=9))
MIN_ROW_RATIO = 0.5  # abort if live sheet returns fewer than 50% of previous snapshot rows


def colleges():
    order, depts = [], {}
    with open(SEED, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            if r["kind"] not in ("college", "dept") or not (r["college"] or r["dept"]):
                continue  # central institutions (international office, centers...) are not student affiliations
            if r["kind"] == "college":
                order.append(r["college"])
                depts.setdefault(r["college"], [])
            else:
                depts.setdefault(r["college"] or OTHER, [])
                if r["dept"] not in depts[r["college"] or OTHER]:
                    depts[r["college"] or OTHER].append(r["dept"])
    # departments that have no crawlable site of their own (still needed so every student can pick theirs)
    extra = SEED.parent / "departments_extra.csv"
    if extra.exists():
        with open(extra, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                lst = depts.setdefault(r["college"], [])
                if r["dept"] not in lst:
                    lst.append(r["dept"])
    names = order + ([OTHER] if OTHER in depts and OTHER not in order else [])
    return [{"name": n, "depts": sorted(depts.get(n, []))} for n in names]


def fetch_rows():
    url = (f"https://docs.google.com/spreadsheets/d/{SHEET}/gviz/tq?gid={GID}&range=A5:U&headers=1"
           "&tqx=responseHandler:sheetCallback")
    req = urllib.request.Request(url, headers={"User-Agent": "PNU-student-portal-build/1.0"})
    txt = urllib.request.urlopen(req, timeout=60).read().decode("utf-8")
    data = json.loads(re.sub(r"(?s)^.*?sheetCallback\(|\);?\s*$", "", txt))
    if data.get("status") != "ok":
        raise SystemExit("sheet not readable: " + str(data.get("errors")))
    rows = []
    for r in data["table"]["rows"]:
        cells = r.get("c") or []
        row = []
        for i in range(NCOL):
            c = cells[i] if i < len(cells) else None
            row.append("" if not c else (c.get("f") if c.get("f") is not None else (c.get("v") if c.get("v") is not None else "")))
        if row[1]:
            rows.append([str(x) for x in row])
    return rows



def render_template(template, values):
    # Insert data once. Never interpret sheet text as HTML or another marker.
    markers = {f"/*{key}*/": (name, value) for key, (name, value) in values.items()}
    for marker in markers:
        if template.count(marker) != 1:
            raise ValueError(f"expected exactly one {marker} in template.html")

    def render(match):
        name, value = markers[match[0]]
        encoded = json.dumps(value, ensure_ascii=False).replace("<", r"\u003c")
        return f"const {name}={encoded};"

    return re.sub("|".join(map(re.escape, markers)), render, template)


def inject_plus(html):
    pdir = HERE / "plus"
    manifest = json.loads((pdir / "manifest.json").read_text(encoding="utf-8"))
    css = "\n".join((pdir / n).read_text(encoding="utf-8") for n in manifest["css"])
    scripts = []
    for name in manifest["js"]:
        js = (pdir / name).read_text(encoding="utf-8")
        if "</script" in js.lower():
            raise ValueError(f"unexpected closing script tag in {name}")
        scripts.append(js)
    if "</head>" not in html or "</body>" not in html:
        raise ValueError("incomplete template")
    html = html.replace("</head>", f"<style>{css}</style>\n</head>", 1)
    i = html.rindex("</body>")
    return html[:i] + "<script>" + "\n;\n".join(scripts) + "</script>" + html[i:]


def protect_scripts(html):
    # Inline scripts are bundled at build time. Authorize only their exact contents.
    scripts = re.findall(r"<script>(.*?)</script>", html, re.S)
    if not scripts:
        raise ValueError("missing application script")
    hashes = " ".join(
        "'sha256-" + base64.b64encode(hashlib.sha256(js.encode()).digest()).decode() + "'"
        for js in scripts
    )
    policy = f"script-src {hashes}; object-src 'none'; base-uri 'none'"
    return html.replace("<!--SCRIPT_POLICY-->", f'<meta http-equiv="Content-Security-Policy" content="{policy}">')


def optimize_assets(html):
    """Optionally shrink static assets before calculating CSP and integrity hashes."""
    binary = os.environ.get("HYOON_ESBUILD")
    if not binary:
        return html

    def shrink(match):
        tag, source = match.groups()
        if tag == "script" and "const snapshot=" in source:
            return match[0]
        ext = "js" if tag == "script" else "css"
        result = subprocess.run(
            [binary, "--loader=" + ext, "--minify-whitespace", "--charset=utf8",
             "--legal-comments=inline", "--target=es2020"],
            input=source.encode(), stdout=subprocess.PIPE, check=True,
        ).stdout.decode()
        if "</" + tag in result.lower():
            raise ValueError("Unexpected closing tag in compressed asset")
        return f"<{tag}>{result}</{tag}>"

    return re.sub(r"<(script|style)>(.*?)</\1>", shrink, html, flags=re.S)


def cache_assets(html):
    """Keep CSP hashes and add matching integrity metadata for cacheable modules."""
    assets = HERE / "assets"
    assets.mkdir(exist_ok=True)

    def store(body, ext):
        raw = body.encode()
        digest = hashlib.sha256(raw)
        name = f"hyoon-{digest.hexdigest()[:20]}.{ext}"
        (assets / name).write_bytes(raw)
        sri = "sha256-" + base64.b64encode(digest.digest()).decode()
        return f"assets/{name}", sri

    head, body = html.split("</head>", 1)
    css = "\n".join(re.findall(r"<style>(.*?)</style>", head, re.S))
    href, integrity = store(css, "css")
    head = re.sub(r"<style>.*?</style>", "", head, flags=re.S)
    head += f'<link rel="stylesheet" href="{href}" integrity="{integrity}">'
    preload = []

    def module(m):
        # Small inline blocks include the frequently changing notice snapshot.
        if "const snapshot=" in m[1] or len(m[1]) < 1024:
            return m[0]
        src, sri = store(m[1], "js")
        preload.append(f'<link rel="preload" as="script" href="{src}" integrity="{sri}">')
        return f'<script src="{src}" integrity="{sri}"></script>'

    body = re.sub(r"<script>(.*?)</script>", module, body, flags=re.S)
    return head + "".join(preload) + "</head>" + body


def main():
    snap_path = HERE / "snapshot.json"
    meta_path = HERE / "snapshot.meta.json"
    meta_note = ""
    if "--offline" in sys.argv:
        if not snap_path.exists():
            raise SystemExit("offline build requires site/snapshot.json")
        rows = json.loads(snap_path.read_text(encoding="utf-8"))
        if not rows:
            raise SystemExit("abort: offline snapshot.json is empty (0 rows)")
        snapshot_at = ""
        if meta_path.exists():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
                snapshot_at = str(meta.get("snapshot_at") or "").strip()
            except Exception:
                snapshot_at = ""
        if not snapshot_at:
            mtime = snap_path.stat().st_mtime
            snapshot_at = datetime.fromtimestamp(mtime, tz=KST).isoformat(timespec="seconds")
            meta_note = " (from snapshot.json mtime; snapshot.meta.json missing)"
    else:
        prev_count = 0
        if snap_path.exists():
            try:
                prev_rows = json.loads(snap_path.read_text(encoding="utf-8"))
                if isinstance(prev_rows, list):
                    prev_count = len(prev_rows)
            except Exception:
                prev_count = 0
        rows = fetch_rows()
        snapshot_at = datetime.now(KST).isoformat(timespec="seconds")
        if len(rows) == 0:
            raise SystemExit("abort: fetched 0 rows from sheet; keeping existing snapshot.json")
        if prev_count > 0 and len(rows) < prev_count * MIN_ROW_RATIO:
            raise SystemExit(
                f"abort: fetched {len(rows)} rows (< {MIN_ROW_RATIO:.0%} of previous {prev_count} rows); "
                "keeping existing snapshot.json"
            )
    tpl = (HERE / "template.html").read_text(encoding="utf-8")
    if tpl.count("<!--SCRIPT_POLICY-->") != 1:
        raise ValueError("missing or duplicate script policy marker")
    col_list = colleges()
    rules = json.loads((HERE / "origin_rules.json").read_text(encoding="utf-8-sig"))
    html = render_template(tpl, {
        "COLLEGES": ("COLLEGES", col_list),
        "SNAPSHOT": ("snapshot", rows),
        "SNAPSHOT_AT": ("SNAPSHOT_AT", snapshot_at),
        "ORIGIN_RULES": ("ORIGIN_RULES", rules),
    })
    html = cache_assets(protect_scripts(optimize_assets(inject_plus(html))))
    if "--offline" not in sys.argv:
        snap_path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
        meta_path.write_text(json.dumps({"snapshot_at": snapshot_at}), encoding="utf-8")
    (HERE / "index.html").write_text(html, encoding="utf-8")
    print(
        f"built site/index.html | rows {len(rows)} | snapshot_at {snapshot_at}{meta_note} "
        f"| colleges {len(col_list)} | origin_rules ok | bytes {len(html.encode('utf-8'))}"
    )


if __name__ == "__main__":
    main()
