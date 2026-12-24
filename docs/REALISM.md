# Making the fires more real

What the fire runs on today, and the free data that would make it closer to a real one. Checked 22 December 2026.
"Tried" means it was read from a script here; the rest is from each source's own pages.

| Input | Today | You can change it | What would be more real |
| --- | --- | --- | --- |
| Wind | Live: every 3 km and hourly from NOAA HRRR. Past days and forecasts past 17 hours: one hourly value (Open-Meteo). Then bent around the terrain | Speed, gusts, direction | NOAA HRRR: a value every 3 km, every hour, live, 18 to 48 hours ahead and back to 2016. **In the app for live weather.** NOAA RTMA: the last hour's wind blended with weather stations, every 15 minutes and 2.5 km. Tried on old fires (URMA, its archive twin): no better than HRRR there |
| Gusts | Random, once a minute, between the mean and the forecast gust | Top gust | Station readings nearby |
| Temperature, humidity, sun, rain, snow | One hourly value for the whole map | Temperature and humidity | HRRR, as above, and by height: it's cooler and damper up high |
| Dead twigs and grass | Worked out from three weeks of weather, by slope and shade | Drier or wetter | Fire weather stations' own figures (FEMS) |
| Green plants | By time of year, from 9,741 cut samples; grass cures early in a dry spell | Sliders | This year's own dryness: how green the ground is by satellite (Sentinel-2, tried) |
| Fuel type | LANDFIRE 2025 sharpened with 2020 lidar | Thinning and clearing only | LANDFIRE's 2026 seasonal fuels for the Great Basin and Southwest: spring and summer versions, fetched for the 12 km map, 3 MB each |
| Trees | Lidar 2020, LANDFIRE crown fuel | Thinning only | Newer lidar when it's flown |
| Embers | This project's estimate, turned down on three real fires | How many, how far, on or off | Scoring against real spot fires |
| Fires burning now | Not used | Tap to start one | NOAA GOES: every 5 minutes, 2 km (tried; a browser can't read it directly). NASA FIRMS: sharper, a few times a day, free key. Agency fire outlines |
| Lightning | Not used | Tap to start one | GOES lightning mapper, free |
| Firefighting | Engines, hand crews, bulldozers and aircraft build a line around the fire at published rates | Who comes, when, and how fast they work | Burnouts, retardant that wears off, crews guarding homes, night shifts |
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
| Fire outlines and starts (WFIGS) | Every reported fire: where, when, how big, its outline; also fires burning now | Free, no login. No licence stated | **Used** for old fires. Next for "fires burning now" |
| Incident status reports (SIT-209) | Who fought a big fire and how big it was, a few times a day: engines, crews, bulldozers, aircraft, percent contained. 1999 to 2025 | Free, no login. No licence stated | **Used** for old fires. A Microsoft Access file a year; 2019's has no crew counts |
| Iowa Environmental Mesonet | Past readings from Utah's highway, airport and fire weather stations | Free, no key, "any lawful purpose" | Tried: pulling the wind toward nearby stations didn't make the fires better |
| NASA FIRMS | Satellite fire spots, sharper than GOES, a few times a day | Free, needs a key by e-mail | Good; the key must stay out of the web page, so a small job |
| NASA FEDS | A fire's outline every 12 hours, western US 2018 to 2021 and 2025 on | Free, no key. No licence stated | Tried: its server fails for most years here |
| FEMS | Fire weather stations: dead and live moisture, fire danger | Free. Recent weeks said to be open; older needs an account | Good, not yet tried |
| Globe-LFMC 2.0 | Hand-cut live moisture samples worldwide, 9,741 near here | Free (CC0) | **Used** for the time-of-year curve |
| Synoptic (MesoWest) | Every nearby weather station | Its free open access is for US universities only | **Not usable** |

A key can't go in a public web page. A free GitHub job could fetch those on a schedule instead.

## Order

1. Score the simulation on several real fires with nothing changed ([replays/README.md](../replays/README.md)). **Done.**
2. Fix what the scores say is wrong, using only the fires marked for tuning. **Done twice.**
3. Test on the fires kept aside. **Done three times, on new fires each time.** All 42 have now been seen, so the next change needs new ones. With real crews in, the average miss in final size fell from 11 to 4.5 times. Next to fix: the first hour, where some fires that really got away are caught here at a few acres, and grass fires that still grow too fast.
4. Add live data and settings, starting with what moved the scores most. **Live 3 km wind and every setting are in the app.**
