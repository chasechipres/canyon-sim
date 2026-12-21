# canyon-sim

Tollgate Canyon, near Park City, Utah, mapped in 3D from real public data, with a wildfire simulation that runs
in your browser. Tap anywhere to start a fire and watch it spread with the real terrain, vegetation and wind,
then try fuel breaks, defensible space and hardened homes and run the same fire again to see what they save.

<img src="docs/screenshots/fire.png" alt="Tollgate Canyon in 3D with a red flag wildfire burning north-east through the homes" width="100%">

Status: **first version.** Wildfire is the first simulation; floods, snow and avalanches come later (see the
roadmap).

## What it does today

- **The canyon in 3D:** a 5 km square around Tollgate Canyon Road, from USGS 3DEP lidar elevation (2.4 m),
  draped with a 1.2 m NAIP aerial photo, lit per pixel, with the sun, sky and haze. Buildings come from
  OpenStreetMap and Overture Maps footprints.
- **Fire that behaves like fire:** each 10 m cell carries its LANDFIRE fuel (the 40 Scott and Burgan fuel
  models), slope and local wind. Spread rate comes from Rothermel's surface fire model, the one BehavePlus and
  FARSITE use, and is checked against BehavePlus on 351 cases in the tests. Fire takes the elliptical shape the
  wind gives it, runs up draws, backs slowly downhill and stops at roads and bare ground.
- **Wind and weather:** wind speed, gusts and direction, temperature, humidity and how green the grass and
  shrubs are. Dead fuel moisture comes from temperature and humidity. Wind is sped up on ridges and windward
  slopes and slowed in hollows and under trees. Pick a scenario (red flag afternoon, dry July afternoon, windy
  fall day, green spring day), set it yourself, or press **Use live weather** for today's conditions from
  Open-Meteo, with the option to follow the next 48 hours of forecast as the fire burns.
- **Embers and homes:** strong fire throws embers downwind that can start spot fires and land on roofs. Homes
  catch from nearby flames and embers; a burning home lights the ground around it and its neighbours.
- **Protect homes:** paint fuel breaks (cleared to bare ground) and thinning (the lightest version of what
  grows there), give a home defensible space (cleared within 10 m, thinned to 30 m), or harden it (ember-resistant
  vents, Class A roof). Then **Replay with my changes** runs the same fire, with the same weather and embers,
  against your plan and shows before and after: acres burned and homes lost.
- **Private tags:** mark what the maps don't know about: propane and fuel tanks (they fail in the flames and
  throw fire), woodpiles, hay or brush piles, vehicles, sheds, ponds and irrigated lawns. Tags change the
  simulation and stay in your browser only. They're never uploaded, never part of the site and never committed;
  **Export** and **Import** move them between browsers as a `.tags.json` file (git-ignored, and refused by the
  pre-commit hook).
- **Quality:** phones get a lighter mesh and smaller shadows; add `?quality=high` or `?quality=low` to the address to choose.
- **Inspect:** tap any spot to see its fuel, slope, tree cover, the wind at the flames and how fast and in
  which direction fire would run there right now.

This is a learning and planning tool, not a forecast. In a real fire, follow official evacuation orders.

## Run it

You need Node 22.18 or newer.

```bash
npm install
npm run dev            # http://127.0.0.1:5173
```

The prepared map data is committed in `public/data/`, so nothing else is needed. `npm test` runs the fire model
tests; `npm run build` makes the static site in `dist/`.

## Where the data comes from

All free and public, fetched by `scripts/prep_data.py` into `public/data/`:

| Layer | Source | Detail |
| --- | --- | --- |
| Elevation | USGS 3D Elevation Program (lidar) | 2048 px over 5 km (2.4 m) |
| Aerial photo | USDA NAIP via USGS The National Map | 4096 px (1.2 m) |
| Fuel, canopy cover, height, base height | LANDFIRE 2025 (FBFM40, CC, CH, CBH) | 30 m, sampled to the 10 m fire grid |
| Buildings, roads, streams | OpenStreetMap, Overture Maps | footprints and lines |
| Live weather | Open-Meteo, fetched by your browser | current and hourly |

To map somewhere else, change `data/region.json` (centre and size) on a branch and push: the **data** workflow
runs the prep script on GitHub's machines and commits the new map to that branch. Or run it yourself:

```bash
pip install -r requirements.txt
npm run data
```

## How the fire model works

- `src/fire/fuelModels.ts`: the 40 Scott and Burgan fuel models, copied from BehavePlus's public-domain code.
- `src/fire/rothermel.ts`: Rothermel's spread rate with Albini's changes, wind and slope combined as vectors,
  and the fire ellipse from the effective wind speed (Anderson 1983), all as in BehavePlus.
  `tests/rothermel.test.ts` compares it with numbers printed by BehavePlus's own code
  (`tests/behave-reference.cpp`).
- `src/fire/weather.ts`: dead fuel moisture from temperature and humidity (Simard 1968), the wind adjustment
  factor for midflame wind (Albini and Baughman 1979) and ember ignition probability (Schroeder 1969).
- `src/fire/sim.ts`: spread across the grid by minimum travel time over 16 directions, so fronts keep their
  shape; gusts; spotting; home ignition from flames, embers and burning neighbours; propane and fuel tank
  failures. It runs in a Web Worker (`src/fire/worker.ts`).

Simplifications to know about: wind over terrain is a quick estimate (not a full wind model like WindNinja),
crown fire isn't modelled yet, and home ignition and spotting use simple rules rather than full physics.

## Hosting

The **pages** workflow builds the site on every pull request and publishes it to GitHub Pages from `main` once
Pages is turned on (Settings > Pages > Source: GitHub Actions). GitHub Pages is free for public repositories;
this one is private, so publishing needs the repository made public (the data is all public) or a paid plan.

## Roadmap

1. Crown fire (canopy base height and bulk density are already in the data), torching and better spotting.
2. A proper wind model over the terrain.
3. Replay a real day's weather (from Open-Meteo's archive) and compare scenarios side by side.
4. Rain and flash flood runoff down the drainages; snowpack and avalanches.
5. GPU simulation (WebGPU) for finer grids and bigger areas.

## Workflow

- Every change goes through a pull request and is squash-merged; merged branches are deleted automatically.
- `npm install` turns on the git hooks in `.githooks/`: no Claude attribution in commit messages, no secrets or
  map tags committed, and README.md updated with every change to the app. See [CONTRIBUTING.md](CONTRIBUTING.md).
- The **CI** workflow runs the typecheck, tests and build; **screenshots** takes pictures of the app in a real
  browser (at the lighter quality setting, since GitHub's machines draw WebGL in software) and commits them to `docs/screenshots/` on the branch; **data** rebuilds the map when the region or
  prep script changes.
