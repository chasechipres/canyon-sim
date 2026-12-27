"""The README's picture of the map from above: where people can go, the ground in detail, and the mountains around. It reads the limit, the
pins and the map from where the app does, so run it again when one of them changes.

    npm run map && python3 scripts/top_down.py        # docs/screenshots/top-down.webp; needs pillow 11.3 or newer
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
META = json.loads((DATA / "meta.json").read_text())
#: Picture width, drawn at DRAWN times that, and how much of the scenery shows beyond the detailed ground, m: to the sides, and above and below.
WIDE, DRAWN, BESIDE, ABOVE = 1400, 2, 7000, 1800
MILE = 1609.344
WHITE, DARK, ORANGE = (255, 255, 255), (20, 20, 25), (255, 160, 70)


def limit() -> tuple[list[list[float]], float]:
    src = (ROOT / "src/map/around.ts").read_text()
    return json.loads(re.search(r"LINE = (\[\[.*?\]\])", src)[1]), float(re.search(r"REACH = (\d+)", src)[1])


def pins() -> list[tuple[str, float, float]]:
    return [(n, float(e), float(s)) for n, e, s in re.findall(r'name: "([^"]+)", at: \[([\d.]+), ([\d.]+)\]', (ROOT / "src/app/pins.ts").read_text())]


def main() -> None:
    w, s, e, n = META["fine"]
    left, bottom, right, top = w - BESIDE, s - ABOVE, e + BESIDE, n + ABOVE
    k = WIDE * DRAWN / (right - left)
    size = (WIDE * DRAWN, round((top - bottom) * k))
    at = lambda x, y: ((x - left) * k, (top - y) * k)
    pic = Image.new("RGB", size)

    def lay(folder: Path, corner: tuple[float, float], level: int) -> None:
        """Lay a level of photo tiles that count from a corner."""
        side = META["ground"]["root_m"] / 2**level
        for f in folder.glob(f"{level}-*.avif"):
            c, r = map(int, f.stem.split("-")[1:])
            (x0, y0), (x1, y1) = (map(round, at(corner[0] + (c + a) * side, corner[1] - (r + a) * side)) for a in (0, 1))
            if x1 > 0 and y1 > 0 and x0 < size[0] and y0 < size[1]:
                pic.paste(Image.open(f).convert("RGB").resize((x1 - x0, y1 - y0), Image.Resampling.LANCZOS), (x0, y0))

    far = META["far"]["whole"]
    for level in (0, 1, 2):
        lay(DATA / "far/photo", (far[0], far[3]), level)
    lay(DATA / "photo", (META["whole"][0], META["whole"][3]), 2)

    line, reach = limit()

    def go(wider: float = 0) -> Image.Image:
        mask = Image.new("L", size)
        d, r = ImageDraw.Draw(mask), reach * k + wider
        d.line([at(*p) for p in line], fill=255, width=round(2 * r))
        for x, y in (at(*p) for p in line):
            d.ellipse([x - r, y - r, x + r, y + r], fill=255)
        return mask

    tone = lambda colour, light: ImageEnhance.Brightness(ImageEnhance.Color(pic).enhance(colour)).enhance(light)
    detail = Image.new("L", size)
    ImageDraw.Draw(detail).rectangle([*at(w, n), *at(e, s)], fill=255)
    out = Image.composite(tone(0.85, 0.95), tone(0.45, 0.7), detail)
    out.paste(WHITE, (0, 0), go(4 * DRAWN))
    out.paste(tone(1, 1.22), (0, 0), go())
    d = ImageDraw.Draw(out)
    d.rectangle([*at(w, n), *at(e, s)], outline=ORANGE, width=4 * DRAWN)

    roads = [r for f in (DATA / "squares").glob("*.json") for r in json.loads(f.read_text())["roads"]]
    for edge in (2 * DRAWN, 0):
        for r in roads:
            wide = 3 if r["kind"] == "motorway" else 2.5 if "Tollgate Canyon Road" in r["name"] else 0
            if wide:
                d.line([at(*p) for p in r["line"]], fill=DARK if edge else (235, 235, 240) if wide == 3 else (255, 205, 60), width=round(wide * DRAWN + edge), joint="curve")

    def say(x: float, y: float, words: str, px: float, ink=WHITE, box=DARK, anchor="mm") -> None:
        font, pad = ImageFont.load_default(px * DRAWN), px * DRAWN * 0.4
        a = d.textbbox((x, y), words, font=font, anchor=anchor)
        d.rounded_rectangle([a[0] - pad, a[1] - pad, a[2] + pad, a[3] + pad], pad, fill=box)
        d.text((x, y), words, font=font, fill=ink, anchor=anchor)

    for name, *spot in pins():
        x, y = at(*spot)
        r = 7 * DRAWN
        d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 125, 40), outline=WHITE, width=2 * DRAWN)
        say(x + 17 * DRAWN, y, name, 18, anchor="lm")
    say(*at(line[1][0], (line[1][1] + line[2][1]) / 2 + 300), "Explore and drive", 18, DARK, WHITE)
    say(*at(w + 250, n - 450), "In detail", 18, DARK, ORANGE, "lm")
    say(*at(left + 350, n - 450), "Scenery", 18, anchor="lm")
    say(*at(7450, 4700), "I-80", 16)
    x, y = at(left + 400, bottom + 500)
    d.line([x, y, x + 2 * MILE * k, y], fill=DARK, width=7 * DRAWN)
    d.line([x, y, x + 2 * MILE * k, y], fill=WHITE, width=4 * DRAWN)
    say(x + MILE * k, y - 20 * DRAWN, "2 miles", 16)
    x, y = at(right - 700, top - 700)
    r = 20 * DRAWN
    d.ellipse([x - r, y - r, x + r, y + r], fill=DARK)
    d.polygon([(x, y - 0.75 * r), (x + 0.35 * r, y - 0.05 * r), (x - 0.35 * r, y - 0.05 * r)], fill=WHITE)
    d.text((x, y + 0.4 * r), "N", font=ImageFont.load_default(15 * DRAWN), fill=WHITE, anchor="mm")

    to = ROOT / "docs/screenshots/top-down.webp"
    out.resize((WIDE, round(size[1] / DRAWN)), Image.Resampling.LANCZOS).save(to, quality=78, method=6)
    print(f"{to.name}: {WIDE} px wide, {to.stat().st_size / 1e3:.0f} KB")


if __name__ == "__main__":
    main()
