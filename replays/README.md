# Replaying real fires

Each folder is a real past fire. `npm run replay` starts the simulation where and when the real one started, gives it that
day's hourly weather, and compares what burns with what really burned.

## Scores

**25 Dec 2026: fires can cross roads**

Every road used to stop a fire dead. Now it can get over one (`src/sim/gaps.ts`), by a published chance, with nothing tuned.

- **What the real fires did:** where these 42 burned up to a road the width of a street, 46% of its length had burned on both
  sides. For a highway it's 49%, and for a freeway or a built-up block 28%. Roads slow fires down; they don't fence them in.
- **What it does to the scores:** next to nothing, because crews hold most of these fires and few have many roads. Over all 42, three runs each, the
  average miss in the final size goes from 5.30 to 5.35 times, and the shape at the real size stays at 0.43. On the app's own map the
  Parleys Canyon Fire ends at 847 acres with its crews (846 before; really 543), and 5,521 with nobody there (4,185 before).

**Third round, 24 Dec 2026: with firefighters, and 19 new fires**

Each fire ran twice: with nobody there, and with the engines, crews, bulldozers and aircraft its own reports counted, at the
hours they counted them. Nothing about who came was fitted. "In the end" is the simulated size over the real one when the
reports say the fire was held, or 36 hours in if that's sooner. Middle of three runs each.

Never used to tune, run once with the final numbers:

| Fire | Real | Shape, no crews | Shape, crews on record | A plain circle | In the end, no crews | In the end, crews on record |
| --- | --- | --- | --- | --- | --- | --- |
| Chinese Peak 2020 | 1,555 acres | **0.81** | **0.86** | 0.36 | 7x | 1.4x |
| Curl 2021 | 334 acres | **0.65** | **0.70** | 0.26 | 33x | 1.3x |
| Rattle 2025 | 449 acres | **0.89** | **0.54** | 0.52 | 1.4x | 0.37x |
| Heath Springs 2022 | 380 acres | **0.48** | **0.38** | 0.33 | 12x | 1.1x |
| Willow Springs 2024 | 397 acres | **0.38** | **0.37** | 0.34 | 6.6x | 6.6x |
| Howell 2021 | 313 acres | **0.46** | **0.36** | 0.30 | 26x | 0.95x |
| Sheep 2022 | 512 acres | **0.35** | **0.35** | 0.28 | 18x | 18x |
| Pine 2020 | 876 acres | 0.17 | 0.17 | 0.24 | 19x + | 10x |
| Dry Creek 2022 | 633 acres | **0.69** | 0.02 | 0.49 | 10x | 0.0095x |

- **Size, with nobody there:** 8 of the 9 end 6 to 33 times too big. The average miss is 11 times.
- **Size, with the crews on record:** 4 of the 9 end within twice the real size. The average miss is 4.5 times.
- **Shape:** 0.54 with nobody there and 0.42 with crews, where a circle gets 0.35. Crews make the shape worse mostly where
  the simulation catches a fire that really got away, like Dry Creek: 6 acres here, 633 in life.
- Every fire here burned over 300 acres, so each one had beaten its first crews. The simulation doesn't know that.

Used to tune:

| Fire | Real | Shape, no crews | Shape, crews on record | A plain circle | In the end, no crews | In the end, crews on record |
| --- | --- | --- | --- | --- | --- | --- |
| Buckley Draw 2025 | 456 acres | **0.83** | **0.83** | 0.47 | 21x | 3x |
| Sundown 2020 | 695 acres | **0.79** | **0.77** | 0.46 | 13x | 8x |
| Homer 2025 | 375 acres | **0.71** | **0.71** | 0.34 | 12x | 1.3x |
| Willard Peak 2025 | 439 acres | **0.69** | **0.70** | 0.45 | 14x | 2.3x |
| South Timpie Springs 2019 | 1,330 acres | **0.65** | no count | 0.25 | 5.2x |  |
| Flat 2022 | 904 acres | **0.63** | **0.63** | 0.35 | 12x + | 7.3x |
| Anderson Junction 2020 | 791 acres | **0.66** | **0.63** | 0.45 | 6.8x | 5.2x |
| Cornucopia 2025 | 3,530 acres | **0.62** | **0.60** | 0.50 | 7.5x | 1.6x |
| Little Mountain 2026 | 404 acres | **0.53** | no count | 0.37 |  |  |
| Buckhorn 2025 | 354 acres | **0.52** | **0.52** | 0.48 | 15x | 1.4x |
| Treasureton 2019 | 365 acres | **0.50** | no count | 0.23 | 8.3x |  |
| Poverty Point 2020 | 312 acres | **0.47** | **0.49** | 0.35 | 28x | 20x |
| Westbonn 2023 | 711 acres | **0.44** | **0.46** | 0.21 | 12x | 3.9x |
| Sagehen 2022 | 1,288 acres | **0.65** | **0.44** | 0.25 | 4.2x | 0.28x |
| Rocky Ridge 2020 | 355 acres | **0.45** | **0.43** | 0.21 | 24x | 5.9x |
| Leamington 2019 | 3,700 acres | **0.41** | no count | 0.19 | 2.7x |  |
| Little Pass 2021 | 2,194 acres | **0.46** | **0.40** | 0.37 | 3.8x | 2.4x |
| Parleys Canyon 2021 | 543 acres | **0.50** | **0.35** | 0.28 | 6.8x | 1.3x |
| Sublett 2022 | 344 acres | 0.19 | 0.18 | 0.24 | 17x | 14x |
| Cow Creek 2025 | 514 acres | 0.18 | 0.15 | 0.42 | 25x | 3.3x |
| Range 2020 | 3,140 acres | **0.63** | 0.11 | 0.34 | 3x | 0.072x |
| Fire Canyon 2020 | 1,303 acres | 0.14 | 0.10 | 0.15 | 12x | 2.2x |
| Antelope 2020 | 1,922 acres | **0.37** | 0.08 | 0.35 | 6.4x | 0.11x |
| Traverse 2020 | 400 acres | **0.73** | 0.07 | 0.69 | 12x | 0.045x |
| Lusk 2021 | 1,614 acres | 0.29 | 0.06 | 0.33 | 4.3x | 0.03x |

Over the 21 with crews on record, the average miss is 10 times with nobody there and 4.9 with crews. "+" means it left the
map. "No count": 2019's reports have no usable crew numbers, and 2026's aren't out yet.

The seven unseen fires from the second round, kept out of tuning this time too, both ways:

| Fire | Real | Shape, no crews | Shape, crews on record | A plain circle | In the end, no crews | In the end, crews on record |
| --- | --- | --- | --- | --- | --- | --- |
| Broad Canyon 2020 | 633 acres | **0.83** | **0.83** | 0.48 | 9x + | 8.9x |
| Gun Range 2019 | 319 acres | **0.78** | no count | 0.38 | 21x |  |
| South Rim 2019 | 355 acres | **0.65** | no count | 0.36 | 25x |  |
| Samaria 2020 | 376 acres | **0.51** | **0.51** | 0.23 | 27x | 7x |
| Goshen Canyon 2026 | 421 acres | **0.48** | no count | 0.22 |  + |  |
| Buckboard 2025 | 1,706 acres | **0.50** | **0.37** | 0.20 | 2.7x | 0.39x |
| Big Springs 2020 | 2,932 acres | **0.48** | 0.00 | 0.10 | 4x | under 0.01x |

- With nobody there, the shape beats a circle on all 7, as it did with the second round's speeds.
- With crews, Big Springs is caught before it burns an acre. In life it took 2,932. That's the same fault as Dry Creek.

**On the app's own map:** the 2021 Parleys fire, from its two real starts, with the plants from before it burned
(`npm run replay -- --on-map --winds model --fire parleys-canyon-2021`), ends at 843 acres with its crews and 4,058 with
nobody there. The real one was 543. Its shape scores 0.46, a circle 0.27: here it runs too far east along I-80 and not far
enough south, uphill. The app replays it in 3D beside the real edge: "Replay the 2021 Parleys Canyon Fire" on the Fire tab.

**Second round, 22 Dec 2026: 23 fires, with the agencies' own start points and outlines**

Before firefighters, with grass at 1.75 times Rothermel's rate.

Never used to tune, run once with the final numbers:

| Fire | Real | Overlap at the real size | A plain circle would get | Size when the real one was done |
| --- | --- | --- | --- | --- |
| Gun Range 2019 | 319 acres | **0.78** | 0.38 | 1.2x |
| Broad Canyon 2020 | 633 acres | **0.78** | 0.48 | not timed |
| South Rim 2019 | 355 acres | **0.66** | 0.36 | 2.5x |
| Samaria 2020 | 376 acres | **0.53** | 0.23 | 13x, left the map |
| Big Springs 2020 | 2,932 acres | **0.49** | 0.10 | 0.03x |
| Buckboard 2025 | 1,706 acres | **0.45** | 0.20 | not timed |
| Goshen Canyon 2026 | 421 acres | **0.42** | 0.22 | 7.5x, left the map |
| **All 7** | | **0.59**, wins 7 | 0.28 | |

Used to tune:

| Fire | Real | Overlap at the real size | A plain circle would get | Size when the real one was done |
| --- | --- | --- | --- | --- |
| Buckley Draw 2025 | 456 acres | **0.81** | 0.47 | 1.2x |
| Traverse 2020 | 400 acres | **0.74** | 0.69 | 1.2x |
| Willard Peak 2025 | 439 acres | **0.65** | 0.45 | 3.3x |
| Range 2020 | 3,140 acres | **0.64** | 0.34 | 3x, left the map |
| South Timpie Springs 2019 | 1,330 acres | **0.63** | 0.25 | 0.69x |
| Parleys Canyon 2021 | 543 acres | **0.54** | 0.28 | 0.85x |
| Treasureton 2019 | 365 acres | **0.53** | 0.23 | 0.29x |
| Buckhorn 2025 | 354 acres | **0.51** | 0.48 | 1.6x |
| Little Pass 2021 | 2,194 acres | **0.46** | 0.37 | 0.99x |
| Poverty Point 2020 | 312 acres | **0.45** | 0.35 | 1.1x |
| Rocky Ridge 2020 | 355 acres | **0.43** | 0.21 | not timed |
| Little Mountain 2026 | 404 acres | **0.39** | 0.37 | 0.36x |
| Leamington 2019 | 3,700 acres | **0.26** | 0.19 | 3.4x, left the map |
| Sublett 2022 | 344 acres | 0.22 | 0.24 | not timed |
| Fire Canyon 2020 | 1,303 acres | 0.14 | 0.15 | 2.8x |
| **All 15** | | **0.49**, wins 13 | 0.34 | |

In neither group: Jacob City 2022 (3,045 acres) was unseen in the first round and wasn't used to tune in this one. Its shape
scored **0.23**, where a plain circle gets 0.13. It burned 9.2 times too much and left the map.

- **Overlap** runs from 0 (none) to 1 (perfect): twice the area common to both, divided by the two areas added up. The
  simulation is stopped when it has burned as much as the real fire did, so this compares shape and not speed.
- **A plain circle** is the same number of cells nearest the start. A simulation that doesn't beat it adds nothing.
- **Size** is the simulated area over the real one at the time the satellite saw 95% of the heat given off. Four fires it saw
  too late or too seldom aren't timed.
- Each score is the middle of three to five runs with different gusts and embers.

**What the second round said**

- **The shape now beats a plain circle on every unseen fire.** Most of that came from starting in the right place. The first
  round guessed the starts from news and the shape of the burn, and four of the six were 0.6 to 1.8 km out.
- **Size wasn't reliable.** The five timed unseen fires came out from 0.03 to 13 times the real size.
- **The new speeds helped the tuning fires, not the unseen ones.** With the first round's numbers (spread speed 0.8 for
  everything) the unseen fires scored 0.58 for shape, about the same, and their sizes were if anything closer. Don't read the
  speeds as settled.
- **Some of the size is timing.** A report can come long after a fire starts, clouds hide it from the satellite, and crews
  stop it early. The simulation had no firefighters.

**First round, 22 Dec 2026: six fires, with guessed starts**

Kept as they were scored, before and after the first tuning. Four of these starts were wrong, so they say little about the
model.

| Fire | Real | Untouched: simulated, overlap | After tuning: simulated, overlap | A plain circle |
| --- | --- | --- | --- | --- |
| Parleys Canyon 2021, tune | 543 acres | 1,946, 0.43 | 1,043, 0.47 | 0.26 |
| Traverse 2020, tune | 400 | 2,606, 0.26 | 818, 0.20 | 0.14 |
| Range 2020, tune | 3,140 | 13,742, 0.36 | 10,693, 0.44 | 0.39 |
| Fire Canyon 2020, unseen | 1,303 | 5,150, 0.12 | 1,232, 0.11 | 0.15 |
| Willard Peak 2025, unseen | 439 | 3,572, 0.19 | 808, 0.28 | 0.41 |
| Jacob City 2022, unseen | 3,045 | 42,949, 0.13 | 31,760, 0.15 | 0.15 |

## What was changed, and why

1. **Starts and outlines come from the agencies' own records** (WFIGS). The start is moved to the nearest ground that really
   burned, 0 to 191 m away.
2. **Live plants follow the time of year**, from 9,741 samples cut in Utah and southern Idaho (Globe-LFMC 2.0). The Growing
   Season Index had brush dormant in a hot August, when oak is in full leaf.
3. **Brush burns 0.4 times Rothermel's rate and grass at its own rate; crews build line at 0.4 of the published rates.** Set
   together on the 25 tuning fires with their crews on record: 12 mixes, one run each. The rule was fixed first: the smallest
   average miss in size (when the satellite saw it done, and at the first report), and between near ties the better shape.
   The best few were within a tenth of each other, so grass stayed at the published rate. Grass had been sped up to 1.75 in the second round, which was
   partly making up for having no crews. Embers stay at 0.3.
4. **Firefighters** come when and as strong as the fire's own reports say. The first arrive when the record says, or 15 minutes
   after the report, the middle of 162 fires. They build up to the first count, over 5 hours at most.
5. **A fire already some acres when it was found** is lit up to an hour early, so it's that big when the clock starts.
6. **A wind for every 3 km** from the weather model. Winds corrected by weather stations were tried twice, NOAA's own
   (`--winds measured`) and a blend with nearby highway, airport and fire stations. Neither made the tuning fires clearly
   better (0.50 and 0.53 for shape against 0.52), so the simpler one stays.

## Rules

- **Tune on some, test on others.** `use` in each `source.json` says which. The new fires were picked by rule before any was
  scored: 300 to 4,000 acres, contained within 3 days, the reported start within 160 m of the outline's edge, an average
  slope of at least 20%. In order of date, every other one is for tuning. Two (Lakeshore 2022, Big Springs 2025) were left
  out because the satellite never saw them.
- **The third round's 19** were picked by the same rule, from 2020 to 2025 so their crews are on record. Two more (Succor 2025,
  Michaud Creek 2022) were left out because the satellite never saw them. Which are for tuning was fixed before any was scored.
- **Every fire here has now been seen**, so the next change needs new ones.
- **Bad scores stay in the table.**

## Where the data comes from

All free and public, no keys. A folder is built from its `source.json` by `scripts/fetch_landfire.py`, then
`scripts/prep_replay.py`, then
`scripts/prep_measured_winds.py` (second-round fires only) and `scripts/prep_response.py`.

| What | Source | How sure |
| --- | --- | --- |
| What burned | The agencies' outlines (WFIGS), mostly flown or walked with a GPS. First six fires: Copernicus Sentinel-2 pictures before and after, 10 m | Good, though an outline can hold ground that didn't burn |
| When it burned | NOAA GOES weather satellite, a look every 5 minutes. Heat given off stands in for area burned | Fair |
| Who fought it | The agencies' incident status reports (SIT-209), a few a day, in `response.json`: size, percent contained, engines, crews, bulldozers, aircraft. No places, names or remarks are kept | Fair. Early counts can lag what's really there, and don't say where anyone worked |
| Where and when it started | The agencies' records (WFIGS); Parleys and Fire Canyon from news and the shape of the burn (`starts_from` in `source.json`) | Within a street or so. The time is when it was reported |
| Live plants | Globe-LFMC 2.0, hand-cut samples (CC0) | Good for the time of year, not for one dry or wet year |
| Weather | NOAA HRRR, 3 km and hourly, for 22 days before and through the fire | A model fed by weather stations, not a reading on the spot |
| Ground | USGS elevation, 10 m; at Parleys, Utah's 2020 lidar | Good |
| Fuel | LANDFIRE from before the fire, 30 m: the version for each fire is in its `source.json` | Fair. LF2016 can't show what grew or burned after 2016 |
| Winds, corrected | NOAA URMA, 2.5 km and hourly, blended with weather stations | Closest to readings, but only as good as the nearest station |

`fire.json` gives the square in metres (UTM zone 12N, EPSG:32612), the starts and the layers in `ground.bin.gz`, one after
another, row 0 in the north. `winds.json` is the 3 km model's wind and `winds-measured.json` the corrected one. `without` in
a `source.json` leaves out a patch the satellite comparison got wrong, such as a cloud's shadow at Range.
