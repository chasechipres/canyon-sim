# What the 2020 lidar misses, and what fills it

Checked on 22 and 24 December 2026, against the map on release `map-51147110695`, the last one without the homes below. That map was 27 by 18 km, and so are the
numbers here. The one since December 27, 2026 is the 12 by 12 km around Tollgate Canyon, with 44 of the traced homes. [SOURCES.md](SOURCES.md) lists every source.

| Gap | How big here | What fills it | Licence | What stays a guess |
| --- | --- | --- | --- | --- |
| Homes no building source has | 262 roofs in the July 2024 photo | `data/traced.json`: outlines traced from that photo (NAIP) and checked by eye | Public domain | Roof shape and height, except for the 53 that already stood in 2020, which the lidar can measure |
| Heights of homes built since 2020 | 1,528 of 10,249 buildings before the new ones | The heights Overture Maps carries (Microsoft, read off aerial pictures), corrected with the homes the lidar did measure: `scripts/guesses.py` | ODbL | Roof shape, and the height to about 1 m |
| Homes built since July 2024 | Not counted | Address points (National Address Database) and Sentinel-2 show that a block has filled in. At 10 m, no outline | Public domain; free with credit to Copernicus | All of it, so they aren't drawn |
| Trees and tall brush gone since 2020 | 70 ha of 21,675 ha, about a third of it in the 2021 Parleys Canyon burn. Only 12 ha since the photo | Sentinel-2, summer against summer | Free with credit to Copernicus | Growth since 2020 |
| Ground reshaped since 2020 | Building sites | Nothing free: no newer lidar touches the map in the USGS list of 21 December 2026 | | The 2020 ground stays |
| Roads | Few | OpenStreetMap, already used, is edited daily | ODbL | |

County parcels (Utah Geospatial Resource Center) don't help with newer homes: in Summit County the year built stops in 2021,
with 290 of 12,232 parcels dated 2019 or later, and floor area is nearly always empty.

## Homes traced from the photo

1. A small image model learned what roofs look like from the buildings already on the map, in the photo's four colours, infrared
   included. In parts of the map it never saw, 90% of what it marked as roof was roof, and it found 91% of the mapped roofs.
2. It searched the whole photo. Every likely roof with no mapped building, about 880 of them, was looked at, and courts, car parks,
   ponds, bunkers, rocks and foundations were thrown out. A few homes in a row that came out as one shape were cut apart by eye.
3. 266 outlines were kept; 4 of them are left out of the build because they cover a building already there. 11 are whole
   homes where a map had only a scrap, which they replace.

Most of the 266 were clear at 0.6 m, but a big shed can pass for a home, so some aren't homes. Outlines are good to a metre or two.
Some homes are still missing: in 110 random addresses with nothing drawn near them, one had a home that the search had
passed over (since added). The others were empty land, a couple of trailers and lots under construction.

`data/traced.json` holds shapes only: no addresses, owners or parcel numbers. An outline drops out by itself once
OpenStreetMap or Overture has the building.

## Heights, tried on homes the lidar measured

`python3 scripts/guesses.py --check`, over 8,127 buildings:

| | Typically off by | Within 2 m |
| --- | --- | --- |
| Mapped heights as they are, used until now | 3.6 m, nearly always too low | 20% |
| Corrected, in parts of the map left out of the learning | 1.2 m | 73% |
| Corrected, with measured homes nearby | 1.0 m | 81% |

The mapped height isn't the top of the roof, and it's near 0 for homes that were building sites when the picture was
taken, which drew them 2.6 m tall. The homes it learns from are older than the ones it's used on, so new
neighbourhoods may be further off: for measured buildings in Silver Creek Village it was 1.0 to 1.2 m.
