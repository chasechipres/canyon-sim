# Making the fires more real

What the fire runs on today, and the free data that would make it closer to a real one. Checked 22 December 2026.
"Tried" means it was read from a script here; the rest is from each source's own pages.

| Input | Today | You can change it | What would be more real |
| --- | --- | --- | --- |
| Wind | Live: every 3 km and hourly from NOAA HRRR. Past days and forecasts past 17 hours: one hourly value (Open-Meteo). Then bent around the terrain | Speed, gusts, direction | NOAA HRRR: a value every 3 km, every hour, live, 18 to 48 hours ahead and back to 2016. **In the app for live weather.** NOAA RTMA: the last hour's wind blended with weather stations, every 15 minutes and 2.5 km. Tried on old fires (URMA, its archive twin): no better than HRRR there |
| Gusts | Random, once a minute, between the mean and the forecast gust | Top gust | Station readings nearby |
| Temperature, humidity, sun, rain, snow | One hourly value for the whole map | Temperature and humidity | HRRR, as above, and by height: it's cooler and damper up high |
| Dead twigs and grass | Worked out from three weeks of weather, by slope and shade | Drier or wetter | Fire weather stations' own figures (FEMS) |
| Green plants | By time of year, from oak and sagebrush cut near Lehi; grass cures early in a dry spell | Sliders | This week's own samples (Globe-LFMC holds past ones) or how green the ground is by satellite (Sentinel-2, tried) |
| Fuel type | LANDFIRE 2025 sharpened with 2020 lidar | Thinning and clearing only | LANDFIRE's 2026 seasonal fuels for the Great Basin and Southwest: spring and summer versions, fetched for the 12 km map, 3 MB each |
| Trees | Lidar 2020, LANDFIRE crown fuel | Thinning only | Newer lidar when it's flown |
| Embers | This project's estimate, turned down on three real fires | How many, how far, on or off | Scoring against real spot fires |
| Fires burning now | Not used | Tap to start one | NOAA GOES: every 5 minutes, 2 km (tried; a browser can't read it directly). NASA FIRMS: sharper, a few times a day, free key. Agency fire outlines |
| Lightning | Not used | Tap to start one | GOES lightning mapper, free |
| Firefighting | Not modelled | Fuel breaks only | Crews, retardant and burnouts |
| The fire's own wind | Not modelled | No | Needs a much heavier model |

## Free data, and what is really usable

Cost and terms read from each source's own pages on 22 December 2026, unless it says otherwise.

| Source | What it gives | Cost and terms | Verdict |
| --- | --- | --- | --- |
| NOAA HRRR | Weather every 3 km, hourly, live and back to 2016 | Free, public domain, no key | **Used.** A browser can read it |
| NOAA URMA and RTMA | Wind blended with weather stations, 2.5 km; hourly archive, live every 15 minutes | Free, public, no key | **Used for old fires.** Live needs a small job: the files are too big and awkward for a browser |
| LANDFIRE | Fuel type, trees, crown fuel by year; seasonal fuels for 2026 | Free, no key. No licence stated on its pages | **Used** |
| Copernicus Sentinel-2 | 10 m pictures every 5 days or less: what burned, how green it is | Free, with credit | **Used** for old fires |
| NOAA GOES | Fire heat every 5 minutes, 2 km | Free, public domain, no key | **Used** for old fires. Live needs a small job: browsers aren't allowed to read it |
| Open-Meteo | Weather at one point, live and since 1940 | Free for non-commercial use with credit (CC BY 4.0), daily limit | **Used** |
| National Weather Service | Nearest station, warnings | Free, no key | **Used** |
| Current fire outlines and starts (WFIGS) | Fires burning now, and past outlines | Free, no login. No licence stated | Next for "fires burning now" |
| NASA FIRMS | Satellite fire spots, sharper than GOES, a few times a day | Free, needs a key by e-mail | Good; the key must stay out of the web page, so a small job |
| NASA FEDS | A fire's outline every 12 hours, western US 2018 to 2021 and 2025 on | Free, no key. No licence stated | Good for more replays |
| FEMS | Fire weather stations: dead and live moisture, fire danger | Free. Recent weeks said to be open; older needs an account | Good, not yet tried |
| Globe-LFMC 2.0 | Hand-cut live moisture samples worldwide | Free (CC0) | Good for checking the time-of-year curve, not yet fetched |
| Synoptic (MesoWest) | Every nearby weather station | Its free open access is for US universities only | **Not usable** |

A key can't go in a public web page. A free GitHub job could fetch those on a schedule instead.

## Order

1. Score the simulation on several real fires with nothing changed ([replays/README.md](../replays/README.md)). **Done.**
2. Fix what the scores say is wrong, using only the fires marked for tuning. **Done once.**
3. Test on the fires kept aside. **Done once.** They can't be used for another blind test, so new changes need new fires.
4. Add live data and settings, starting with what moved the scores most. **Live 3 km wind and every setting are in the app.**
