# Replaying real fires

Each folder is a real past fire. `npm run replay` starts the simulation where and when the real one started, gives it that
day's hourly weather, and compares what burns with what really burned.

## Scores

**Second round, 22 Dec 2026: 23 fires, with the agencies' own start points and outlines**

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

**What that says**

- **The shape now beats a plain circle on every unseen fire.** Most of that came from starting in the right place. The first
  round guessed the starts from news and the shape of the burn, and four of the six were 0.6 to 1.8 km out.
- **Size isn't reliable yet.** The five timed unseen fires came out from 0.03 to 13 times the real size.
- **The new speeds helped the tuning fires, not the unseen ones.** With the first round's numbers (spread speed 0.8 for
  everything) the unseen fires scored 0.58 for shape, about the same, and their sizes were if anything closer. Don't read the
  speeds as settled.
- **Some of the size is timing.** A report can come long after a fire starts, clouds hide it from the satellite, and crews
  stop it early. The simulation has no firefighters.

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
3. **Grass burns 1.75 times Rothermel's rate and brush 0.4 times**, set on the tuning fires. The rule was fixed first: the
   smallest average miss in size, and between near ties the better shape. Embers stay at 0.3.
4. **A wind for every 3 km** from the weather model. Winds corrected by weather stations were tried twice, NOAA's own
   (`--winds measured`) and a blend with nearby highway, airport and fire stations. Neither made the tuning fires clearly
   better (0.50 and 0.53 for shape against 0.52), so the simpler one stays.

## Rules

- **Tune on some, test on others.** `use` in each `source.json` says which. The new fires were picked by rule before any was
  scored: 300 to 4,000 acres, contained within 3 days, the reported start within 160 m of the outline's edge, an average
  slope of at least 20%. In order of date, every other one is for tuning. Two (Lakeshore 2022, Big Springs 2025) were left
  out because the satellite never saw them.
- **Every fire here has now been seen**, so the next change needs new ones. The six from the first round count as tuning
  fires now.
- **Real fires were fought, and the simulation has no firefighters.** So size is taken at the end of the first big run.
- **Bad scores stay in the table.**

## Where the data comes from

All free and public, no keys. A folder is built from its `source.json` by `scripts/fetch_landfire.py`, then
`scripts/prep_replay.py`, then `scripts/prep_measured_winds.py`.

| What | Source | How sure |
| --- | --- | --- |
| What burned | The agencies' outlines (WFIGS), mostly flown or walked with a GPS. First six fires: Copernicus Sentinel-2 pictures before and after, 10 m | Good, though an outline can hold ground that didn't burn |
| When it burned | NOAA GOES weather satellite, a look every 5 minutes. Heat given off stands in for area burned | Fair |
| Where and when it started | The agencies' records (WFIGS); Parleys and Fire Canyon from news and the shape of the burn (`starts_from` in `source.json`) | Within a street or so. The time is when it was reported |
| Live plants | Globe-LFMC 2.0, hand-cut samples (CC0) | Good for the time of year, not for one dry or wet year |
| Weather | NOAA HRRR, 3 km and hourly, for 22 days before and through the fire | A model fed by weather stations, not a reading on the spot |
| Ground | USGS elevation, 10 m; at Parleys, Utah's 2020 lidar | Good |
| Fuel | LANDFIRE from before the fire, 30 m: LF2016 for the fires of 2019 to 2022, LF2024 for 2025, LF2025 for 2026 | Fair. LF2016 can't show what grew or burned after 2016 |
| Winds, corrected | NOAA URMA, 2.5 km and hourly, blended with weather stations | Closest to readings, but only as good as the nearest station |

`fire.json` gives the square in metres (UTM zone 12N, EPSG:32612), the starts and the layers in `ground.bin.gz`, one after
another, row 0 in the north. `winds.json` is the 3 km model's wind and `winds-measured.json` the corrected one. `without` in
a `source.json` leaves out a patch the satellite comparison got wrong, such as a cloud's shadow at Range.
