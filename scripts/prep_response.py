#!/usr/bin/env python3
"""Write replays/<id>/response.json: who fought each test fire and how big it was, report by report, from the agencies'
own incident status reports (SIT-209, free, from wildfire.gov/application/sit209, 1999 to 2025, a Microsoft Access file a year).

Hours count from the first start in source.json. Report times are local; places, names and remarks are left out. The
2019 file's resource table belongs to earlier years, so 2019 fires get sizes and no crews.

Usage: apt install mdbtools cabextract; pip install openpyxl
       python3 scripts/prep_response.py DIR [id ...]     DIR holds 2020.accdb and so on, and where the year's file keeps
                                                          its reports in a spreadsheet beside it, 2021.xlsx and so on
"""
import collections
import csv
import datetime as dt
import json
import re
import subprocess
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT, DIR = Path(__file__).resolve().parent.parent, Path(sys.argv[1])
csv.field_size_limit(10**9)
key = lambda v: (v or "").split(".")[0].strip()
number = lambda v: 0 if v in (None, "", "NULL") else float(v)


def when(s: str) -> dt.datetime | None:
    for f in ("%m/%d/%Y %I:%M:%S %p", "%m/%d/%y %H:%M:%S", "%m/%d/%Y %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return dt.datetime.strptime(s, f)
        except (TypeError, ValueError):
            pass
    return None


def rows(year: int, table: str):
    db = DIR / f"{year}.accdb"
    names = subprocess.run(["mdb-tables", "-1", str(db)], capture_output=True, text=True, check=True).stdout.split("\n")
    name = next((x for x in names if x.endswith(table)), None)
    if name is None:
        import openpyxl

        sheet = openpyxl.load_workbook(DIR / f"{year}.xlsx", read_only=True).worksheets[0].iter_rows(values_only=True)
        head = [str(x).upper() for x in next(sheet)]
        say = lambda v: "" if v is None else v.strftime("%Y-%m-%d %H:%M:%S") if isinstance(v, dt.datetime) else str(v)
        yield from (dict(zip(head, map(say, r))) for r in sheet)
        return
    out = subprocess.Popen(["mdb-export", str(db), name], stdout=subprocess.PIPE, text=True, errors="replace").stdout
    yield from ({k.upper(): v for k, v in r.items()} for r in csv.DictReader(out))


def kind(code: str) -> str | None:
    code = code.strip('"')
    if code.startswith("Engine"):
        return "engines"
    if re.match(r"Crew(, Type (1|2|2IA))?$", code):
        return "crews"
    if code.startswith(("Dozer", "Tractor Plow")):
        return "dozers"
    if code.startswith(("Helicopter", "Airtanker", "Single Engine Airtanker", "VLAT", "Heavy (Type 1)", "Medium (Type 2)", "Type 3 ")):
        return "aircraft"
    return None


fires = {p.parent.name: json.loads(p.read_text()) for p in sorted((ROOT / "replays").glob("*/source.json"))}
if sys.argv[2:]:
    fires = {k: v for k, v in fires.items() if k in sys.argv[2:]}
for year in sorted({int(k[-4:]) for k in fires}):
    if not (DIR / f"{year}.accdb").exists():
        continue
    mine = {k: v for k, v in fires.items() if k.endswith(str(year))}
    codes = {key(r.get("LUCODES_IDENTIFIER") or next(iter(r.values()))): r.get("CODE_NAME", "") for r in rows(year, "SIT209_LOOKUP_CODES")}
    ids = {}
    for r in rows(year, "HISTORY_INCIDENTS"):
        t = when(r["DISCOVERY_DATE"])  # this one is in US Central time
        for k, s in mine.items():
            if t and r["INCIDENT_NAME"].strip().lower() == s["name"].removesuffix(" Fire").strip().lower():
                began = dt.datetime.fromisoformat(s["ignitions"][0]["t"].replace("Z", "+00:00"))
                if abs((t.replace(tzinfo=ZoneInfo("America/Chicago")) - began).total_seconds()) < 3 * 3600:
                    ids[key(r["INCIDENT_IDENTIFIER"])] = (k, began)
    reports = {}
    for r in rows(year, "INCIDENT_209_REPORTS"):
        t = when(r["REPORT_TO_DATE"])
        if key(r["INC_IDENTIFIER"]) in ids and t:
            k, began = ids[key(r["INC_IDENTIFIER"])]
            zone = ZoneInfo(fires[k].get("clock", "America/Denver"))
            h = (t.replace(tzinfo=zone) - began).total_seconds() / 3600
            reports[key(r["INC209R_IDENTIFIER"])] = (k, {"h": round(h, 1), "acres": round(number(r["CURR_INCIDENT_AREA"])), "contained": round(number(r["PCT_CONTAINED_COMPLETED"]))})
    force, people = collections.defaultdict(collections.Counter), collections.Counter()
    for r in rows(year, "INCIDENT_209_RES_UTILIZATIONS"):
        i = key(r["INC209R_IDENTIFIER"])
        if i in reports:
            people[i] += int(number(r["RESOURCE_PERSONNEL"]))
            what = kind(codes.get(key(r["RESTYP_IDENTIFIER"]), ""))
            if what:
                force[i][what] += int(number(r["RESOURCE_QUANTITY"]))
    for k in mine:
        out = []
        for i, (fire, r) in sorted(reports.items(), key=lambda x: x[1][1]["h"]):
            if fire != k or r["h"] <= 0:
                continue
            if people[i]:
                r |= {x: force[i][x] for x in ("engines", "crews", "dozers", "aircraft")} | {"people": people[i]}
            out.append(json.dumps(r))
        if out:
            (ROOT / "replays" / k / "response.json").write_text('{"from": "The agencies\' incident status reports (SIT-209)", "reports": [\n  ' + ",\n  ".join(out) + "\n]}\n")
            print(k, out[0])
        else:
            print(k, "has no reports")
