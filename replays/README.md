# Replaying real fires

Each folder is a real past fire. `npm run replay` starts the simulation where and when the real one started, gives it that
day's hourly weather, and compares what burns with what really burned.

## Scores

Scores before any change to the fire model are kept here for good, so later ones have something to be compared with.

| Fire | Real | Simulated | Overlap | Overlap at the real size | A plain circle would get |
| --- | --- | --- | --- | --- | --- |
| **First run, 22 Dec 2026, nothing tuned, one wind for the whole map** | | | | | |
| Parleys Canyon, stand-in fuel | 539 acres | 1,794 acres | 0.41 | 0.50 | 0.26 |

| **Trials, fire model unchanged** | | | | | |
| Parleys Canyon, a wind for every 3 km | 539 acres | 1,896 acres | 0.41 | 0.52 | 0.26 |

- **Overlap** runs from 0 (none) to 1 (perfect): twice the area common to both, divided by the two areas added up.
- **At the real size** compares shapes only: the simulation is stopped when it has burned as much as the real fire did.
- **A plain circle** is the same number of cells nearest the start. A simulation that doesn't beat it adds nothing.
- Each score is the middle of five runs with different gusts and embers.

At Parleys the fire reached about as far as the real one (1,965 m against 1,771 m) but spread too fast to the sides, and it
reached the edge of Summit Park. It had burned the real fire's full area after 80 minutes.

## Rules

- **Tune on some, test on others.** `use` in each `source.json` says which. It was set before any of them but Parleys was
  scored. To tune: Parleys Canyon 2021, Range 2020, Traverse 2020. Never used to tune: Willard Peak 2025, Fire Canyon 2020,
  Jacob City 2022.
- **Real fires were fought, and the simulation has no firefighters.** So the score is taken at the end of the first big run,
  when 95% of the heat had been given off, and the size halfway through that heat is reported too. Some of any extra area is
  still down to crews, aircraft and roads.
- **Bad scores stay in the table.**

## Where the data comes from

All free and public, no keys. `scripts/prep_replay.py` builds a folder from its `source.json`.

| What | Source | How sure |
| --- | --- | --- |
| What burned | Copernicus Sentinel-2 pictures before and after, 10 m | Good: 539 acres at Parleys, officially 541 |
| When it burned | NOAA GOES weather satellite, a look every 5 minutes. Heat given off stands in for area burned | Fair |
| Where and when it started | News reports and the shape of the burn (`starts_from` in `source.json`) | Within a few hundred metres |
| Weather | NOAA HRRR, 3 km and hourly, for 22 days before and through the fire | A model fed by weather stations, not a reading on the spot |
| Ground | USGS elevation, 10 m; at Parleys, Utah's 2020 lidar | Good |
| Fuel | LANDFIRE from before the fire, 30 m. **Parleys uses a stand-in for now** | The weakest part |

The stand-in learns what LANDFIRE calls ground that looks the same (lidar plant cover and satellite colour) around Tollgate
Canyon, 10 km away. On ground it hadn't seen it picked the same kind of fuel 60% of the time, so treat that score as rough.

`fire.json` gives the square in metres (UTM zone 12N, EPSG:32612), the starts and the layers in `ground.bin.gz`, one after
another, row 0 in the north. `burned_next_morning` at Parleys is the satellite's picture from the day after it started.
