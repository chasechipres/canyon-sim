"""Throwaway: official outlines and fuel maps for the next test fires, and how soon crews reached fires nearby. No place descriptions or addresses are asked for."""
import gzip, json, math, pathlib, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
OUT = pathlib.Path("got"); OUT.mkdir(exist_ok=True); log = []
def get(u, t=90, tries=3):
    for k in range(tries):
        try: return urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "terrain-data-prep/0.2"}), timeout=t).read()
        except Exception as e: err = e; time.sleep(4 * (k + 1))
    raise RuntimeError(f"{err}: {u[:200]}")
def save(n, v): (OUT / (n + ".json.gz")).write_bytes(gzip.compress(json.dumps(v).encode(), mtime=0))
A = "https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services"
def arc(svc, **q):
    j = json.loads(get(f"{A}/{svc}/FeatureServer/0/query?" + urllib.parse.urlencode({"f": "json", **q})))
    if "error" in j: raise RuntimeError(json.dumps(j["error"])[:300])
    return j
def area(r): return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:])) / 2
def inside(p, rs):
    c = False
    for r in rs:
        for a, b in zip(r, r[1:]):
            if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]: c = not c
    return c
def dist(p, rs):
    d = 1e9
    for r in rs:
        for a, b in zip(r, r[1:]):
            dx, dy = b[0] - a[0], b[1] - a[1]; L = dx * dx + dy * dy or 1e-9
            u = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)); d = min(d, math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy))
    return d
def one(w):
    ir = w["irwin"]; best = None; where = " OR ".join(f"{{f}} = '{v}'" for v in (ir, "{" + ir + "}", ir.lower(), "{" + ir.lower() + "}"))
    inc = arc("WFIGS_Incident_Locations", where=where.replace("{f}", "IrwinID"), outSR=w["epsg"], outFields="FireDiscoveryDateTime,ContainmentDateTime,ControlDateTime,InitialResponseDateTime,InitialResponseAcres,DiscoveryAcres,IncidentSize,FireStrategyFullSuppPercent")["features"]
    if not inc: return w["name"], "no record"
    p = (inc[0]["geometry"]["x"], inc[0]["geometry"]["y"])
    for svc, f, ac, mm in (("WFIGS_Interagency_Perimeters", "attr_IrwinID", "poly_GISAcres", "poly_MapMethod"), ("InterAgencyFirePerimeterHistory_All_Years_View", "IRWINID", "GIS_ACRES", "MAP_METHOD")):
        try:
            for g in arc(svc, where=where.replace("{f}", f), outSR=w["epsg"], outFields=f"{ac},{mm}")["features"]:
                rs = (g.get("geometry") or {}).get("rings")
                if rs:
                    s = sum(area(r) for r in rs); a = abs(s) / 4046.86
                    if best is None or a > best[0]: best = (a, rs, g["attributes"].get(mm), svc)
        except Exception as e: log.append([w["name"], svc, str(e)[:200]])
    if not best: return w["name"], "no outline"
    a, rs, mm, svc = best; d = 0 if inside(p, rs) else dist(p, rs); parts = sum(area(r) < 0 for r in rs)
    if d > 300 or not .5 < a / w["acres"] < 2: return w["name"], f"outline {a:.0f} of {w['acres']:.0f} acres, start {d:.0f} m outside"
    xs, ys = [q[0] for r in rs for q in r], [q[1] for r in rs for q in r]; L = max(max(xs) - min(xs), max(ys) - min(ys))
    size = 8000 if L < 3000 else 10000 if L < 4400 else 12000 if L < 5800 else 14000 if L < 8000 else 0
    if not size: return w["name"], f"{L:.0f} m long"
    west, south = (round(((max(v) + min(v)) / 2 - size / 2) / 100) * 100 for v in (xs, ys))
    y = w["year"]; got = None; box = f"{west - 300},{south - 300},{west + size + 300},{south + size + 300}"; id = f"{w['name'].lower().replace(' ', '-')}-{y}"
    for ver in {2025: ["LF2024"], 2024: ["LF2023"], 2023: ["LF2022", "LF2016"]}.get(y, ["LF2016"]):
        tifs = {}
        for layer in ("FBFM40", "CC", "CH", "CBH", "CBD"):
            q = urllib.parse.urlencode({"bbox": box, "bboxSR": w["epsg"], "imageSR": w["epsg"], "size": f"{(size + 600) // 10},{(size + 600) // 10}", "format": "tiff", "pixelType": "S16", "noData": -9999, "interpolation": "RSP_NearestNeighbor", "f": "image"})
            try: tifs[layer] = get(f"https://lfps.usgs.gov/arcgis/rest/services/Landfire_{ver}/{ver}_{layer}_CONUS/ImageServer/exportImage?{q}", tries=2)
            except Exception as e: log.append([id, ver, layer, str(e)[:160]]); break
            if tifs[layer][:2] not in (b"II", b"MM"): log.append([id, ver, layer, tifs[layer][:120].decode(errors="replace")]); break
        else: got = ver; break
    if not got: return id, "no fuel map"
    o = OUT / "landfire" / id; o.mkdir(parents=True, exist_ok=True)
    for k, b in tifs.items(): (o / f"{k}.tif.gz").write_bytes(gzip.compress(b, 9, mtime=0))
    save(f"fire_{id}", dict(id=id, name=w["name"], epsg=w["epsg"], west=west, south=south, size_m=size, landfire=got, rings=[[[round(x), round(y)] for x, y in r] for r in rs], method=mm, outline_acres=round(a), start=[round(p[0]), round(p[1])], start_off_m=round(d), parts=parts, record=inc[0]["attributes"]))
    return id, got, size, round(a), round(d), parts
with ThreadPoolExecutor(4) as x:
    for r in x.map(lambda w: (lambda: one(w))(), json.load(open("want.json"))): log.append(r); print(r, flush=True)
# How long after the report the first crew was on scene, wherever it's on record.
rows = []
try:
    while True:
        f = arc("WFIGS_Incident_Locations", where="InitialResponseDateTime IS NOT NULL AND IncidentTypeCategory = 'WF'", geometry="-117,37,-108.5,44.5", geometryType="esriGeometryEnvelope", inSR=4326, returnGeometry="false", outFields="FireDiscoveryDateTime,InitialResponseDateTime,IncidentSize,DiscoveryAcres", orderByFields="OBJECTID", resultOffset=len(rows), resultRecordCount=2000)["features"]
        rows += [list(q["attributes"].values()) for q in f]
        if len(f) < 1000 or len(rows) > 40000: break
except Exception as e: log.append(["arrivals", str(e)[:200]])
save("arrivals", rows); log.append(["arrivals", len(rows)])
(OUT / "log.json").write_text(json.dumps(log, indent=0)); print(log[-3:])
