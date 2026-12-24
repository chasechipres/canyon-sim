# Settings

Every number in the fire that can be changed. Written by `npm run settings` from `src/sim/settings.ts`; edit that file, not this one.

18 of the 32 are this project's own estimates. Those are the first to doubt.

## Spread

| Setting | What it does | Normal | Range | Basis |
| --- | --- | --- | --- | --- |
| `spreadRate` | Spread speed | 1x | 0.1 to 3 | Published. 1 is Rothermel's own rate; fire analysts change it to match a fire they can see (Rothermel and Rinehart 1983) |
| `shrubRate` | Spread speed in brush | 0.4x | 0.1 to 3 | Set on real fires. Set on 25 real fires here, in Idaho and in Nevada: Rothermel's rate is too fast for their oak and sagebrush. Shrub fuel models only |
| `grassRate` | Spread speed in grass | 1x | 0.1 to 5 | Published. 1 is Rothermel's own rate, which did as well as any on 25 real fires once their crews were in. Grass and grass-shrub fuel models only |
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

## Firefighters

| Setting | What it does | Normal | Range | Basis |
| --- | --- | --- | --- | --- |
| `engines` | Fire engines | 0 | 0 to 40 | Published. 0 is no response. Three people each; how fast they build line is from NWCG's initial attack table |
| `handCrews` | Hand crews of 20 | 0 | 0 to 20 | Published. 0 is no response. How fast they build line is from Broyles 2011 |
| `dozers` | Bulldozers | 0 | 0 to 10 | Published. 0 is no response. How fast they build line, by fuel and slope, is from NWCG's Type 3 dozer table |
| `aircraft` | Airtankers and helicopters | 0 | 0 to 20 | Estimate. 0 is no response. This project: each holds about 200 m of edge an hour |
| `firstCrews` | First ones arrive after, min | 15 | 0 to 720 | Published. The middle of 162 fires over 100 acres around here with both times on record (WFIGS); half fall between 8 and 42 min |
| `allCrews` | Everyone is there after another, h | 5 | 0 to 24 | Published. The middle of 84 fires of 300 to 4,000 acres around here: their first count of crews came about 5 hours in (SIT-209) |
| `lineSpeed` | How fast they build line | 0.4x | 0 to 3 | Set on real fires. 1 is the published rates. Set on the same 25 fires; on big fires 0.14 to 0.93 has been measured (Holmes and Calkin 2013) |
