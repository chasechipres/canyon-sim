# Where the map data comes from

Every source checked for the map, looked up at its owner on 2026-12-22. All are free and need no key unless it says so.
"The map" means 27 by 18 km: Tollgate Canyon, Lewis Peak and I-80, and southwest to the Parleys Canyon Fire near Summit
Park and Lambs Canyon.

## Used

| What | Source | Licence | Date | Covers | Used for |
| --- | --- | --- | --- | --- | --- |
| Ground and surface heights, 0.5 m | [Utah Geospatial Resource Center lidar](https://gis.utah.gov/products/sgid/elevation/lidar/) | CC BY 4.0 | 2020 | All of it: 532 tiles, 4.8 GB each for ground and surface | Ground, roofs, trees, plant cover |
| Aerial photo, 0.6 m, with infrared | [USDA NAIP](https://planetarycomputer.microsoft.com/dataset/naip), from Microsoft's Planetary Computer | Public domain | 8 and 9 July 2024, the newest found | All of it | Ground colour, roof and tree colour, what's alive |
| Late October greenness, 10 m | [Sentinel-2](https://registry.opendata.aws/sentinel-2-l2a-cogs/), from Element 84's copy on AWS | Free with credit to Copernicus | 23 Oct 2024, 28 Oct and 2 Nov 2025 | All of it | **New.** Which tall trees stay green, so evergreens aren't drawn as aspen |
| Vegetation types, 30 m | [LANDFIRE](https://landfire.gov/) existing vegetation | Public domain | 2025 | All of it | **New.** Where aspen, maple and oak grow |
| Fuel models, canopy base height and bulk density, 30 m | LANDFIRE | Public domain | 2025 | All of it | The fire |
| Lakes, reservoirs and ponds | [USGS 3D Hydrography Program](https://www.usgs.gov/3d-hydrography-program) | Public domain | Older NHD shapes, republished 2023 | 110 here | **New.** Water that's drawn as water and doesn't burn |
| What a building is for | [USA Structures](https://gis-fema.hub.arcgis.com/pages/usa-structures), FEMA and Oak Ridge | CC BY 4.0 | Undated here | 10,078 here, 9,315 of them homes | **New.** 350 shops, schools and barns are no longer counted as homes |
| Buildings, roads, streams | [OpenStreetMap](https://www.openstreetmap.org/copyright) | ODbL | Live | 2,721 buildings here | Outlines and roads |
| More buildings | [Overture Maps](https://overturemaps.org/), which adds Microsoft's and Google's | ODbL | Release 2026-12-16 | 7,615 more here | Outlines |
| Hills around the map | USGS 3D Elevation Program, and NAIP | Public domain | Various | All of it | The view only |

For rain and floods, fetched 2026-12-24. `scripts/rain_sources.py` turns the first two into `data/atlas14.json`, `data/soil.json` and
`data/soil.png`. It reads a folder with `noaa-atlas14/mouth.csv`, `middle.csv`, `highest.csv` and
`temporal/sa_convective_{6h,12h,24h}_temporal.csv`, and `usda-soils/shapes.json` and `horizons.json`.

| What | Source | Licence | Covers | Used for |
| --- | --- | --- | --- | --- |
| Rain amounts by length and rarity | [NOAA Atlas 14](https://hdsc.nws.noaa.gov/pfds/), Volume 1 Version 5, partial duration series, in inches | Public domain | Three points: 40.77660, -111.46838 (the canyon's mouth); 40.79092, -111.49064; 40.81029, -111.51106 (its highest ground) | Storms |
| How long storms spread their rain | [NOAA Atlas 14 temporal distributions](https://hdsc.nws.noaa.gov/pfds/pfds_temporal.html), Volume 1, the files say Version 3.2, convective area | Public domain | The Southwest. The line between its two areas crosses the canyon | Storms over 6 hours |
| Soil, 1:24,000 | [USDA NRCS SSURGO](https://sdmdataaccess.sc.egov.usda.gov/), the Web Soil Survey's data | Public domain | All of it: 119 map units from the Summit, Morgan and Salt Lake surveys | How much rain soaks in |
| Flood sizes | [USGS SIR 2007-5158](https://pubs.usgs.gov/sir/2007/5158/), region 2 | Public domain | Creeks of 2 to 84 square miles | Checking |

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
| USGS stream lines | Public domain | 936 | Most are dry gullies too narrow to draw or to stop a fire |
| NLCD land cover and tree cover, 30 m | Public domain | All | Coarser than the lidar's own plant cover and LANDFIRE's types |
| TreeMap (Forest Service) | Public domain | Page wouldn't open to a script | Trees modelled from plots at 30 m; the lidar has the real ones |
| Mapillary street photos | Free, but needs a login token | Not checked | A key can't go in the app, and photos of homes raise privacy questions |
| Panoramax, KartaView street photos | Free | Panoramax: none. KartaView: its service didn't answer safely | Nothing to use |

So one thing on the wish list has **no free source here: what walls are made of**. Walls, windows and doors stay made up.

## Where the finished map is kept

The map is 456 MB. Limits are from each service's own pages on 2026-12-22.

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
