# canyon-sim

Tollgate Canyon, near Park City, Utah, mapped in 3D from real public data (lidar elevation, aerial photos,
vegetation and fuel maps), with weather and natural disaster simulations that run in your browser. Wildfire
comes first: tap anywhere to start a fire and watch it spread with the real terrain, fuel and wind.

Status: **remake under way.** [docs/PLAN.md](docs/PLAN.md) has the plan: what it simulates, the data it uses and the
order it's built in. An earlier version is in pull request #1.

## The map

A 5 km square around Tollgate Canyon, prepared by `scripts/prep_data.py` into `public/data/`. Every source is free,
public and needs no key.

| Layer | Source | Detail |
| --- | --- | --- |
| Ground | USGS 3D Elevation Program (lidar) | 2.4 m |
| 316,230 trees, plant cover, 473 of 577 roof heights | Utah Geospatial Resource Center 2020 lidar | 0.5 m |
| Aerial photo | USDA NAIP through the USGS National Map | 1.2 m |
| Fuel, canopy base height, canopy bulk density | LANDFIRE 2025 | 30 m, sharpened to 10 m |
| Buildings, roads, streams | OpenStreetMap, Overture Maps | outlines |
| Hills around the map (24 km square) | USGS elevation and photo | view only |

- **Trees** are peaks in the lidar's height above ground (`scripts/lidar.py`). Whether a tree is a conifer is read from
  its colour in the photo, so expect some mistakes. Growth, clearing and building since 2020 aren't in it.
- **Fuel** starts from LANDFIRE, which gives one value per 30 m and marks whole house lots as unburnable. The lidar's
  plant cover puts back clearings, thickets and the brush around homes (`sharpen_fuel` in `scripts/prep_data.py`).
  Those rules are this project's estimate and change 37% of cells; LANDFIRE's own value is kept in `canopy.png`.

To rebuild it, or map somewhere else in the same lidar area, edit `data/region.json` and run:

```bash
pip install -r requirements.txt
npm run data                                        # everything, or for one part:
python3 scripts/prep_data.py --only lidar,fuel      # dem, photo, features, lidar, fuel, around
```

The **data** workflow does the same on GitHub's machines when started by hand. You need Node 22.18 or newer for
`npm install`, `npm run typecheck` and `npm test`, which checks that the map's layers line up.

## How the fire behaves

All in `src/sim/`, plain TypeScript with no browser needed.

- **Surface fire** (`rothermel.ts`, `fuelModels.ts`): Rothermel's 1972 model with Albini's changes and the 40 Scott and
  Burgan fuel models, the same as BehavePlus and FARSITE. A test compares it with BehavePlus's own code on 351 cases.
- **Crown fire** (`crown.ts`): Van Wagner's 1977 threshold for lighting treetops, then Rothermel's 1991 crown fire rate,
  joined the way FARSITE does (Finney 1998). A stand can torch tree by tree or run through the crowns.
- **Dead fuel moisture** (`moisture.ts`): moves toward what the air allows with 1, 10 and 100 hour lags. Slopes facing
  the sun dry faster, shade keeps fuel damp, rain soaks it.
- **Live fuel moisture:** the Growing Season Index over the last 21 days, as the 2016 fire danger system does.

Marked "estimate" in the code: how fast rain soaks fuel, how much sunshine is scattered light, and how much wetter
large fuel starts when there's no weather history.

**The fire** (`src/sim/fire.ts`) runs on 10 m cells:

- **Spread:** fire moves along 16 directions at the elliptical rate for each, so fronts keep their shape. A gust only
  speeds the fire up while it blows. Fire can't outrun the wind at flame height (Andrews, Cruz and Rothermel 2013). A road or cleared line one cell wide holds surface fire, but embers can cross it.
- **Embers** land ahead in a lognormal pattern (Sardoy and others 2008) and can light spot fires and homes.
- **Homes** catch from flames, embers and burning neighbours within 30 m, then light the ground around them.
- **Tanks** you've tagged vent burning gas or burst.
- **Roads out** (`access.ts`): a road is closed while flames over 4 ft stand next to it. The simulation reports which
  homes have no way out. It doesn't model traffic, smoke, gates or police closures.
- **Luck repeats** (`luck.ts`): the same seed gives the same gusts and embers whatever the protection plan, so a
  before-and-after comparison shows the plan and not chance.

Estimates, not published values: how many embers fly and how far, how gusts come and go, how quickly homes catch, how
much hardening helps, and how often tanks burst. The result is good for comparing plans; the exact number of homes
lost isn't a prediction.

### Comparing ways to protect homes

`src/sim/strategies.ts` has six plans for the whole canyon: nothing, clear the first 5 feet, harden homes, defensible
space, fuel breaks along roads, and everything together. `src/sim/compare.ts` runs the same fire many times under each,
and under your own plan. Run 1 has the same gusts and embers under every plan, and so does run 2, and so on. It reports:

- homes lost as a range (the middle run, and what eight runs in ten fall between), acres burned and homes cut off
- how big the job is: homes to work on and acres to thin
- which homes each plan helps most

### Checking it

- `npm run testfires` lights fires all over the canyon in every kind of weather and looks for impossible results:
  burning water, ground that un-burns, numbers that aren't numbers, a fire that changes with how it's stepped, or
  protection that doesn't protect. It prints the number of any fire that fails so it can be run again. Runs on every
  pull request.
- `npm run calibrate` compares protection here with a study of five real California fires
  ([Zamanialaei and others 2025](https://doi.org/10.1038/s41467-025-63386-2)):

  | Every home gets | Fewer homes lost here, 1 hour / 3 hours | In real fires |
  | --- | --- | --- |
  | First 1.5 m cleared | 12% / 18% | 17% |
  | Hardening | 22% / 27% | |
  | Defensible space | 59% / 59% | |
  | Hardening and defensible space | 76% / 73% | up to 52% |

  **Full protection looks better here than it has been in real fires.** Homes here are further apart than in the towns
  studied, which may explain some of that, but treat those results as optimistic.

## Wind and weather

- **Wind over the terrain** (`src/sim/wind.ts`): the airflow is solved over the real ground, so wind speeds up on
  ridges, slows in hollows and bends around hills. The method is Jackson and Hunt's (1975) linear theory; a test checks
  it against the published speed-up over a ridge. Slopes also get daytime upslope and night-time downslope breezes.
  It doesn't model rotors or the fire's own wind. The shelter behind steep ridges is an estimate.
- **Real weather** (`src/weather/feeds.ts`), fetched by your browser, free and without keys. Only the map's centre point
  is sent, never where you tapped or tagged.
  - Open-Meteo: now, the next two days and any past day since 1940, with the three weeks before it so the fuel starts
    as dry as it really was. Wind, gusts, temperature, humidity, sunshine, rain and snow.
  - National Weather Service: the nearest station's latest reading and any warnings in force.
- **Ready-made days** (`src/weather/presets.ts`): dry July afternoon, red flag afternoon, windy fall day, dry summer
  night, green spring day, and 14 August 2021, when the Parleys Canyon Fire started nearby.

## Using the app

- **Fire:** tap the canyon to start a fire, tap again for another. Drag the bar at the bottom to go back and forth.
  "Different luck" keeps the start but changes the gusts and embers. "What's here?" shows how fire would behave at a spot.
- **Weather:** live weather and the next two days, any past day since 1940, ready-made days, or your own.
- **Protect:** tap homes to harden them, clear the first 5 feet or add defensible space; drag to thin brush or cut a
  fuel break; or add a ready-made plan to the whole canyon. The same fire runs again with your plan, and a switch on
  the Fire tab shows it without. "Compare plans" tests every plan over many fires.
- **Tags:** mark propane tanks, fuel tanks, woodpiles, hay, vehicles, sheds, water and lawns, with notes.
- Purple homes have lost their road out. Hardened homes are blue; green ones have the first 5 feet cleared.

**Tags are private.** They're kept in your browser only, along with your plan. The app never uploads them, and a test
checks that no code can. Export makes a file on your own device; git ignores those files and the commit hook refuses
them.

## The view

`npm run dev` opens the app at http://127.0.0.1:5173.

- The ground is the lidar surface with the aerial photo on it, set in the 24 km of hills around it.
- All 316,230 trees stand where the lidar found them, at their measured height, coloured from the photo. They burn
  with the fire. Roof ridges and walls are at measured heights where the lidar caught them.
- The sun is where it would be at that hour.
- Smoke and flames follow the simulated fire and wind, but are for show: they don't affect the fire.
- The simulation runs in a worker, a little ahead of the picture. The graphics card gets the time each cell caught, so
  going back through a fire only changes the clock.
- Phones and computers with few cores get simpler shapes. `?quality=low` or `?quality=high` picks one.

`npm run screenshots` takes pictures in a real browser. On GitHub, label a pull request `pictures` to run it there.

## Workflow

- Every change goes through a pull request and is squash-merged; merged branches are deleted automatically.
- `npm install` turns on the git hooks in `.githooks/`: no Claude attribution in commit messages, no secrets or
  map tags committed, and README.md updated with every change to the app. See [CONTRIBUTING.md](CONTRIBUTING.md).
