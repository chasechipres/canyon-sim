# Replaying real fires

Each folder is a real past fire. `npm run replay` starts the simulation where and when the real one started, gives it that
day's hourly weather, and compares what burns with what really burned.

## Scores

Every fire on its own ground (LANDFIRE from before it burned), with its own start and hourly weather. Scores from before the
fire model was changed are kept for good.

**Before: nothing tuned, one wind for the whole map (22 Dec 2026)**

| Fire | Use | Real | Simulated | Overlap | Overlap at the real size | A plain circle would get |
| --- | --- | --- | --- | --- | --- | --- |
| Parleys Canyon 2021 | tune | 543 acres | 1,946 (3.6x) | 0.43 | 0.52 | 0.26 |
| Traverse 2020 | tune | 400 | 2,606 (6.5x) | 0.26 | 0.28 | 0.14 |
| Range 2020 | tune | 3,140 | 13,742 (4.4x), left the map | 0.36 | 0.73 | 0.39 |
| Fire Canyon 2020 | unseen | 1,303 | 5,150 (4.0x), left the map | 0.12 | 0.06 | 0.15 |
| Willard Peak 2025 | unseen | 439 | 3,572 (8.1x), left the map | 0.19 | 0.32 | 0.41 |
| Jacob City 2022 | unseen | 3,045 | 42,949 (14.1x), left the map | 0.13 | 0.12 | 0.15 |

**After: tuned on the three tuning fires, a wind for every 3 km (22 Dec 2026)**

| Fire | Use | Real | Simulated | Overlap | Overlap at the real size | A plain circle would get |
| --- | --- | --- | --- | --- | --- | --- |
| Parleys Canyon 2021 | tune | 543 acres | 1,043 (1.9x) | 0.47 | 0.49 | 0.26 |
| Traverse 2020 | tune | 400 | 818 (2.0x) | 0.20 | 0.24 | 0.14 |
| Range 2020 | tune | 3,140 | 10,693 (3.4x), left the map | 0.44 | 0.68 | 0.39 |
| Fire Canyon 2020 | **unseen** | 1,303 | 1,232 (0.95x) | 0.11 | 0.11 | 0.15 |
| Willard Peak 2025 | **unseen** | 439 | 808 (1.8x) | 0.28 | 0.28 | 0.41 |
| Jacob City 2022 | **unseen** | 3,045 | 31,760 (10.4x), left the map | 0.15 | 0.34 | 0.15 |

- **Real** is what the satellite shows burned. Agencies' figures can be larger: 1,670 acres at Fire Canyon, 4,105 at Jacob City.
- **Overlap** runs from 0 (none) to 1 (perfect): twice the area common to both, divided by the two areas added up.
- **At the real size** compares shapes only: the simulation is stopped when it has burned as much as the real fire did, or
  at the end if it never does.
- **A plain circle** is the same number of cells nearest the start. A simulation that doesn't beat it adds nothing.
- Each score is the middle of five runs (three for the two biggest) with different gusts and embers.

**What that says**

- **Size is much closer.** On the unseen fires, Fire Canyon went from 4.0 times too big to 0.95, and Willard Peak from 8.1 to
  1.8. Jacob City is still 10 times too big: it was fought for 27 hours in open grass and brush, and nothing here fights fires.
- **Shape is still poor.** On the unseen fires a plain circle does as well or better, except at Jacob City's real size. At
  Willard Peak and Fire Canyon the simulated fire runs more to the east than the real one did, so the wind in those canyons is
  the first thing to look at.
- **Tuning isn't free.** At Traverse, a tuning fire, the overlap fell from 0.26 to 0.20 as its size came right.
- **So trust it for roughly how big and how fast, not for exactly where.**
- The unseen fires were run once with the final numbers. They've been seen now, so the next change needs new ones.

## What was changed, and why

1. **Live plants follow the time of year.** The Growing Season Index turned brush dormant in a hot August, when oak is in
   full leaf, and green in October, when it's dropping its leaves. Now brush follows samples cut near Lehi
   ([Fire 2020, 3, 6](https://doi.org/10.3390/fire3010006)). Before this no single spread speed suited all three tuning
   fires: Parleys and Traverse wanted about half, Range wanted all of it.
2. **Two numbers set on the tuning fires:** spread speed 0.8 and embers thrown 0.3. The rule was fixed first: of ten pairs,
   take the one whose size is closest to the real one when half the heat had been given off, over the three fires. The embers
   mattered less than the speed.
3. **A wind for every 3 km** from the weather model. The same wind corrected by weather stations (`--winds measured`) was
   tried and did no better on the tuning fires, and at Range it blew the fire the wrong way.

## Rules

- **Tune on some, test on others.** `use` in each `source.json` says which. It was set before any of them but Parleys was
  scored. To tune: Parleys Canyon 2021, Range 2020, Traverse 2020. Never used to tune: Willard Peak 2025, Fire Canyon 2020,
  Jacob City 2022.
- **Real fires were fought, and the simulation has no firefighters.** So the score is taken at the end of the first big run,
  when 95% of the heat had been given off, and the size halfway through that heat is reported too. Some of any extra area is
  still down to crews, aircraft and roads.
- **Bad scores stay in the table.**

## Where the data comes from

All free and public, no keys. A folder is built from its `source.json` by `scripts/fetch_landfire.py`, then
`scripts/prep_replay.py`, then `scripts/prep_measured_winds.py`.

| What | Source | How sure |
| --- | --- | --- |
| What burned | Copernicus Sentinel-2 pictures before and after, 10 m | Good: 543 acres at Parleys, officially 541 |
| When it burned | NOAA GOES weather satellite, a look every 5 minutes. Heat given off stands in for area burned | Fair |
| Where and when it started | News reports and the shape of the burn (`starts_from` in `source.json`) | Within a few hundred metres |
| Weather | NOAA HRRR, 3 km and hourly, for 22 days before and through the fire | A model fed by weather stations, not a reading on the spot |
| Ground | USGS elevation, 10 m; at Parleys, Utah's 2020 lidar | Good |
| Fuel | LANDFIRE from before the fire, 30 m: LF2016 for the fires of 2020 to 2022, LF2024 for 2025 | Fair. LF2016 can't show what grew or burned after 2016 |
| Winds, corrected | NOAA URMA, 2.5 km and hourly, blended with weather stations | Closest to readings, but only as good as the nearest station |

`fire.json` gives the square in metres (UTM zone 12N, EPSG:32612), the starts and the layers in `ground.bin.gz`, one after
another, row 0 in the north. `winds.json` is the 3 km model's wind and `winds-measured.json` the corrected one. `without` in
a `source.json` leaves out a patch the satellite comparison got wrong, such as a cloud's shadow at Range.
