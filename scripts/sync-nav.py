#!/usr/bin/env python3
"""Sync and verify canonical site-wide navigation across all CellScope HTML pages.

Usage:
  python scripts/sync-nav.py          # Update all HTML files to match canonical nav
  python scripts/sync-nav.py --check  # Verify all HTML files match (exit 1 on drift)
"""

import glob
import os
import re
import sys

NAV_VERSION = "20261210"

NAV_ITEMS = [
    {"key": "kycast", "href": "kycast", "label": "KyCast", "badge": "Discontinued", "cls": "kc-disc"},
    {"key": "products", "href": "products", "label": "Products"},
    {"key": "forecasting-tools", "href": "forecasting-tools", "label": "Forecasting Tools"},
    {"key": "stormsim", "href": "https://wxsim.cellscope.live/", "label": "StormSim", "external": True},
    {"key": "flight", "href": "flight", "label": "Flight"},
    {"key": "case-studies", "href": "case-studies", "label": "Case Studies"},
    {"key": "newsletter", "href": "newsletter", "label": "Newsletter"},
    {"key": "team", "href": "team", "label": "Meet The Team"},
    {"key": "access", "href": "access", "label": "Access", "id": "nav-access"},
]

ACTIVE_KEY_BY_FILE = {
    "kycast.html": "kycast",
    "kycast-viewer.html": "kycast",
    "kycast-nowcast.html": "kycast",
    "products.html": "products",
    "cstor.html": "products",
    "cstor-viewer.html": "products",
    "cstor-benchmarks.html": "products",
    "forecasting-tools.html": "forecasting-tools",
    "hodograph.html": "forecasting-tools",
    "observations.html": "forecasting-tools",
    "flight.html": "flight",
    "case-studies.html": "case-studies",
    "newsletter.html": "newsletter",
    "team.html": "team",
    "access.html": "access",
    "account.html": "access",
    "admin-access.html": "access",
    "employee.html": "access",
    "apply-labs.html": "access",
    "apply-spotter.html": "access",
    "labs-docs.html": "access",
}

REDIRECT_FILES = {
    "kynet.html",
    "kynet-viewer.html",
    "kynet-nowcast.html",
    "stormsim.html",
}


def get_active_key(rel_path: str):
    norm = rel_path.replace("\\", "/")
    if norm.startswith("case-studies/"):
        return "case-studies"
    if norm.startswith("newsletter/"):
        return "newsletter"
    return ACTIVE_KEY_BY_FILE.get(norm)


def build_links_html(prefix: str, active_key):
    parts = []
    for item in NAV_ITEMS:
        href = item["href"] if item.get("external") else f"{prefix}{item['href']}"
        attrs = [f'href="{href}"']
        if item.get("id"):
            attrs.append(f'id="{item["id"]}"')
        classes = []
        if item.get("cls"):
            classes.append(item["cls"])
        if active_key and active_key == item["key"]:
            classes.append("on")
        if classes:
            attrs.append(f'class="{" ".join(classes)}"')
        if active_key and active_key == item["key"]:
            attrs.append('aria-current="page"')
        inner = item["label"]
        if item.get("badge"):
            inner += f' <em>{item["badge"]}</em>'
        parts.append(f'<a {" ".join(attrs)}>{inner}</a>')
    return "".join(parts)


def build_site_bar_html(prefix: str, active_key):
    brand = (
        f'<a class="site-brand" href="/" aria-label="CellScope Home">'
        f'<img src="{prefix}cellscope-horizontal-ondark.svg?v=2" alt="CellScope" height="20"></a>'
    )
    return f'<nav class="site-bar" aria-label="Site navigation">{brand}{build_links_html(prefix, active_key)}</nav>'


def sync_file(rel_path: str, check_only: bool) -> list[str]:
    norm = rel_path.replace("\\", "/")
    if norm in REDIRECT_FILES:
        return []

    with open(rel_path, "r", encoding="utf-8") as fh:
        original = fh.read()

    updated = original
    prefix = "../" if "/" in norm else ""
    active_key = get_active_key(norm)
    issues = []

    if re.search(r'<nav\s+class="site-bar"\b', updated, re.I):
        expected_bar = build_site_bar_html(prefix, active_key)
        updated_new, count = re.subn(
            r'<nav\s+class="site-bar"[^>]*>.*?</nav>',
            expected_bar,
            updated,
            count=1,
            flags=re.S | re.I,
        )
        if count != 1:
            issues.append("missing or malformed <nav class=\"site-bar\">")
        elif updated_new != updated:
            issues.append("site-bar nav markup out of sync")
            updated = updated_new
    elif re.search(r"<header\b", updated, re.I):
        expected_nav = f"<nav>{build_links_html(prefix, active_key)}</nav>"
        # Replace the first <nav>...</nav> inside <header>...</header>
        def repl_header(m):
            hdr = m.group(0)
            return re.sub(r"<nav\b[^>]*>.*?</nav>", expected_nav, hdr, count=1, flags=re.S | re.I)

        updated_new, count = re.subn(
            r"<header\b[^>]*>.*?</header>",
            repl_header,
            updated,
            count=1,
            flags=re.S | re.I,
        )
        if count != 1:
            issues.append("missing or malformed <header>")
        elif updated_new != updated:
            issues.append("header nav markup out of sync")
            updated = updated_new
    else:
        issues.append("no <header> or <nav class=\"site-bar\"> found")

    # Ensure site-nav.js is included
    script_tag = f'<script src="{prefix}site-nav.js?v={NAV_VERSION}" defer></script>'
    if re.search(r'<script\s+src="[^"]*site-nav\.js[^"]*"[^>]*></script>', updated, re.I):
        updated_new = re.sub(
            r'<script\s+src="[^"]*site-nav\.js[^"]*"[^>]*></script>',
            script_tag,
            updated,
            count=1,
            flags=re.I,
        )
        if updated_new != updated:
            issues.append("site-nav.js script tag version out of sync")
            updated = updated_new
    else:
        if "</body>" in updated:
            updated = updated.replace("</body>", f"{script_tag}\n</body>", 1)
            issues.append("missing site-nav.js script tag")
        else:
            issues.append("missing </body> tag for site-nav.js injection")

    # Bump kycast-viewer.css and hodograph.css cache-busting versions
    updated_new = re.sub(r'kycast-viewer\.css\?v=\d+', 'kycast-viewer.css?v=6', updated)
    if updated_new != updated:
        issues.append("kycast-viewer.css version out of sync")
        updated = updated_new

    updated_new = re.sub(r'hodograph\.css\?v=\d+', f'hodograph.css?v={NAV_VERSION}', updated)
    if updated_new != updated:
        issues.append("hodograph.css version out of sync")
        updated = updated_new

    if not check_only and updated != original:
        with open(rel_path, "w", encoding="utf-8", newline="") as fh:
            fh.write(updated)

    return issues


def main() -> int:
    check_only = "--check" in sys.argv
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    os.chdir(repo_root)

    files = sorted(glob.glob("**/*.html", recursive=True))
    drift = []
    for f in files:
        issues = sync_file(f, check_only=check_only)
        if issues:
            drift.append((f, issues))

    if check_only:
        if drift:
            print("Navigation drift detected:")
            for f, issues in drift:
                print(f"  - {f}: {', '.join(issues)}")
            print("\nRun `python scripts/sync-nav.py` to fix.")
            return 1
        print(f"OK: All {len(files) - len(REDIRECT_FILES)} pages have consistent navigation.")
        return 0

    print(f"Synced {len(drift)} file(s) out of {len(files) - len(REDIRECT_FILES)} pages.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
