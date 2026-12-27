"""Which animals people have recorded on this map, from GBIF, for data/wildlife.json (src/explore/kinds.ts reads it).

    pip install pyarrow pyproj && python3 scripts/wildlife.py

Mammals come from GBIF's monthly copy on Amazon's open data (about 25 GB is read, ten minutes), birds from GBIF's own search, which
only gives counts. What's kept is counts: by month, and for most mammals by square kilometre. No names, no photos, no exact places. Records
whose place was blurred on purpose, or is rough, are counted apart and never placed. Who to credit is in the file and the README."""
from __future__ import annotations

import http.client
import io
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from xml.etree import ElementTree

import pyarrow.compute as pc
import pyarrow.parquet as pq
from pyproj import Transformer

from region import Region

ROOT = Path(__file__).parent.parent
MONTH = "2026-12-01"
S3 = "https://gbif-open-data-us-east-1.s3.us-east-1.amazonaws.com/"
INAT = "50c9509d-22c7-4a22-a47d-8c48425ef4a7"
#: Seen by people since this year, placed to within ROUGH metres. Anything vaguer than BLUR could be off the map.
SINCE, ROUGH, BLUR = 2000, 1000, 5000
MAMMALS = {"deer": "Odocoileus hemionus", "elk": "Cervus canadensis", "moose": "Alces alces", "coyote": "Canis latrans", "fox": "Vulpes vulpes", "bear": "Ursus americanus", "lion": "Puma concolor"}
BIRDS = {"crane": "Grus canadensis", "hawk": "Buteo jamaicensis", "golden": "Aquila chrysaetos", "bald": "Haliaeetus leucocephalus", "vulture": "Cathartes aura", "raven": "Corvus corax"}
#: Which months each is seen in goes by more ground than the map, west, south, east and north in metres from the region's corner: the map has too few
#: records to tell the seasons by. It's the 27 by 18 km the map was until December 27, 2026.
WIDER = (-15000, -6000, 12000, 12000)
#: Never placed, not even by square kilometre: hunted, rare, or both.
QUIET = {"bear", "lion"}


def get(url: str, **headers) -> bytes:
    for again in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r:
                return r.read()
        except (OSError, http.client.HTTPException):
            time.sleep(2**again)
    raise SystemExit(f"can't reach {url}")


class Remote(io.RawIOBase):
    """A file on S3, read a piece at a time."""

    def __init__(self, key: str, size: int):
        self.url, self.size, self.at = S3 + key, size, 0

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.at

    def seek(self, to, whence=0):
        self.at = to + (0, self.at, self.size)[whence]
        return self.at

    def read(self, n=-1):
        n = self.size - self.at if n < 0 else n
        if not n:
            return b""
        got = get(self.url, Range=f"bytes={self.at}-{self.at + n - 1}")
        self.at += len(got)
        return got


def files() -> list[tuple[str, int]]:
    out, more, ns = [], "", "{http://s3.amazonaws.com/doc/2006-03-01/}"
    while True:
        q = {"list-type": "2", "prefix": f"occurrence/{MONTH}/occurrence.parquet/"} | ({"continuation-token": more} if more else {})
        x = ElementTree.fromstring(get(f"{S3}?{urllib.parse.urlencode(q)}"))
        out += [(c.findtext(f"{ns}Key"), int(c.findtext(f"{ns}Size"))) for c in x.iter(f"{ns}Contents")]
        more = x.findtext(f"{ns}NextContinuationToken")
        if not more:
            return out


def mammals(box: tuple[float, float, float, float]) -> list[dict]:
    west, south, east, north = box
    sides = {"decimallatitude": (south, north), "decimallongitude": (west, east)}

    def one(f):
        table, found = pq.ParquetFile(Remote(*f)), []
        for g in range(table.metadata.num_row_groups):
            group = table.metadata.row_group(g)
            stats = {c.path_in_schema: c.statistics for c in map(group.column, range(group.num_columns)) if c.path_in_schema in sides}
            if any(s is None or not s.has_min_max or s.max < sides[k][0] or s.min > sides[k][1] for k, s in stats.items()):
                continue
            kind = table.read_row_group(g, columns=["class"])["class"]
            if not pc.any(pc.equal(kind, "Mammalia")).as_py():
                continue
            keep = pc.equal(kind, "Mammalia")
            for k, (a, b) in sides.items():
                v = table.read_row_group(g, columns=[k])[k]
                keep = pc.and_(keep, pc.and_(pc.greater(v, a), pc.less(v, b)))
            keep = pc.fill_null(keep, False)
            if pc.any(keep).as_py():
                found += table.read_row_group(g, columns=["species", "datasetkey", "decimallatitude", "decimallongitude", "coordinateuncertaintyinmeters", "year", "month"]).filter(keep).to_pylist()
        return found

    with ThreadPoolExecutor(20) as pool:
        return [r for rows in pool.map(one, files()) for r in rows]


def birds(box, name: str | None) -> list[int]:
    west, south, east, north = box
    q = {"classKey": 212, "decimalLatitude": f"{south},{north}", "decimalLongitude": f"{west},{east}", "limit": 0, "facet": "month", "facetLimit": 12} | ({"scientificName": name} if name else {})
    counts = json.loads(get(f"https://api.gbif.org/v1/occurrence/search?{urllib.parse.urlencode(q)}"))["facets"][0]["counts"]
    by = {int(c["name"]): c["count"] for c in counts}
    return [by.get(m, 0) for m in range(1, 13)]


def summary(rows: list[dict], region: Region, here: dict[str, list[int]], flown: dict[str, list[int]]) -> dict:
    to, (x0, y0) = Transformer.from_crs(4326, region.epsg, always_xy=True), region.corner
    out: dict = {
        "about": "Counts of recorded sightings on the detailed map (fine_m in data/region.json), by scripts/wildlife.py. months: January to December, on 27 by 18 km around, and so are birds, all kinds together. cells: kilometres east and north of the region's corner, and how many. rough: recorded, but placed only roughly or blurred on purpose.",
        "credit": [f"iNaturalist Research-grade Observations, https://doi.org/10.15468/ab3s5x, from GBIF's copy of {MONTH}, each record CC0, CC BY or CC BY-NC by its observer", f"EOD – eBird Observation Dataset, Cornell Lab of Ornithology, https://doi.org/10.15468/aomfnb, CC BY 4.0, counted by GBIF.org on {date.today()}"],
        "kinds": {},
    }
    for kind, name in MAMMALS.items():
        mine = [r for r in rows if r["species"] == name and r["datasetkey"] == INAT and (r["year"] or 0) >= SINCE]
        rough, n, months, cells = 0, 0, Counter(), Counter()
        for r in mine:
            x, y = to.transform(r["decimallongitude"], r["decimallatitude"])
            x, y = x - x0, y - y0
            on = region.fine[0] <= x < region.fine[2] and region.fine[1] <= y < region.fine[3]
            if (r["coordinateuncertaintyinmeters"] or 0) > BLUR:
                rough += on
                continue
            if WIDER[0] <= x < WIDER[2] and WIDER[1] <= y < WIDER[3]:
                months[r["month"]] += 1
            if not on:
                continue
            n += 1
            if (r["coordinateuncertaintyinmeters"] or 0) <= ROUGH and kind not in QUIET:
                cells[int(x // 1000), int(y // 1000)] += 1
        out["kinds"][kind] = {"n": n, "rough": rough, "months": [months[m] for m in range(1, 13)], "cells": [[*c, n] for c, n in sorted(cells.items())]}
    for kind in BIRDS:
        out["kinds"][kind] = {"n": sum(here[kind]), "months": flown[kind]}
    out["birds"] = flown["all"]
    return out


if __name__ == "__main__":
    region = Region(ROOT / "data/region.json")
    back = Transformer.from_crs(region.epsg, 4326, always_xy=True)
    x0, y0 = region.corner

    def degrees(w, s, e, n):
        lon, lat = zip(*(back.transform(x0 + x, y0 + y) for x in (w, e) for y in (s, n)))
        return (round(min(lon), 3), round(min(lat), 3), round(max(lon), 3), round(max(lat), 3))

    box, wide = degrees(*region.fine), degrees(*WIDER)
    # The two halves can be run apart: a saved file of either is used instead of asking again.
    saved = dict(a.split("=", 1) for a in sys.argv[1:])
    rows = pq.read_table(saved["mammals"]).to_pylist() if "mammals" in saved else mammals(wide)
    here, flown = json.loads(Path(saved["birds"]).read_text()) if "birds" in saved else [{k: birds(b, v) for k, v in [*BIRDS.items(), ("all", None)]} for b in (box, wide)]
    got = summary(rows, region, here, flown)
    text = json.dumps(got, indent=1, ensure_ascii=False)
    text = re.sub(r'(?<="cells": \[)[^"}]+(?=\])', lambda m: " ".join(m[0].split()), text)  # numbers on one line
    text = re.sub(r"\[[-\d,\s]+\]", lambda m: " ".join(m[0].split()).replace("[ ", "[").replace(" ]", "]"), text)
    (ROOT / "data/wildlife.json").write_text(text + "\n")
    print({k: v["n"] for k, v in got["kinds"].items()})
