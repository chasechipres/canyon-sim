#!/usr/bin/env python3
"""Real weather for the ready-made days: src/weather/days.ts, from NOAA's 3 km weather model (HRRR) at the canyon.

Each one is a real start with the six days before it, to work out how dry the fuel is, and the week after it, so a fire
burns through real days, nights and changes of wind. Free, no key. They were picked from every 4 PM from 20 May to 20
October, 2019 to 2026, as the closest to the weather each was meant to be; the red flag evening opens the hottest, driest and
windiest run of days in all of them.

Usage: python3 scripts/prep_days.py
"""
from __future__ import annotations

import datetime as dt
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from prep_replay import weather

ROOT = Path(__file__).resolve().parent.parent
BEFORE, AFTER = 6 * 24, 7 * 24 + 2
# Starts in Mountain Daylight Time: the same as in src/weather/presets.ts.
STARTS = {
    "evening": "2025-08-04T18:40", "summer": "2023-07-11T14:00", "redflag": "2025-08-06T15:00",
    "fall": "2020-10-12T14:00", "night": "2021-08-10T23:00", "spring": "2020-05-21T14:00",
}
# How each is kept: a whole number of these steps.
KEPT = {
    "temperature_2m": 1, "relative_humidity_2m": 1, "wind_speed_10m": 0.1, "wind_gusts_10m": 0.1, "wind_direction_10m": 5,
    "shortwave_radiation": 10, "precipitation": 0.1, "snow_depth": 0.01,
}


def one(start: str) -> dict:
    center = json.loads((ROOT / "data" / "region.json").read_text())["center"]
    at = dt.datetime.fromisoformat(start) + dt.timedelta(hours=6)
    w = weather(center["lat"], center["lon"], at, BEFORE, AFTER)
    out: dict = {"from": w["time"][0] + "Z"}
    for name, step in KEPT.items():
        last, kept = 0.0, []
        for v in w[name]:  # an hour the archive hasn't got keeps the one before
            last = last if v is None else v
            kept.append(round(last / step))
        out[name] = kept
    return out


with ThreadPoolExecutor(3) as p:
    days = dict(zip(STARTS, p.map(one, STARTS.values())))
rows = []
for name, d in days.items():
    cells = ", ".join(f'{k}: "{" ".join(map(str, v))}"' for k, v in d.items() if k != "from")
    rows.append(f'  {name}: {{ from: "{d["from"]}", {cells} }},')
steps = ", ".join(f"{k}: {v}" for k, v in KEPT.items())
(ROOT / "src" / "weather" / "days.ts").write_text(f"""// The real weather behind the ready-made days, hour by hour. Written by scripts/prep_days.py from NOAA's 3 km weather model
// (HRRR, public domain): don't change it by hand.
export const STEPS = {{ {steps} }};
export type Kept = {{ from: string }} & Record<keyof typeof STEPS, string>;
export const DAYS: Record<string, Kept> = {{
""" + "\n".join(rows) + "\n};\n")
