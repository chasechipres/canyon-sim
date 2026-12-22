"""Download LANDFIRE layers for each replay square, as they are. Standard library only. Writes landfire/<id>/<layer>.tif
and landfire/log.json. Run by a GitHub job on a throwaway branch, never merged."""
import json, os, re, sys, time, urllib.parse, urllib.request, pathlib
HOSTS = ["https://lfps.usgs.gov/arcgis/rest/services", "https://edcintl.cr.usgs.gov/arcgis/rest/services"]
WANT = {"FBFM40": ["FBFM40", "F40"], "CC": ["CC"], "CH": ["CH"], "CBH": ["CBH"], "CBD": ["CBD"], "EVT": ["EVT"], "FBFM13": ["FBFM13", "F13"]}
VERSION = {"LF2016": ["LF2016", "LF200", "LF2.0.0", "Remap"], "LF2020": ["LF2020", "LF2016"], "LF2024": ["LF2024", "LF240", "LF2023", "LF230"]}
log = {"folders": {}, "got": []}
def get(u, t=90):
    for k in range(4):
        try: return urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "terrain-data-prep/0.2"}), timeout=t).read()
        except Exception as e: err = e; time.sleep(4 * (k + 1))
    raise err
services = []
for h in HOSTS:
    try:
        top = json.loads(get(h + "?f=json"))
        for f in top.get("folders", []):
            if not re.search("landfire", f, re.I): continue
            names = [s["name"] for s in json.loads(get(f"{h}/{f}?f=json")).get("services", []) if s["type"] == "ImageServer"]
            log["folders"][f"{h.split('/')[2]}/{f}"] = names; services += [(h, n) for n in names]
        services += [(h, s["name"]) for s in top.get("services", []) if s["type"] == "ImageServer"]
    except Exception as e: log["folders"][h] = f"failed: {e}"
for p in sorted(pathlib.Path("replays").glob("*/source.json")):
    s = json.loads(p.read_text())
    if s["landfire"] != "LF2020": continue
    out = pathlib.Path("landfire") / p.parent.name; out.mkdir(parents=True, exist_ok=True)
    pad = 300; box = [s["west"] - pad, s["south"] - pad, s["west"] + s["size_m"] + pad, s["south"] + s["size_m"] + pad]; px = (s["size_m"] + 2 * pad) // 10
    for layer, keys in WANT.items():
        # Oldest naming first: the map must be from before the fire.
        c = [(h, n) for v in VERSION[s["landfire"]] for h, n in services if v.lower() in n.lower() and "conus" in n.lower() and re.search(r"(^|_|/)(%s)(_|$|CONUS)" % "|".join(keys), n, re.I)]
        for h, n in c:
            q = urllib.parse.urlencode({"bbox": ",".join(map(str, box)), "bboxSR": s["epsg"], "imageSR": s["epsg"], "size": f"{px},{px}", "format": "tiff", "pixelType": "S16", "noData": -9999, "interpolation": "RSP_NearestNeighbor", "f": "image"})
            try:
                b = get(f"{h}/{n}/ImageServer/exportImage?{q}")
                if b[:2] not in (b"II", b"MM"): raise RuntimeError(b[:200].decode(errors="replace"))
                (out / f"{layer}.tif").write_bytes(b); log["got"].append([p.parent.name, layer, n, len(b)]); break
            except Exception as e: log["got"].append([p.parent.name, layer, n, f"failed: {str(e)[:150]}"])
        else: log["got"].append([p.parent.name, layer, "nothing found", [n for _, n in c]])
# This year's grass, for the app's own map.
for h, n in services:
    if "Seasonal" in n and "CONUS" in n.upper() or "Seasonal" in n and h == HOSTS[0]:
        q = urllib.parse.urlencode({"bbox": "455391,4511998,467991,4524598", "bboxSR": 26912, "imageSR": 26912, "size": "1260,1260", "format": "tiff", "pixelType": "S16", "noData": -9999, "interpolation": "RSP_NearestNeighbor", "f": "image"})
        try:
            b = get(f"{h}/{n}/ImageServer/exportImage?{q}"); o = pathlib.Path("landfire/tollgate"); o.mkdir(exist_ok=True)
            (o / (n.split("/")[-1] + ".tif")).write_bytes(b); (o / (n.split("/")[-1] + ".json")).write_bytes(get(f"{h}/{n}/ImageServer?f=json")); log["got"].append(["tollgate", n, len(b)])
        except Exception as e: log["got"].append(["tollgate", n, f"failed: {str(e)[:150]}"])
pathlib.Path("landfire/log2.json").write_text(json.dumps(log, indent=1)); print(json.dumps(log["got"], indent=1))
