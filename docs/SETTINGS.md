# Settings

Every number in the fire that can be changed. Written by `npm run settings` from `src/sim/settings.ts`; edit that file, not this one.

17 of the 25 are this project's own estimates. Those are the first to doubt.

## Spread

| Setting | What it does | Normal | Range | Basis |
| --- | --- | --- | --- | --- |
| `spreadRate` | Spread speed | 1x | 0.1 to 3 | Published. 1 is Rothermel's own rate; fire analysts change it to match a fire they can see (Rothermel and Rinehart 1983) |
| `shrubRate` | Spread speed in brush | 0.4x | 0.1 to 3 | Set on real fires. Set on 14 Utah and Idaho fires: Rothermel's rate is too fast for oak and sagebrush there. Shrub fuel models only |
| `grassRate` | Spread speed in grass | 1.75x | 0.1 to 5 | Set on real fires. Set on the same 14 fires: grass burned faster than Rothermel's rate. Grass and grass-shrub fuel models only |
| `timberRate` | Spread speed under trees | 1x | 0.1 to 3 | Published. 1 is Rothermel's own rate. Timber and slash fuel models only |
| `goesOutAfter` | A cell that lights nothing goes out after, h | 6 | 0.5 to 48 | Estimate. This project |
| `leafMoisture` | Conifer needle moisture, % | 100 | 60 to 200 | Published. 100% is the usual assumption (Scott and Reinhardt 2001) |

## Wind

| Setting | What it does | Normal | Range | Basis |
| --- | --- | --- | --- | --- |
| `windScale` | Wind speed | 1x | 0 to 3 | Estimate. 1 uses the weather as it comes |
| `windTurn` | Turn the wind by, degrees | 0 | -180 to 180 | Estimate. 0 uses the weather as it comes; positive is clockwise |
| `gustiness` | How rare full gusts are | 2 | 0.2 to 8 | Estimate. This project: each minute's gust is a random share to this power |
| `gustWander` | How much the wind wanders each minute, degrees | 8 | 0 to 45 | Estimate. This project |
| `slopeBreeze` | Upslope and downslope breezes | 1x | 0 to 3 | Estimate. 1 follows the usual fire weather guidance |

## Dryness

| Setting | What it does | Normal | Range | Basis |
| --- | --- | --- | --- | --- |
| `deadOffset` | Add to dead fuel moisture, points | 0 | -10 to 20 | Estimate. 0 uses what the weather gives |
| `herbMoisture` | Green grass moisture (0: from the weather), % | 0 | 0 to 300 | Published. Time of year in northern Utah when 0, or sooner in a dry spell (Growing Season Index, Jolly and others 2005) |
| `shrubMoisture` | Live shrub moisture (0: from the weather), % | 0 | 0 to 300 | Published. Time of year when 0, from 9,016 samples of oak and sagebrush (Globe-LFMC 2.0) |

## Embers

| Setting | What it does | Normal | Range | Basis |
| --- | --- | --- | --- | --- |
| `emberRate` | Embers thrown | 0.3x | 0 to 10 | Set on real fires. Set on real Utah fires, which it changes little; 0 turns them off |
| `emberDistance` | How far they fly | 1x | 0.1 to 5 | Estimate. This project; the pattern follows Sardoy and others 2008 |
| `emberCatch` | Share that start a fire where fuel is dry enough | 0.25 | 0 to 1 | Estimate. This project, on top of Schroeder's 1969 chance |

## Homes

| Setting | What it does | Normal | Range | Basis |
| --- | --- | --- | --- | --- |
| `homeHeat` | Flame strength that lights a home in a minute, kW/m | 6000 | 1000 to 30000 | Estimate. This project |
| `homeEmbers` | How easily embers light a home | 3.3x | 0 to 15 | Estimate. This project. Goes with the embers thrown: no test fire here lost homes |
| `homeBurns` | How long a home burns, min | 75 | 10 to 300 | Estimate. This project |
| `hardenedEmbers` | Ember exposure left after hardening | 0.55 | 0 to 1 | Estimate. Set against five California fires (Zamanialaei and others 2025) |
| `hardenedFlames` | Flame exposure left after hardening | 0.65 | 0 to 1 | Estimate. As above |
| `clearEdgeEmbers` | Ember exposure left after clearing 5 feet | 0.8 | 0 to 1 | Estimate. As above |
| `clearEdgeFlames` | Flame exposure left after clearing 5 feet | 0.8 | 0 to 1 | Estimate. As above |

## Tanks

| Setting | What it does | Normal | Range | Basis |
| --- | --- | --- | --- | --- |
| `tankBursts` | Share of heated tanks that burst | 0.3 | 0 to 1 | Estimate. This project |
