"""Build HotSeat scenario data from archived WSR-88D Level II scans and SPC storm reports.

    python tools/hotseat_build.py --cache <dir> [scenario-id ...]

Writes hotseat/s/<id>/meta.json and hotseat/s/<id>/r/<HHMMSS>.png (0.5 deg base reflectivity,
NWS colour steps, azimuthal-equidistant projection centred on the radar) and hotseat/scenarios.json.
Sources: Level II from the public unidata-nexrad-level2 bucket, reports from spc.noaa.gov/climo/reports,
county/state lines from Census cartographic boundary files (cb_2018, 5m), city names from places-us.json.
"""
import argparse
import csv
import datetime as dt
import io
import json
import math
import re
import sys
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "hotseat"
UA = {"User-Agent": "Mozilla/5.0 (hotseat-build)"}
N = 800          # image size, px
HALF_KM = 240.0  # half-width of the square map, km
SCORE_KM = 200.0  # reports farther out are dropped: the lowest beam overshoots storms there
GRACE_MIN = 10.0  # reports in the first minutes after the first scan cannot be warned for

SCENARIOS = [
    dict(id="alabama-2007", title="Tornadoes and Severe Thunderstorms sweep across Alabama",
         blurb="A line of supercells crosses central Alabama during the afternoon.",
         level="Easy", radar="KBMX", office="Birmingham, AL",
         start="2007-03-01T19:30", end="2007-03-01T23:00", play=15, tz=-6, tzname="CST"),
    dict(id="iowa-2005", title="A rare November tornado outbreak in central Iowa",
         blurb="Fast-moving supercells produce tornadoes across central Iowa late in the season.",
         level="Moderate", radar="KDMX", office="Des Moines, IA",
         start="2005-11-12T20:30", end="2005-11-13T00:15", play=20, tz=-6, tzname="CST"),
    dict(id="atlanta-2008", title="Large hail and tornadoes across the Atlanta metro",
         blurb="Rounds of supercells bring tornadoes, then widespread large hail, to north Georgia.",
         level="Moderate", radar="KFFC", office="Peachtree City, GA",
         start="2008-03-15T15:45", end="2008-03-15T20:45", play=20, tz=-4, tzname="EDT"),
    dict(id="chicago-2008", title="Severe storms strike Chicago",
         blurb="Evening storms with damaging winds and tornadoes move through the Chicago area.",
         level="Hard", radar="KLOT", office="Chicago, IL",
         start="2008-08-04T23:02", end="2008-08-05T02:45", play=20, tz=-5, tzname="CDT"),
    dict(id="fay-2008", title="Tornadoes from the remnants of Tropical Storm Fay",
         blurb="Small, quick tropical rainband cells spin up brief tornadoes across Georgia and the Carolinas.",
         level="Hard", radar="KFFC", office="Peachtree City, GA",
         start="2008-08-26T15:30", end="2008-08-26T21:00", play=20, tz=-4, tzname="EDT"),
]

# NWS reflectivity colours, 5 dBZ steps starting at 5 dBZ
# WSR-88D antenna positions (legacy Level II volumes before 2008 carry no site location)
SITES = {"KBMX": (33.1722, -86.7697), "KDMX": (41.7311, -93.7229), "KFFC": (33.3636, -84.5658),
         "KLOT": (41.6045, -88.0847)}

COLORS = ["#04e9e7", "#019ff4", "#0300f4", "#02fd02", "#01c501", "#008e00", "#fdf802", "#e5bc00",
          "#fd9500", "#fd0000", "#d40000", "#bc0000", "#f800fd", "#9854c6", "#fdfdfd"]


def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120).read()


def list_keys(prefix):
    keys, token = [], None
    while True:
        u = f"https://unidata-nexrad-level2.s3.amazonaws.com/?list-type=2&prefix={prefix}"
        if token:
            u += "&continuation-token=" + urllib.parse.quote(token)
        x = fetch(u).decode()
        keys += re.findall(r"<Key>([^<]+)</Key>", x)
        m = re.search(r"<NextContinuationToken>([^<]+)</NextContinuationToken>", x)
        if not m:
            return keys
        token = m.group(1)


def scan_files(sc, cache):
    t0, t1 = dt.datetime.fromisoformat(sc["start"]), dt.datetime.fromisoformat(sc["end"])
    days = sorted({t0.date(), t1.date()})
    out = []
    for d in days:
        for k in list_keys(f"{d:%Y/%m/%d}/{sc['radar']}/"):
            m = re.search(r"(\d{8})_(\d{6})", k)
            if not m or k.endswith("_MDM"):
                continue
            t = dt.datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S")
            if t0 - dt.timedelta(minutes=1) <= t <= t1:
                out.append((t, k))
    out.sort()
    files = []
    for t, k in out:
        p = cache / sc["radar"] / Path(k).name
        if not p.exists():
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(fetch("https://unidata-nexrad-level2.s3.amazonaws.com/" + k))
        files.append((t, p))
    return files


def reports(sc):
    t0, t1 = dt.datetime.fromisoformat(sc["start"]), dt.datetime.fromisoformat(sc["end"])
    # SPC report days run 12Z to 12Z and are named for the day they start
    days = sorted({(t - dt.timedelta(hours=12)).date() for t in (t0, t1)})
    rows = []
    for d in days:
        txt = fetch(f"https://www.spc.noaa.gov/climo/reports/{d:%y%m%d}_rpts.csv").decode("latin1")
        kind = None
        for r in csv.reader(io.StringIO(txt)):
            if not r:
                continue
            if r[0] == "Time":
                kind = {"F-Scale": "T", "Speed": "W", "Size": "H"}[r[1]]
                continue
            try:
                hhmm = int(r[0])
                lat, lon = float(r[5]), float(r[6])
            except ValueError:
                continue
            day = d if hhmm >= 1200 else d + dt.timedelta(days=1)
            t = dt.datetime(day.year, day.month, day.day, hhmm // 100, hhmm % 100)
            if t0 <= t <= t1:
                rows.append(dict(k=kind, t=t, mag=r[1], loc=r[2].title(), county=r[3].title(), st=r[4],
                                 lat=lat, lon=lon, txt=r[7] if len(r) > 7 else ""))
    return rows


def magtext(r):
    m = r["mag"].strip()
    if r["k"] == "H":
        return f'{int(m) / 100:.2f}" hail' if m.isdigit() else "Hail"
    if r["k"] == "W":
        return f"{m} kt wind" if m.isdigit() else "Wind damage"
    return "Tornado" if m.upper() == "UNK" else f"Tornado ({m})"


class Proj:
    def __init__(self, lat0, lon0):
        from pyproj import Transformer
        self.crs = f"+proj=aeqd +lat_0={lat0} +lon_0={lon0} +units=km +ellps=WGS84"
        self.tr = Transformer.from_crs("EPSG:4326", self.crs, always_xy=True)

    def px(self, lon, lat):
        x, y = self.tr.transform(lon, lat)
        return (np.asarray(x) + HALF_KM) / (2 * HALF_KM) * N, (HALF_KM - np.asarray(y)) / (2 * HALF_KM) * N


def lines_px(gdf, proj, tol):
    from shapely.geometry import box
    g = gdf.to_crs(proj.crs)
    g = g.boundary.clip(box(-HALF_KM - 5, -HALF_KM - 5, HALF_KM + 5, HALF_KM + 5))
    out = []
    for geom in g:
        if geom is None or geom.is_empty:
            continue
        parts = getattr(geom, "geoms", [geom])
        for ln in parts:
            ln = ln.simplify(tol)
            xs, ys = ln.xy
            px = [(x + HALF_KM) / (2 * HALF_KM) * N for x in xs]
            py = [(HALF_KM - y) / (2 * HALF_KM) * N for y in ys]
            flat = []
            for a, b in zip(px, py):
                flat += [round(a, 1), round(b, 1)]
            if len(flat) >= 4:
                out.append(flat)
    return out


def shapes(cache, name):
    import geopandas as gpd
    p = cache / f"{name}.zip"
    if not p.exists():
        p.write_bytes(fetch(f"https://www2.census.gov/geo/tiger/GENZ2018/shp/cb_2018_us_{name}_5m.zip"))
    return gpd.read_file(f"zip://{p.as_posix()}")


def render(path, pix_az, pix_r):
    import pyart
    radar = pyart.io.read_nexrad_archive(str(path), include_fields=["reflectivity"], delay_field_loading=False)
    s = radar.get_slice(0)
    az = radar.azimuth["data"][s]
    ref = radar.fields["reflectivity"]["data"][s]
    rng = radar.range["data"] / 1000.0
    order = np.argsort(az)
    az_s = az[order]
    # nearest ray, wrapping at north
    i = np.searchsorted(az_s, pix_az) % len(az_s)
    j = (i - 1) % len(az_s)
    di = np.abs((az_s[i] - pix_az + 180) % 360 - 180)
    dj = np.abs((az_s[j] - pix_az + 180) % 360 - 180)
    ray = order[np.where(di <= dj, i, j)]
    dr = rng[1] - rng[0]
    gate = np.rint((pix_r - rng[0]) / dr).astype(int)
    ok = (gate >= 0) & (gate < len(rng))
    vals = np.ma.masked_all(pix_az.shape)
    vals[ok] = ref[ray[ok], gate[ok]]
    idx = np.zeros(pix_az.shape, np.uint8)
    v = vals.filled(-99)
    b = np.floor((v - 5) / 5).astype(int)
    m = (v >= 10) & ok
    idx[m] = np.clip(b[m], 0, 14) + 1
    elev = float(radar.fixed_angle["data"][0])
    return idx, elev, float(radar.latitude["data"][0]), float(radar.longitude["data"][0])


def save_png(idx, path):
    im = Image.fromarray(idx, "P")
    pal = [0, 0, 0]
    for c in COLORS:
        pal += [int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16)]
    im.putpalette(pal + [0] * (768 - len(pal)))
    im.info["transparency"] = 0
    im.save(path, optimize=True, transparency=0)


def build(sc, cache, counties, states, places):
    print("==", sc["id"], flush=True)
    files = scan_files(sc, cache)
    print(" scans", len(files), flush=True)
    t0 = dt.datetime.fromisoformat(sc["start"])
    odir = OUT / "s" / sc["id"]
    (odir / "r").mkdir(parents=True, exist_ok=True)
    for old in (odir / "r").glob("*.png"):
        old.unlink()
    # radar position from the first readable volume
    pix_az = pix_r = None
    scans = []
    lat0 = lon0 = None
    for t, p in files:
        if pix_az is None:
            lat0, lon0 = SITES[sc["radar"]]
            c = (np.arange(N) + 0.5) / N * 2 * HALF_KM - HALF_KM
            X, Y = np.meshgrid(c, -c)
            pix_az = np.degrees(np.arctan2(X, Y)) % 360
            pix_r = np.hypot(X, Y)
        try:
            idx, elev, *_ = render(p, pix_az, pix_r)
        except Exception as e:  # a truncated volume: skip it
            print("  skip", p.name, e, flush=True)
            continue
        if elev > 1.0:
            print("  skip high first tilt", p.name, elev, flush=True)
            continue
        name = f"{t:%d%H%M%S}.png"
        save_png(idx, odir / "r" / name)
        scans.append(dict(f=name, t=round((t - t0).total_seconds() / 60, 2)))
    proj = Proj(lat0, lon0)

    reps = []
    for r in reports(sc):
        x, y = proj.px(r["lon"], r["lat"])
        x, y = float(x), float(y)
        if math.hypot(x - N / 2, y - N / 2) * 2 * HALF_KM / N > SCORE_KM:
            continue
        if (r["t"] - t0).total_seconds() / 60 < max(0.0, scans[0]["t"]) + GRACE_MIN:
            continue
        reps.append(dict(k=r["k"], t=round((r["t"] - t0).total_seconds() / 60, 2), utc=f"{r['t']:%H%M}",
                         mag=magtext(r), loc=r["loc"], county=r["county"], st=r["st"],
                         x=round(x, 1), y=round(y, 1), txt=r["txt"]))
    reps.sort(key=lambda r: r["t"])

    from shapely.geometry import box
    lo_pad = HALF_KM / (111 * math.cos(math.radians(lat0))) + 1
    la_pad = HALF_KM / 111 + 1
    bb = box(lon0 - lo_pad, lat0 - la_pad, lon0 + lo_pad, lat0 + la_pad)
    cty = lines_px(counties[counties.intersects(bb)], proj, 0.6)
    sts = lines_px(states[states.intersects(bb)], proj, 0.6)

    cities = []
    cand = sorted((p for p in places if abs(p["lat"] - lat0) < la_pad and abs(p["lon"] - lon0) < lo_pad),
                  key=lambda p: -p["pop"])
    for p in cand:
        x, y = proj.px(p["lon"], p["lat"])
        x, y = float(x), float(y)
        if not (20 <= x < N - 20 and 12 <= y < N - 12) or p["pop"] < 8000:
            continue
        if any((x - c[1]) ** 2 + (y - c[2]) ** 2 < 70 ** 2 for c in cities):
            continue
        cities.append([p["city"], round(x, 1), round(y, 1), p["pop"]])
        if len(cities) >= 34:
            break

    meta = {k: sc[k] for k in ("id", "title", "blurb", "level", "radar", "office", "start", "end", "play", "tz", "tzname")}
    meta.update(size=N, km=HALF_KM, score_km=SCORE_KM, lat=round(lat0, 4), lon=round(lon0, 4),
                minutes=round((dt.datetime.fromisoformat(sc["end"]) - t0).total_seconds() / 60, 2),
                scans=scans, reports=reps, counties=cty, states=sts, cities=cities)
    (odir / "meta.json").write_text(json.dumps(meta, separators=(",", ":")))
    print(f" wrote {len(scans)} scans, {len(reps)} reports", flush=True)
    return meta


def main():
    import urllib.parse  # noqa: F401  (used by list_keys)
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True, type=Path)
    ap.add_argument("--places", type=Path, default=Path(r"C:\Users\phoen\wxsim\static\places-us.json"))
    ap.add_argument("ids", nargs="*")
    a = ap.parse_args()
    a.cache.mkdir(parents=True, exist_ok=True)
    counties, states = shapes(a.cache, "county"), shapes(a.cache, "state")
    places = json.loads(a.places.read_text(encoding="utf-8"))
    for sc in SCENARIOS:
        if not a.ids or sc["id"] in a.ids:
            build(sc, a.cache, counties, states, places)
    index = []
    for sc in SCENARIOS:
        mp = OUT / "s" / sc["id"] / "meta.json"
        if mp.exists():
            m = json.loads(mp.read_text())
            index.append({k: m[k] for k in ("id", "title", "blurb", "level", "radar", "office", "start", "end", "play", "tz", "tzname")}
                         | {"reports": {k: sum(r["k"] == k for r in m["reports"]) for k in "TWH"}})
    (OUT / "scenarios.json").write_text(json.dumps(index, indent=1))


if __name__ == "__main__":
    import urllib.parse  # noqa: E402,F401
    sys.exit(main())
