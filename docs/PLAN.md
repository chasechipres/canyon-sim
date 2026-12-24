# Remake plan

A second build of canyon-sim, started 2026-12-22. The main goal is to **simulate**: how a fire would really move
through Tollgate Canyon, and what would really protect the homes there. It should also be beautiful. Wildfire comes
first; other hazards follow on the same map and weather.

The first version (pull request #1) stays as it is. This one starts from `main` on its own branches and brings over
only the parts that proved sound, so either version can be kept without the other.

## What the first version taught us

Keep:

- Rothermel's surface fire model, checked against BehavePlus on 351 cases.
- Spread by travel time over 16 directions, so fronts keep their shape on a grid.
- Private tags held only in the browser, with the commit hook and site check that keep them out of the repo.
- The data script's free, keyless sources, run on GitHub's machines.

Fix:

| Problem | Why it matters | Fix |
| --- | --- | --- |
| No crown fire | Conifer stands burn like grass under trees | Crown fire start and spread from canopy base height and bulk density |
| Wind over terrain is a rule of thumb | Wind decides where a canyon fire goes | Solve the airflow over the real terrain |
| Before and after compares one fire with one fire | Luck looks like protection | Same luck for every plan, and many fires per plan |
| Dead fuel moisture jumps with the air | Real fuel lags by hours and depends on sun and shade | Moisture per slope and shade, started from the past week's real weather |
| Live fuel moisture is a guess on a slider | It decides if brush burns | Work it out from the last three weeks of weather, as the fire danger system does |
| Trees missing, building heights guessed | Looks flat; hides what burns | Each tree and roof measured by lidar |
| Calm wind with gusts divides by zero | The fire's numbers turn to nonsense | Fix, and add a bot that hunts for this kind of bug |

## Data

All free, public and without keys. New sources were tested on 2026-12-22.

| Layer | Source | Detail |
| --- | --- | --- |
| Ground | USGS 3DEP lidar | 2.4 m |
| Trees, brush cover, roof heights | Utah Geospatial Resource Center 2020 lidar, surface minus ground | 0.5 m |
| Photo | USDA NAIP | 1.2 m |
| Fuel, canopy base height, canopy bulk density | LANDFIRE 2025 | 30 m |
| Buildings, roads | OpenStreetMap, Overture Maps | outlines |
| Hills around the map | 3DEP and NAIP | coarse, for the view only |
| Weather now, next days and past weeks | Open-Meteo | hourly |
| Measured wind nearby, fire weather warnings | National Weather Service | live |
| Any past day since 1940 | Open-Meteo archive | hourly |

## Design

**Simulation** (`src/sim/`, plain TypeScript, no browser needed)

1. *Fuel to fire behaviour:* Rothermel surface spread, crown fire (Van Wagner 1977; Rothermel 1991; Scott and
   Reinhardt 2001), dead fuel moisture from air, sun and shade with the right lag, live fuel moisture from the
   Growing Season Index (Jolly 2005).
2. *Wind:* the airflow over the terrain solved once for a west wind and once for a south wind. Any other wind is a
   mix of the two, so a wind shift costs nothing. Daytime upslope and night-time downslope breezes are added.
3. *Fire:* spread by travel time on 10 m cells, embers, homes that catch from flames, embers and burning
   neighbours, propane and fuel tanks, and which homes still have a road out.
4. *Luck that repeats:* each cell and home draws its luck from the seed and its own number, not from a shared
   stream. Two plans then face the same gusts and the same embers, so the difference between them is the plan.

**Protect homes.** Compare plans over many fires: do nothing, harden homes, clear the first 1.5 m, defensible space,
fuel breaks along roads, thinning, everything, and your own. Report homes lost as a range, not one number, and list
which homes gain most.

**View** (`src/scene/`). The canyon in its real surroundings, every tree in place and burning with the fire, sun where
it would be at that hour, smoke that follows the solved wind, and a wind view. A timeline to go back through the fire.

**Test-fire bot** (`scripts/testfires.ts`). Lights hundreds of random fires in random weather with random plans and
checks things that must always hold: no broken numbers, nothing burns on rock or water, burned area never shrinks, the
same seed gives the same fire, more protection doesn't lose more homes overall. It prints the seed of any fire that breaks a rule.

**Load time.** A first view from small files, details after. A check fails the build if the download grows past budget.

## Pull requests

Each is small, builds on the one before and passes its checks alone. Merge in order, from the top.

1. This plan
2. Map data: lidar trees and roofs, crown fuel, surroundings
3. Fire behaviour: surface, crown, moisture
4. Wind over terrain, and real weather
5. The fire itself: spread, embers, homes, tanks, roads out
6. Test-fire bot, and fixes for what it finds
7. Compare ways to protect homes
8. The canyon in 3D
9. The app: tools, weather, protection, private tags, timeline
10. Load time and pictures

## Limits

- **Private.** The repo stays private and nothing is published. Going public is the owner's call, made separately.
- **Tags stay in the browser.** Never committed, uploaded, logged, or put in a picture.
- **Free only:** tools, data and hosting.
- **Honest numbers.** Published formulas are cited. Rules made up for this project are marked "estimate" in the code
  and listed in the README. This is for learning and planning, not a forecast.

## Later

Rain and flash floods (worse after a fire), snow and avalanches, wind damage, fire crews and evacuation timing, a finer grid
on the graphics card.

## Part two: a bigger, sharper map

The first map is a 5 km square with boxes for homes. This part grows it and makes it hold up close.

**The square.** 12 by 12 km from the same south-west corner (UTM 12N 455691, 4512298), so anything saved in metres from
that corner, tags included, stays where it was. It takes in Lewis Peak (USGS: 40.8553, -111.4802, 10.5 km north of the
south edge) and all of I-80 past Wanship, which runs as far east as -111.387 (OpenStreetMap), further than -111.405.

**Sources.** Each was checked for cover, date and terms.

| What | Source | Date | Terms |
| --- | --- | --- | --- |
| Ground and surface heights, 0.5 m | Utah Geospatial Resource Center lidar | April to July 2020 | offered as open downloads, "as is"; no license text on its page |
| Photo, 0.6 m with infrared | USDA NAIP | 9 July 2024 | public domain |
| Building outlines | OpenStreetMap, Overture Maps | current | ODbL, with credit |
| Fuel | LANDFIRE | 2025 | public domain |

Not used: Utah's 15 cm Hexagon and Google photos, which are licensed to the public sector only. Its older, sharper
photos (2006 and 2009, 25 cm) are too old to show today's homes.

**Steps** (2 to 5 came together in one pull request, since the tiles, roofs and trees share the same data files):

1. Make the simulation light enough: memory only for ground that burns, wind solved with less padding, and only the
   changed part of the fire sent to the picture. Take the "before" pictures.
2. The new map, cut into tiles that load as you zoom, finest around homes.
3. Homes with their real roofs: planes fitted to the lidar, and outlines checked against it.
4. Trees and brush that hold up close and from far away.
5. Check positions, heights and roofs against the sources, and say what is measured and what is a guess.
