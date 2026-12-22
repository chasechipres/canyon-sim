# Making the fires more real

What the fire runs on today, and the free data that would make it closer to a real one. Checked 22 December 2026.
"Tried" means it was read from a script here; the rest is from each source's own pages.

| Input | Today | You can change it | What would be more real |
| --- | --- | --- | --- |
| Wind | One hourly value for the whole map (Open-Meteo), then bent around the terrain | Speed, gusts, direction | NOAA HRRR: a value every 3 km, every hour, live, 18 to 48 hours ahead and back to 2016. Tried: no key, and a browser can read it |
| Gusts | Random, once a minute, between the mean and the forecast gust | Top gust | Station readings nearby |
| Temperature, humidity, sun, rain, snow | One hourly value for the whole map | Temperature and humidity | HRRR, as above, and by height: it's cooler and damper up high |
| Dead twigs and grass | Worked out from three weeks of weather, by slope and shade | No | Fuel stick readings from fire weather stations |
| Green plants | Worked out from three weeks of weather. **It calls oak brush dormant in mid August**, which looks wrong | A slider | How green the ground is by satellite this week (Sentinel-2, tried), and hand-cut samples (US fuel moisture database) |
| Fuel type | LANDFIRE 2025 sharpened with 2020 lidar | Thinning and clearing only | The LANDFIRE from before each old fire. Growth and clearing since 2020 |
| Trees | Lidar 2020, LANDFIRE crown fuel | Thinning only | Newer lidar when it's flown |
| Embers | This project's estimate | On or off | Scoring against real spot fires |
| Fires burning now | Not used | Tap to start one | NOAA GOES: every 5 minutes, 2 km (tried; a browser can't read it directly). NASA FIRMS: sharper, a few times a day, free key. Agency fire outlines |
| Lightning | Not used | Tap to start one | GOES lightning mapper, free |
| Firefighting | Not modelled | Fuel breaks only | Crews, retardant and burnouts |
| The fire's own wind | Not modelled | No | Needs a much heavier model |

## Terms

- **NOAA HRRR and GOES** on Amazon's open data: public domain, no key.
- **Sentinel-2** (Copernicus): free, with credit.
- **Open-Meteo:** free without a key for non-commercial use, with a daily limit.
- **NASA FIRMS and Synoptic (weather stations):** free, but each needs a key. A key can't go in a public web page, so these
  would have to be fetched on a schedule by a small job, not by the browser.

## Order

1. Score the simulation on several real fires with nothing changed ([replays/README.md](../replays/README.md)).
2. Fix what the scores say is wrong, using only the fires marked for tuning.
3. Test on the fires kept aside.
4. Add live data and settings, starting with what moved the scores most.
