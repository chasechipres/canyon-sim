# Where the map data comes from

Every source checked for the map, looked up at its owner on 2026-12-22. All are free and need no key unless it says so.
Until December 27, 2026 the map was 27 by 18 km, southwest to Summit Park and Lambs Canyon, and counts in the second table are for that. Now "the map"
is 17 by 20 km around Tollgate Canyon, Lewis Peak and I-80, the middle 11 by 14 of it in full detail, with coarser mountains around it out to 56 km across.

## Used

| What | Source | Licence | Date | Covers | Used for |
| --- | --- | --- | --- | --- | --- |
| Ground and surface heights, 0.5 m | [Utah Geospatial Resource Center lidar](https://gis.utah.gov/products/sgid/elevation/lidar/) | CC BY 4.0 | 2020 | All of it: 329 km² | Ground, roofs, trees, plant cover |
| Aerial photo, 0.6 m, with infrared | [USDA NAIP](https://planetarycomputer.microsoft.com/dataset/naip), from Microsoft's Planetary Computer | Public domain | 8 and 9 July 2024, the newest found | All of it | Ground colour, roof and tree colour, what's alive |
| Late October greenness, 10 m | [Sentinel-2](https://registry.opendata.aws/sentinel-2-l2a-cogs/), from Element 84's copy on AWS | Free with credit to Copernicus | 23 Oct 2024, 28 Oct and 2 Nov 2025 | All of it | **New.** Which tall trees stay green, so evergreens aren't drawn as aspen |
| Vegetation types, 30 m | [LANDFIRE](https://landfire.gov/) existing vegetation | Public domain | 2025 | All of it | **New.** Where aspen, maple and oak grow |
| Fuel models, 30 m: which grass, brush or woods | LANDFIRE | Public domain | 2025 | All of it | Where animals would be |
| Lakes, reservoirs and ponds | [USGS 3D Hydrography Program](https://www.usgs.gov/3d-hydrography-program) | Public domain | Older NHD shapes, republished 2023 | 89 here | **New.** Water that's drawn as water |
| What a building is for | [USA Structures](https://gis-fema.hub.arcgis.com/pages/usa-structures), FEMA and Oak Ridge | CC BY 4.0 | Undated here | 301 of the 6,826 here aren't homes | **New.** Shops and barns are no longer counted as homes |
| Buildings, roads, streams | [OpenStreetMap](https://www.openstreetmap.org/copyright) | ODbL | Live | All of it | Outlines and roads |
| More buildings | [Overture Maps](https://overturemaps.org/), which adds Microsoft's and Google's | ODbL | Release 2026-12-16 | All of it | Outlines |
| Radio towers on Lewis Peak | FCC licences, read at [Radyn](https://portal.radyn.com/license-search/locations/WPQR330) and [City-Data](https://www.city-data.com/towers/other-Coalville-Utah.html) on 27 December 2026 | Public record | WPQR330 to 2030; WQWR347 cancelled 2023; WQXX932 to 2036 | Lewis Peak | Which way dishes point and how high they hang. Places and heights come from the lidar |
| The mountains around the map, 56 km across | [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program), 10 m, and NAIP | Public domain | Heights fetched 27 December 2026; photo July 2024 | All of it | Scenery |

For the weather:

| What | Source | Licence | Covers | Used for |
| --- | --- | --- | --- | --- |
| Weather now, the past day and the next two, hourly | [Open-Meteo](https://open-meteo.com/en/docs) forecast API, which picks the best model for a place | CC BY 4.0, free without a key for non-commercial use | One spot, the middle of the canyon | The sky, light, wind, rain, snow, fog and thunder. The visitor's browser asks for it |
| Usual snow by date | [SNOTEL 684, Parleys Summit](https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=684), Natural Resources Conservation Service: median water in the snow, 1991 to 2020 | Public domain | One station at 7,590 ft, near the canyon | Snow on the ground in weather someone picks (`src/weather/kinds.ts`) |

## Checked and not used

| Source | Licence, cost | Date, coverage here | Why not |
| --- | --- | --- | --- |
| Newer lidar: Salt Lake County 2023, Forest Service 2023 | Free | Don't reach the map | Nothing here is newer than 2020 |
| Central Utah lidar 2018 | Free | A corner, 0.5% | The 2020 flight is newer and covers it |
| Hexagon and Google 15 cm photos, through UGRC | Licensed to Utah's public agencies | All | Not open to the public |
| UGRC 6 inch and 1 foot photos, 2003 to 2012 | Public domain | Mostly the Wasatch Front; no Summit County tiles found | Old, and not confirmed here |
| NAIP, September and November 2021 | Public domain | 57% and 47%, the west side | The two halves don't match in colour or season. The November photo shows bare trees, so it was used to check which trees are evergreens |
| Summit County parcels, through UGRC | Free, "as is" | 7,652 parcels, updated 2025 | Wall material, floors and floor area are empty. The year built is there, but only says why a roof couldn't be measured |
| USA Structures building heights | CC BY 4.0 | None: the field is empty here | Heights come from the lidar |
| UGRC building outlines | ODbL | 2018 | The same Microsoft outlines Overture has |
| Utah roads, UGRC | CC BY 4.0 | 2,163 pieces, current | Same roads as OpenStreetMap; surface is blank for half of them |
| USGS stream lines | Public domain | 936 | Most are dry gullies too narrow to draw |
| NLCD land cover and tree cover, 30 m | Public domain | All | Coarser than the lidar's own plant cover and LANDFIRE's types |
| TreeMap (Forest Service) | Public domain | Page wouldn't open to a script | Trees modelled from plots at 30 m; the lidar has the real ones |
| Mapillary street photos | Free, but needs a login token | Not checked | A key can't go in the app, and photos of homes raise privacy questions |
| Panoramax, KartaView street photos | Free | Panoramax: none. KartaView: its service didn't answer safely | Nothing to use |

So one thing on the wish list has **no free source here: what walls are made of**. Walls, windows and doors stay made up.

## Where the finished map is kept

The map is 237 MB. Limits are from each service's own pages on 2026-12-22.

| Place | Free limit | Fits? |
| --- | --- | --- |
| This repository's git history | GitHub asks for under 1 GB, 5 GB at most | No: every rebuild would add its full size for good |
| **GitHub releases** | Files under 2 GB each, 1,000 a release, no limit on total size or traffic; works while private | **Yes, used.** Everyone who can see the repository can fetch it with `npm run map`. A web page can't read from it directly |
| **GitHub Pages** | Site under 1 GB, about 100 GB of traffic a month; needs a public repository on the free plan | **Yes, for the public site later.** The site is built with the map inside |
| Cloudflare Pages | 20,000 files of up to 25 MB, no traffic limit; needs an account | Yes, the spare if Pages gets too small |
| Cloudflare R2 | 10 GB, 10 million reads a month; needs an account, and probably a card | Yes, but more to set up |
| Hugging Face | 100 GB private | Yes, but meant for machine learning data |
| Git LFS | 10 GB stored and 10 GB of downloads a month | No: about 16 downloads would use up the month |
| Oracle Always Free storage | 20 GB, 50,000 requests a month | No: one visitor makes hundreds |
