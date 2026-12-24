# What the 2020 lidar misses, and what can fill it

Checked on 22 and 24 December 2026, against the map on release `map-51147110695`. [SOURCES.md](SOURCES.md) lists every source.

| Gap | How big here | What fills it | Licence | What stays a guess |
| --- | --- | --- | --- | --- |
| Heights of homes built since 2020 | 1,528 of 10,249 buildings | The heights Overture Maps carries (Microsoft, read off aerial pictures), corrected with the homes the lidar did measure: `scripts/guesses.py` | ODbL | Roof shape, and the height to about 1 m |
| Homes with no outline in any building source | Roughly 100 in the July 2024 photo (estimate, from two random samples of 48) | US National Address Database points say where to look, NAIP shows the roof | Public domain, both | Everything but the outline |
| Homes built since July 2024 | Not counted | Address points and Sentinel-2 show that a block has filled in. At 10 m, no outline | Public domain; free with credit to Copernicus | All of it, so they aren't drawn |
| Trees and tall brush gone since 2020 | 70 ha of 21,675 ha, about a third of it in the 2021 Parleys Canyon burn. Only 12 ha since the photo | Sentinel-2, summer against summer | Free with credit to Copernicus | Growth since 2020 |
| Ground reshaped since 2020 | Building sites | Nothing free: no newer lidar touches the map in the USGS list of 21 December 2026 | | The 2020 ground stays |
| Roads | Few | OpenStreetMap, already used, is edited daily | ODbL | |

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

## Tracing homes nobody has mapped

Tried on the 2024 photo as the map keeps it. Dark roofs on bare building land come out well: 28 of 30 shapes in Silver
Creek Village were homes, though light roofs were missed and some neighbours came out as one shape. Among brush and trees only about
one shape in three was a home, so it can't run by itself over the whole map. The photo's original, with infrared, should
tell roofs from brush better; that's untested. Most addresses with no building near them are empty lots: 46 of 48 looked at.
