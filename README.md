# canyon-sim

A real canyon in your browser, to look around in, drive through and find animals in, under the weather it's having right now. It's
Tollgate Canyon, near Park City, Utah, in 3D from lidar, aerial photos and other public map data: every tree and roof the lidar saw
from past Lewis Peak down to I-80 and beyond, and the real mountains around it.

**[Open it](https://chasechipres.github.io/canyon-sim/).**

![The first screen: the canyon with a pin on Lewis Peak, the weather there now, and two buttons, to drive and to find animals](docs/screenshots/first-screen.webp)

| Snow | Rain |
| --- | --- |
| ![Snow falling on evergreens and bare oaks and aspens](docs/screenshots/snow.webp) | ![Rain over the canyon under a grey sky](docs/screenshots/rain.webp) |

| Lewis Peak | Toward I-80 |
| --- | --- |
| ![The radio towers and their sheds on top of Lewis Peak](docs/screenshots/lewis-peak.webp) | ![Fields and homes on the way to I-80](docs/screenshots/i80.webp) |

- **[The weather](#the-weather)** is the canyon's own, now, or any kind you pick.
- **[A car and animals](#a-car-and-animals)** to explore with.
- **[The map](#the-map)** is measured. [What's a guess](#measured-and-guessed) is listed.

It's for looking around, **not for deciding anything**: check a real forecast before you go up there.

## Run it

You need Node 22.18 or newer. The map is too big for git, so it's on this repository's releases.

```bash
npm install
npm run map        # downloads the map into public/data/
npm run dev        # then open http://127.0.0.1:5173
```

| Command | What it does |
| --- | --- |
| `npm test`, `npm run typecheck` | Check the code and the map |
| `npm run map` | Download the map that goes with this version of the code |
| `npm run data:check` | Compare the map with its sources |
| `npm run opening` | Draw the loading screen's lines again, after changing the map or the opening view |
| `npm run build`, `npm run budget` | Build the site and check how much it downloads |
| `npm run speed`, or `?speed` in the address | [Find out what's slow](#what-makes-it-slow) on this device |
| `npm run screenshots` | Take pictures of every screen in a real browser |
| `npm run site`, `WHICH=site npm run demo:check` | Build [the live site](#the-live-site-and-the-demo) and check it in a real browser |
| `npm run demo`, `npm run demo:check` | The same for the small demo |
| `npm run webgpu`, `npm run webgpu:ahead`, `npm run webgpu:check` | Run [the WebGPU version](#the-webgpu-version), make its shaders ahead of time, and check its build |
| `BROWSER=webkit node scripts/memory-check.mjs` | Fly over the canyon at a phone's size and add up what the page holds in memory |
| `node scripts/film-check.mjs` | Check the film look's switch in a real browser, and time it against the plain look |

## Exploring

You arrive with the canyon, its name and [its weather](#the-weather), and two buttons for [a car and animals](#a-car-and-animals). A tap
does nothing, except on a pin.

- **Moving around by touch** works like Google Earth. The ground stays under your fingers, on slopes too.
  - One finger moves, and a flick carries on.
  - Pinch to zoom toward the spot between your fingers, and twist to turn around it.
  - Slide two fingers up together to look toward the horizon, or down to look from above.
  - Double tap to zoom in. Or keep the second tap held and slide: down zooms in, up zooms out.
- **With a mouse, a trackpad or the keyboard**, dragging moves the ground like in Google Earth. Turning goes the way most 3D maps and games do: right to
  look right, up to look up, on the map and in the car.

  | To | Mouse or trackpad | Keys |
  | --- | --- | --- |
  | Move | Drag | Arrows, or W A S D |
  | Zoom toward the pointer | Scroll or pinch | Page Up, Page Down, `+`, `-` |
  | Turn and tilt | Drag with the right button (or the middle one, or hold Shift) | Q and E, or Shift and arrows |
  | Look around from one spot | Ctrl and drag | |
  | Come closer, or go back | Double-click, or double-click with the right button | |
  | North up, straight down, the whole canyon | | N, U, R |

- **Angles:** the view looks down more steeply from further away and flatter again as you come closer, but straight down stays straight down.
  Low over the ground it can look up at the hills. Flying to a place goes up and over what's in between, and stops where no hill hides it.
- **Left alone**, the view sways slowly around what's in the middle, and stops the moment you move it. After a minute without a touch it sways again, around whatever you left it looking at.
  Not if your device is set to reduce motion.
- **Pins** mark Lewis Peak, over the highest ground the lidar has there and above its towers, Elk Road, on the road itself, and Tollgate Entrance, where the canyon's road leaves I-80. Tap one, or press Enter on it, to fly there. They stay the same
  small size near and far, a drag can start on one, and one goes away while a hill hides its place. In the car they only show the way, and with animals there are none. They're words on
  the page (`src/app/pins.ts`), so they add nothing to what's drawn and take about 0.01 ms of the page's time a picture. To add a place, give `PLACES` its name and metres.
- **How far you can go:** about 4 by 7.5 miles, the canyon and its roads with all three pins and about a mile past Lewis Peak and Tollgate Entrance ([the picture](#the-map)). Past that the view gives less and less,
  like a rubber band, up to about 350 m, and eases back when you let go. From above, it stops about where homes stop reading. The line is in
  `src/map/around.ts`, for everything that moves. By eye.
- **The round button** at the top right is for the picture: the whole canyon at once, [the film look](#the-film-look), detailed or
  simple trees and homes, and where the map comes from.

### A car and animals

**Drive** puts you in a car at the bottom of Tollgate Canyon Road, facing up the canyon, or at any pin. **Find animals** lists thirteen kinds that live here, with how often people have
really recorded each on this map, and takes you to the one you pick. Nothing of them is fetched until it's wanted: the
car when you get in (about 360 KB), and each kind of animal when one is close enough to see (110 to 160 KB a kind).

![The car on Tollgate Canyon Road](docs/screenshots/drive.webp)

- **Driving:** arrow keys or W A S D, and Esc to get out. On a phone, slide your left thumb to steer and hold Go. Drag the view to look around, and it comes back behind the car once you let go.
- **Where it starts:** at Tollgate Entrance, the bottom of the canyon. "Start elsewhere" lists every pin on the map, and goes away once you drive off. Or tap a pin
  first, and the button says "Drive from here". It starts on the road nearest to the pin, or further along Elk Road for that one, or 40 m down the track on Lewis Peak, clear of the towers. If you get out and are still looking at the car, Drive puts you back in it where it stands.
- **Off the road:** you can leave it anywhere, at up to about 27 mph. Tree trunks, ponds and radio towers stop you, streams slow you down, and a slope of about 40 degrees is too steep to climb.
  The car stays 8 m from buildings, because they're people's homes. Backing up always gets you out, and "Back on the road" puts you on the nearest one.
- **How far you can go:** everything within 2.7 km of a line up the canyon (`src/map/around.ts`). The car loses its go bit by bit before that, and turning round gives it back.
- **Drive for me** lets the car drive while you look around. It heads for the nearest animals that can be seen from a road, by the shortest way and never by highway, slows down beside
  them and turns the view to them. "I'll drive", or the keys for Go and Brake, gives it back.
- Animals within about 150 m that no tree or hill hides are pointed out as you come up to them, whoever is driving, with the side to look to. **Look** leaves the car standing and takes
  you up to them, and "Back to the car" or Esc drives on. They're the same made-up ones in likely places, and the app says so.

  ![Being driven past a herd of elk, and a closer look at them](docs/screenshots/look.webp)

- The camera swings a little round a tree that would stand between it and the car, toward the open side, and comes closer where that isn't enough. Leaves right over the road can still brush past.
- **From about sunset** the car has headlights, and up close to animals there's a soft flashlight. They light what they point at, but cast no shadows.
  In falling snow, rain or fog the headlights' beams show in the air too (`src/scene/beam.ts`), with the flakes ahead of the car lit up. In clear air there's nothing to see, and nothing is drawn.
  Its tail lamps glow too, brighter when you brake.
  Animals take the same light as the ground they stand on: a lamp doesn't make them glow, and snow lights them from below.
- The roads are the map's, with their real bends and slopes. The car goes only where you steer it. It eases off before a sharp
  one, and grips less on dirt. How it drives is by feel, not a model of a real car.
- Driving for you, it keeps to roads, and turns round where one ends. Driveways don't count, so it never goes up to a home.
- The two buttons come with the page, so they're there from the first look however slow the rest is. You can drive before the detailed trees have come.

**What's recorded, and what's made up.** The numbers in the list are real sightings. The animals you see are not: they're made up and stand in likely
places, and the app says so each time it takes you to one.

- **Recorded:** `data/wildlife.json`, made by `scripts/wildlife.py`, counts what people have recorded on the detailed map since 2000. Most people look elsewhere, so it's few.
  - Mammals, 43 records of the seven kinds here, from [iNaturalist](https://doi.org/10.15468/ab3s5x), research grade, by way of
    [GBIF](https://www.gbif.org)'s copy of December 1, 2026. Each record is CC0, CC BY or CC BY-NC by its observer. Moose lead with 16, then mule deer (12) and elk (11). There's no red fox yet, so
    the list says "Lives nearby": the cameras below saw them a few miles off.
  - Birds, from the [eBird Observation Dataset](https://doi.org/10.15468/aomfnb) of the Cornell Lab of Ornithology (CC BY 4.0) and iNaturalist, counted by GBIF on
    December 27, 2026: 338 records of the six kinds here.
  - Only counts are kept: by month, and for the commoner mammals by square kilometre, which is how the app knows how far the nearest one was. No
    names, no photos, no exact places. Bears and mountain lions are never placed at all, and records whose place was blurred are only counted.
- **When they're here** comes from the same kind of records on 27 by 18 km around, 182,414 of birds, as the map alone has too few to tell the seasons by. Cranes are here from mid February to October, turkey vultures from March to early October, and bald eagles
  from late August to early June. For each month it's the share of all bird records that are of that kind, so a month with more birders doesn't count for more. Bears are in their dens
  from about November to April, by Utah's [black bear plan](https://wildlife.utah.gov/pdf/bears/black_bear_plan_2023-35.pdf). Red foxes and mountain lions come out toward dark. Birds don't fly by night.
- **Where they stand** is worked out in `src/explore/habitat.ts` from the plants, the slope and the water, away from roads and homes: elk on high meadows in
  summer and lower down in winter, deer in brush, moose by streams, cranes in wet meadows, foxes along the edge of the trees, mountain lions on steep ground. It goes by Utah's plans for
  [elk](https://wildlife.utah.gov/pdf/bg/plans/elk_05.pdf) and [mule deer](https://wildlife.utah.gov/pdf/bg/plans/deer_05_2023.pdf) in the East Canyon unit and for
  [moose](https://wildlife.utah.gov/pdf/bg/moose_plan.pdf), and the National Park Service's pages for Yellowstone.
- **How many:** as many elk and deer as the agency counts on average (2,900 elk in 2023 and 2,700 deer in 2024, over the unit), and bears as few as were counted elsewhere in
  northern Utah, 0.03 to the square mile. There's always one bear, one golden eagle and one pair or so of cranes inside the line you can go to, in season, so that
  each kind can be found. No count was found for the others: those numbers, herd sizes and everything they do are guesses.
- **Around noon** up to half of the deer and elk lie down, and they keep nearer the shade. How many is an estimate. That they move more by night comes from four years of cameras on the
  [wildlife bridge over I-80](https://rosap.ntl.bts.gov/view/dot/94307) at Parleys Summit, a few miles southwest of this map (Utah DOT and Utah State University, May 2020 to September 2024): over
  3,600 mule deer, about 500 coyotes and 150 moose, and a few bears, mountain lions, bobcats, foxes and elk. 57% of the deer came by night.
- They graze, wander, look up when you come near, and move off if you come too close, but not in the first moments after you pick them. They never go on a road, so the car can't hit one.
- **Birds** circle, climb and glide on to the next place, over the real slopes. Pick one and you fly along with it. Drag to look around, scroll or pinch to
  go closer. From behind and a little above, so its back, head and tail show. How they fly is by feel.
- **Next** takes you on to another kind in another place, for as long as you like. It goes round the kinds that are out at this date and hour before it repeats one, takes a bird
  only now and then, and doesn't go back to a herd you've been to until you've been to them all. Done or Esc brings the first screen back.

  ![Flying along with a golden eagle](docs/screenshots/eagle.webp)

  ![A made-up herd of elk on a meadow](docs/screenshots/elk.webp)

- Antlers grow and drop with the date, by the National Park Service's months for [elk](https://www.nps.gov/yell/learn/nature/elk.htm),
  [mule deer](https://www.nps.gov/yell/learn/nature/mule-deer.htm) and [moose](https://www.nps.gov/yell/learn/nature/moose.htm) in Yellowstone.
- **Up close** you stand by one of a herd, 4 to 8 m off, with the others behind it. If a tree turns out to be in the way, the view goes round it. Their feet are on the
  ground as it's drawn, which on a phone can be half a metre off the measured one.
- The shapes, coats and feathers are made by [models/car.py and models/animals.py](models/), from nothing but code and published sizes: each hair and
  feather is drawn, then flattened into two pictures a kind, so an animal is 4,400 to 6,400 triangles close by and 500 to 700 further off. The car is no real make.
- **The car** (`src/explore/carShape.ts`, `carPaint.ts`) is an off-road wagon made up for this: panels with gaps between them, seats to see through clear windows, a spare wheel, and a
  rack with a case and boards for digging out. About 48,000 triangles with all five wheels. Its paint mirrors the sky, a line of hills and the road, which are made up from the light there is,
  as no picture is taken of what's really around it. Dust gathers low on it on dirt and off the road, and snow settles on it while it lies on the branches.
- **What the wheels throw** goes by the ground: brown dust on dirt, and on a snowy road, paved or not, a fine white spray with small clods in it, lit by the light there is: where a hill hides the sun, only the sky's. Off the road and in bends there's more
  of it. On the interstate and US 40, plowed to the asphalt, there's none. It's at most 200 dots, used over and over. How much and how high is by eye.
- **The car's shadow** falls the way the sun or moon stands and follows the ground. It's worked out from three boxes the size of the car, so it's soft and plain, and it takes only the light that's
  still there: under a tree or a cloud there's no second shadow. It doesn't fall on trees, animals or the car itself, and a low sun's stops a few metres off. Once the lamps are on it's lighter.
- **What the car costs** (December 27, 2026, software drawing with no graphics card, where shapes cost far more than on one): the whole picture from the driving view at a phone's size took the
  same time as with the plainer car before it, within how much runs differ. On an empty plain, so with nothing else to draw, the car took 80 ms where the old one took 28. Getting in took 0.22 to 0.25 s
  against 0.18 to 0.22.
- `src/explore/open.ts` is the way in: `main.ts` gives it a row for its buttons and calls `tick` every picture.

## The weather

The button under the name says what it's like there: "27°F, light snow". The sky, the light, the wind in the trees and what falls are
that weather's, and the sun is where it is now, so **at night it's dark**, with enough moonlight to make out the hills,
the road and the animals. A tap opens a small menu:

- **Right now**, what it starts with.
- **Pick your own:** clear, some clouds, valley fog, rain, a thunderstorm or snow. Two sliders then set the time of day and the time of year.
  Picked at night, it starts at 3 PM, so there's something to see.

**Where the real weather comes from.** Your browser asks [Open-Meteo](https://open-meteo.com/) (free, no key, CC BY 4.0) when the page opens
and every half hour after: the past day and the next two, hour by hour. It's a forecast model's weather for the middle of the canyon, not a weather station's. The
request names that one spot, the same for everyone, and nothing about you or where you're looking. Like any website, Open-Meteo sees your
internet address. It's the only thing the page asks another site for. If it can't be had, the page says so, shows a clear day and tries again after a minute.

**What you see, and what it's from** (`src/weather/`, `src/scene/air.ts`, `falling.ts`, `sky.ts`):

| | From the forecast | Estimate, by eye |
| --- | --- | --- |
| Clouds | How much sky they cover: low, middle and high | Their shapes and where they are; high cloud counts for a third, as the sun shines through |
| Light | The sun's place. Less sun and more grey the more it's covered | How dark rain and storm clouds are. At night there's always a high full moon, far brighter than a real one, clouds or not |
| Rain | How hard. Drops fall at 8 m/s and slant with the wind | How many are drawn, and how fast the ground gets wet and dries |
| Snow | How hard, and how deep it lies. Flakes fall at about 1 m/s | Drifts, plowed roads, and where it melts or blows away first: see below |
| Wind | Speed, gusts and direction: clouds drift, trees lean and rock, grass bends | How far they bend and how gusts come and go |
| Haze and fog | How far you can see | Fog lies in the valley floors and thins out 100 m up |
| Thunderstorm | When there is one | Soft flashes at least 8 seconds apart, and none if your device is set to reduce motion |

- **Leaves and snow go with the date.** Aspen, oak and maple are bare from November to May. In weather you picked, the snow on the ground is what's usual for that day: the
  middle of 1991 to 2020 at [Parleys Summit](https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=684) (SNOTEL 684, 7,590 ft), measured by the Natural Resources
  Conservation Service. The canyon is lower, so in spring it's bare a few weeks before the station; how many is an estimate.
- **Snow up close** (`src/scene/snow.ts`, `banks.ts`, `twigs.ts`): it drifts across the wind, thins out on steep slopes and ones that face south or west, and lets through the
  brush the photo shows. Roads are packed white from edge to edge, with fine treads and grooves along them, as a road district in the county
  [says of its own](https://www.timberlinessdut.gov/winter-road-realities). A plowed bank is cut along each edge, uneven, broken here and there and with lumps
  thrown beside it, and red-banded marker poles stand beside the wider roads. Only the
  interstate and US 40 are plowed to wet asphalt. Bare trees are drawn with their twigs, and evergreens stay dark green under a little snow. The shapes of drifts, treads, banks,
  poles and twigs are by eye.
- **A low sun shines through thin snow:** look toward it, and the crests of plowed banks and of drifts are lit warm from behind, unless a hill or a tree keeps the sun off them. How bright is by eye. With the sun higher
  than about 30 degrees it's gone.
- Snow you picked covers the ground in about a minute, far faster than real snow.
- The amounts for each kind are in `src/weather/kinds.ts`. Light, moderate and heavy rain are the National Weather Service's words for how hard it falls.
- `src/app/skies.ts` is the button, the menu and the clock. To change how weather is drawn, start at `drawn` in `src/weather/weather.ts`.
- The small demo asks no other site for anything, so there you only pick.

**What it costs to draw.** Clouds' shadows, mist and wind are worked out at the corners of shapes and not at every pixel, and rain or snow is one more thing to draw. Timed at a
phone's size on a computer with no graphics card, so only the differences mean something: every kind is within 7% of a clear day from the first view and within 3% down among the trees, which is
about as much as two runs differ. A clear day takes 5 to 9% less time than the version before, which drew the ground ready to burn. On an iPhone, a thunderstorm and falling snow each added less than 1 ms a picture, too little to tell from none.
Driving through snow, timed the same way, takes within 4% of what it takes in summer: under full snow the ground skips the close-up surfaces it hides.
What the wheels throw, the beams and the glow were timed the same way beside the version before, the first two on and off too, at a phone's and a computer's size, in WebGL and in WebGPU. On a phone each adds 0.5 to 2% where it shows, and the worst case, a night drive in
falling snow with everything on, takes 4 to 5% longer than before. At a computer's size, where the film look takes most of the time, nothing was more than 2%. The page itself spends under 0.01 ms a picture on what the wheels throw.

## The live site and the demo

[The live site](https://chasechipres.github.io/canyon-sim/) is this app with the whole map, for a phone or a computer. It asks
no other site for anything but [the weather](#the-weather). The small demo leaves that out.

```bash
npm run map && npm run site     # the live site, in dist-site/
npm run map && npm run demo     # the small demo, in dist-demo/; needs python3 with pillow 11.3 or newer
```

- The live site is about 250 MB of the 1 GB GitHub Pages takes, in some 5,200 files, and nobody downloads it all: ground, photos, trees
  and homes come in tiles as they come into view. Behind you the ground stays coarse, with no trees or homes, until you turn. Arriving
  downloads about 14 MB on a phone and 16 on a computer, and more as you look around. `npm run demo:check` says
  how much, and fails over 32 MB of files on a phone or 40 on a computer.
- **The small demo** is for places that can't take thousands of files. `scripts/demo_map.py` cuts the map down: coarse ground and
  photos everywhere, the finest only near where it begins, and trees as far as they show. It packs them into about 170
  files, which `src/map/files.ts` takes apart. It's about 90 MB, and a visit downloads about 31 MB, less where the host
  squeezes JSON.
- `npm run demo:check` also moves around with one and two fingers on the phone's screen (`src/scene/touch.ts`), and with a mouse and
  the keys on the computer's (`src/scene/mouse.ts`). Chrome gets real touches; in Safari's engine all but the taps are made up by the page. It starts on the
  first screen, tries every kind of weather, an hour and a day, drives, and finds animals. The weather service's answer is a made-up one, so the check doesn't depend on it.
- `src/app/explore.ts` has the first look. To change it, change `ONLY` in `scripts/demo_map.py` too, for the small demo.
- The **pages** workflow builds the live site, checks it in Chrome and in Safari's engine, and puts it on GitHub Pages with every
  push to `main`, once Pages is turned on (Settings > Pages > Source: GitHub Actions). It builds and checks the small demo too. Pages is free only for public repositories.

## The view

- The ground is the lidar surface with the 2024 aerial photo on it. Up close, the trees, shadows and roofs in the photo
  are painted over with the ground colour around them, because the real ones stand there in 3D. Hidden
  road is filled in from the road.
- All 3,583,759 trees stand where the lidar found them, at their measured height. Near you each is a full shape; further
  off it's a lit picture of that shape. Sagebrush, shrubs and grass appear close to the ground, and bend with the wind.
- **Detail:** trees, brush, homes and the ground close by are models and surfaces made in Blender ([models/](models/)),
  4.5 MB on a computer and 3 on a phone, which gets the plants' pictures at half the size. Leaves, bark, siding, windows, doors, decks, stones and blades of grass are all a
  guess laid on what was measured; the photo still sets the ground's colour. "Detailed trees and homes", or `?detail=simple`,
  shows simpler shapes instead, and slow devices drop to those by themselves.
- **Grass** (`src/scene/turf.ts`): with detail on, single blades in bunches fill the ground between the plants, up to 58 m around you, or 30 m on a phone. The
  photo leads: thick where it shows grass, thin on pale or red soil, none on rock or pavement. None grows on the map's roads, in homes
  or in ponds. Blades take the ground's colour at their foot, turn to straw or green toward the tip, and only the tallest show
  through snow. They get fewer and wider with distance, and shrink away before they end. The graphics card places them, so the page
  only looks up each new 4 m square once. By eye: heights, how thick, and which colours count as soil.
- **The radio towers on Lewis Peak**, all eight, stand where the lidar found them and as tall as it measured: 14 to 61 m, two of them near 60. The FCC licence of
  AT&T fits one of those and an older one of T-Mobile's the other, by place and height, and the licences say which way some dishes point. How the steel is braced and what
  the antennas look like are by eye. They have no red lights: all stay under the 200 ft (61 m) from which the
  [FAA](https://www.faa.gov/faq/what-are-requirements-aircraft-warning-lights-tall-structures) generally wants them, and nothing was found that says they have any. The sheds by them are plain, with no
  windows; six that no building map has come from the lidar too. From kilometres away they stay thin lines on the ridge, because the legs are drawn at least about a pixel wide
  (`src/scene/masts.ts`). It's all one thing to draw, about 7,900 triangles, fetched after the first view.
- 5,206 of 6,826 buildings have their real roof: every face at its measured height and slope, in its colour in the photo.
  Another 394 have a plain shape fitted to the lidar.
- The sun is where it would be at that hour. Grass greens in May and leaves turn in September.
- **Loading:** the map is in tiles that load as you zoom, finest near the camera and in view. There's something to look at after
  about 0.7 MB. The whole map is 237 MB, but nobody loads it all.
  Everything the first view needs is asked for at once. What it doesn't, like the car and the animals, comes later.
  The drawing code for near trees, brush, house parts, the car and animals is made ahead of time and beside the page
  (`src/scene/ready.ts`), so the first ones don't stop the picture.
  Until everything for the first view is here and pictures keep coming quickly, a drawing of that view is up: the canyon's height lines, every
  15 m close by and every 30 or 60 further back, and its ridges (`src/app/arriving.ts`). The lines light up from the bottom as files come, and then the real view fades in right under them.
  The drawing is made from the same map and the same spot (`scripts/opening.ts`), and comes inside the page, 14 KB of it, so it's there from the first moment.
  Until then nothing can be moved or pressed, and loading comes before drawing (`rush` in `src/scene/share.ts`), so
  it's over sooner. If a file fails, it opens as soon as the rest is here; if nothing new comes for 10 seconds, or after 40 in all, it opens
  and says what's missing. How to move is said after that.
  `npm run budget` fails the build if any of that grows. Slow devices drop to a softer picture, and go back to a sharp one once they keep up.
- Phones and computers with few cores get simpler shapes and load less, but the same sharp screen; the picture softens by
  itself if drawing falls behind, and sharpens again after 10 seconds or more of keeping up. Behind is under 25 pictures a second, or under 48 on a
  screen so fine that a little softness hardly shows, like a phone's or a 4K one. If that doesn't make it quicker, it's undone (`src/scene/pace.ts`). `?quality=low` or `?quality=high` picks one.
- **With no graphics card**, or in a browser that doesn't use it, the processor draws. The site notices by the name of what draws (`soft` in `src/scene/pace.ts`), starts with
  the simple shapes, the plain look and half the sharpness, and says that turning on hardware acceleration may help. Moving is still slow. On a GitHub machine with 4 cores
  and no card (Chrome, 1440 by 900, December 27, 2026) it opens after 14 s instead of 52, and a picture takes about 1.2 s instead of 7 to 10. The loading screen doesn't wait for quick pictures there. Browsers that won't draw 3D without a card
  say so instead. `?quality=high` turns this off.
- **Shadows** are a second drawing of the whole scene, so they're only drawn anew when something that casts one has changed or come
  into their reach. New ones that come close together share a drawing (`src/scene/due.ts`), and what's too small to show in one is left out of it.
- **Nothing long at once:** homes go up a few at a time, and what's laid out around the camera takes turns if it would hold up a picture
  for more than 4 ms (`src/scene/share.ts`). No more than about 8 ms of such work goes between two pictures. The detailed trees' pictures and drawing code
  are made while the simple ones are still shown. Of what's drawn many times over, only what's in use is sent to the graphics card.
- **What those two saved** (December 27, 2026, before and after on the same computer, which has no graphics card): the longest stop when getting in the car
  went from 0.27 s to 0.07, and flying to a herd from 0.55 s to 0.07. At a phone's size they went from 0.43 s to 0.07 and from 0.12 s to 0.05, and a flight
  draws a tenth of the shadows it did. None of it has been timed on a real phone or graphics card yet.
- **What sharing out the rest saved** (December 31, 2026, one run each of the same flight and drive, before and after, on a computer with no graphics card and with the drawing itself left out, so this is
  only the page's own work): the picture of the snowy roads, snow banks, road surfaces and the parts on homes are now worked out over several pictures too. Of about
  1,650 pictures at a computer's size, 111 kept the page busy for over 16.7 ms, down from 196, and none for over 50, down from 17. The longest took 49 ms, down from 104.
  At a phone's size, of about 1,750, it was 11, down from 53, and none, down from 12, and the longest took 32 ms, down from 101. How that feels on a real computer or phone hasn't been measured.
- **If the browser takes the graphics card away**, which it may do after a driver crash or when memory runs out, the page opens again by itself, from the opening view (`src/app/lost.ts`).
  If that happens twice within a minute it stops, and says to reload the page. It used to stay dark.
- When a finer piece of ground arrives, only the homes, brush and roadsides on it are laid out again, a few milliseconds
  in each picture.
- The brush and grass around you are worked out in squares of 12.5 m, once, and kept while they're near. So is the picture of roads and shade under
  the ground's detail: only its new edge is drawn. In a 20-second drive on a computer without a graphics card, the page's own work
  went over 8 ms 24 times, down from 69, for the same plants. How that feels on a real computer or phone hasn't been measured.
- **What the blades of grass cost** on a phone's picture, December 26, 2026: about 80,000 more triangles, on top of 430,000 to 590,000, and 0.2 ms of the page's
  time a picture while driving. Drawn on a computer without a graphics card, a picture took 4 to 7% longer. They haven't been timed on a real phone or
  graphics card. If drawing falls behind, they go with the other detail.
- Everything is drawn from near to far, the sky last, so what a hill or a tree hides costs next to nothing.
- **Memory:** photos stay unpacked only on the graphics card, and the page unpacks the few it plants by, up to 20 at a time.
  A phone closes a page that holds too much.
  A shadow picture keeps no colours, only distances: that saved 113 MB of about 870 on the card at a computer's size, counted from what the page asks for (December 31, 2026).
  In five minutes of flying, driving and visiting animals there, what the page holds levels off.
- **On a screen sharper than 4K**, like a 5K one, the picture has as many dots as a 4K screen and is stretched a little (`DOTS` in `src/scene/view.ts`). With all of a 5K screen's dots the film look and the canyon
  took 2.2 GB of the graphics card before anyone moved. Now it's 1.5, the same as on a 4K screen (December 31, 2026, counted from what the page asks for, not timed on a graphics card).
- **Limits:** however thick the woods, trees close by stop at 2.1 million triangles, or 300,000 on phones, nearest first;
  the rest are flat pictures. Phones also get smaller leaf pictures, 14 homes with all their parts instead of 80, and
  one layer of ground instead of two.
- **On an iPhone** (December 26, 2026, the small demo's map, the plain look), a picture takes 5 to 7 ms standing still, and 10 to 12 when the
  shadows are drawn anew. 60 pictures a second allows 17. How many it really shows isn't known: the test ran inside another page and
  got 30, most likely because Safari holds such a page to that until someone taps it. The longest stop was 0.06 s in a flight and 0.11 s in a drive.

### From far away

From a few hundred metres up, `src/scene/afar.ts` takes over from the close-up detail, in both looks. It's light only:
the photo, the measured ground and where snow lies don't change. All of it is by eye.

- **Slopes** are lit as if they were a quarter steeper, or up to 60% with the sun high, with crisper edges. Hollows get less
  light from the sky than ridges, as on a shaded map.
- **Trees** darken with distance to about what woods are in the photo (`treeLooks.ts`).
- **The mountains around** keep their colours: past 8 km haze thickens less than half as fast as before it, in both looks (`CLEARER` in `src/scene/air.ts`).
- **Haze** in the film look is a third as thick from 700 m up as on the ground, the hills' shadows reach up to twice as far, and
  a high sun gets more contrast.
- **What it costs:** how the land bends is worked out once, as each tile of ground loads and away from the page, so a pixel only
  needs two more looks at a picture. It takes about 3 MB more on a phone. The hills' shadows are drawn anew half as often from high
  up, with about 8% more to draw each time.

### The film look

**Film look**, under the round button, turns it on and off, and your choice is remembered. It starts on, except on phones, and
`?look=film` or `?look=plain` picks one. It changes light and air only, over the whole map (`src/scene/film.ts`):

- **Sky** (`filmSky.ts`): sunlight scattered by air, dust and ozone for that hour, with as much cloud as the weather has. The
  sun, the shade and far hills take their colours from it. What the clouds look like, and where they are, is a guess.
- **Shadows** in three rings, from grass at your feet to whole hills, and leaves that don't turn white against a low sun.
- **Haze** that's thickest in the canyons, thinner by midday and from high up, and lights up where the sun reaches it. Shade in corners, a camera's exposure and colours, and a little motion blur.
- **Close to a road** (`roadside.ts`): an evened-out surface with wheel tracks, and tall dry grass along the edges. The road's
  line, width and colour are the map's; the rest is a guess.

It's one pass in place of the plain look's, so turning it off gives back exactly the picture there was. If drawing falls
behind, the app turns it off by itself before the picture gets blurry. The other look's drawing code is made ahead while the present one goes on being drawn,
on phones too. The same goes for the switch to simple trees and homes.

On a real computer (GeForce RTX 4060, Chrome, 1920 pixels wide, December 25, 2026) it added 2.0 to 3.7 ms to a picture, standing still. That was a few
versions ago, and it hasn't been timed there since. On a real phone it hasn't been timed at all: phones start with it off.

An older timing of each view, in milliseconds for the middle picture at 1600x900, in Chrome on GitHub's virtual Mac:

| | Off | On |
|---|---|---|
| Beside a road | 25.8 | 27.7 |
| In the woods | 24.2 | 28.7 |
| Whole canyon | 36.4 | 39.0 |
| Low flight up the canyon | 26.6 | 28.1 |
| Phone version, on that Mac | 18.5 | 23.4 |

### Measured, and guessed

| | Measured | A guess |
| --- | --- | --- |
| Ground | Height every 0.7 m near buildings, 1.5 m elsewhere (lidar, 2020) | Everything finer than the 0.6 m photo: grass, stones, gravel, fallen leaves |
| Homes | Outline, and for 1,262 the roof's faces, heights and colours | Walls, windows, doors, decks and overhangs; what they're built of; the other 298 roofs |
| Radio towers on Lewis Peak | Place, height and width, and where dishes and antennas stand out | Bracing, number of legs, what the antennas look like |
| Trees | Place, height and spacing | Species (from satellite, shape and infrared), leaves and branches; crown width comes from spacing |
| Brush and grass | Share of each 10 m that's covered | Where each plant stands (led by the photo) |
| Season | The photo's colours, 9 July 2024 | Every other time of year |
| Weather | A forecast model's numbers for the canyon | [How they look](#the-weather) |

`npm run data:check` compares the finished map with its sources
and writes [docs/ACCURACY.json](docs/ACCURACY.json):

| Check | Typical difference | Nine in ten within |
| --- | --- | --- |
| Drawn ground and the lidar | 4 cm | 15 cm |
| Drawn ground and USGS elevation | 22 cm | 53 cm |
| Roof faces and the lidar | 7 cm | 32 cm |
| Tree heights and the lidar | 4 cm | 7 cm |
| Photo and roof edges, sideways | 0.8 m | 4.0 m |

- The lidar and photo rows come from 8 of the map's 42 squares, on December 27, 2026.
- Of six government survey marks on the map, three agree with the ground to about half a metre, one of them on top of Lewis
  Peak. Two are off by 0.8 and 1.2 m. The last is 12 m off: it's on a rock outcrop beside the road on a steep slope, and
  its own position is only good to 10 m. The map reaches its height within 20 m of there. USGS elevation may share
  some of the same lidar, so the marks are the more independent check.

`npm run screenshots` takes pictures in a real browser, with the real weather and every kind. On GitHub, label a pull request `pictures` to run it there.
It also takes the same views (`VIEWS` in `scripts/screenshots.mjs`) at full quality, to compare one version with the
next.

## The WebGPU version

[The same app drawn with WebGPU](https://chasechipres.github.io/canyon-sim/webgpu/), the newer way for a page to use the graphics card, to see on
real devices whether it's faster. The usual version stays as it is. A small "WebGPU" beside the name says which one is open.
A browser without WebGPU gets a line saying so and a link to the usual version.

- **One app, two ways to draw.** Everything outside `src/gpu/` is shared, shaders included, so a change lands in both versions. `vite.config.ts` hands
  the WebGPU build `src/gpu/three.ts` for three.js: three.js itself, with another renderer.
- **The renderer** (`src/gpu/renderer.ts`) answers to what this app uses of three.js's `WebGLRenderer`, and says so when it's asked for
  something else. three.js has a WebGPU renderer too. It's slow with many separate things in view
  ([issue 30560](https://github.com/mrdoob/three.js/issues/30560)), and its shaders would have to be written a second time.
- **The shaders** are put into WebGPU's language by `src/gpu/glsl.ts`. So that nobody has to wait for that, `npm run webgpu:ahead` opens the
  built site once and keeps what it needed beside the page, 40 to 50 KB of it. The page has the graphics card make all of that
  while the map is still on its way (`src/gpu/ahead.ts`). A shader that isn't in there, or has changed since, is made in the page.
- **What it does differently:** the numbers of everything in a picture go to the card in one piece, things that never move share theirs, and shadows are
  distances alone. Trees close by that
  aren't in the picture are left out one by one: in the woods that's about a fifth of all triangles. New shaders are made beside the page while things keep their old look, and the last step to the screen skips smoothing edges that aren't there.
- It has no `?speed` test: that one times WebGL.
- `npm run webgpu:check` opens the built one in Chrome with software WebGPU, at a computer's size and a phone's. Run `npm run webgpu:ahead` before it.

## What makes it slow

Add `?speed` to the address, on a phone or a computer, and leave the page alone for about four minutes. The test (`src/speed/`, fetched
only then) ends with its results on one screen. It sends nothing. `npm run speed` does the same in Chrome, at a computer's size and a phone's.

- It stands in four places: the opening view, close to the ground, in the car and by a herd. In each it turns one part off at a time
  and times what's left, waiting for the graphics card to finish each picture. What a part costs is the difference.
  It does so on a clear September afternoon, whatever the real weather and hour, then says what a thunderstorm and falling snow add.
- It drives up a road, then flies one fixed route, and notes which part of the app had the page's time in each slow picture.
- Each part is written down as it ends. If a phone closes the page, opening it again says in which part and goes on with the
  next. The flight comes last, because it moves the most in and out of memory.
- `?speed=quick` only checks that it works.
- Sharpness is held still meanwhile. The app lowers it by itself when it's slow, which would hide the slow part.

## The map

![The map from above: a white line around the ground people can explore and drive, from Tollgate Entrance by I-80 past Elk Road to Lewis Peak, inside the orange box mapped in detail, with mountains on every side](docs/screenshots/top-down.webp)

You can explore and drive inside the white line. The orange box is the ground in full detail, 11 by 14 km (7 by 9 miles). For 2.8 km past it the land still has its real
trees, homes and roads on coarser ground, and the mountains go on from there to 56 km (35 miles) across, as scenery. The photo is USDA NAIP, July 2024, and the roads are © OpenStreetMap contributors. `scripts/top_down.py` draws the picture.

It's all prepared by `scripts/prep_data.py` into `public/data/`. It's made of 2.8 km squares that are built and loaded separately, so
it can grow. Every source is free, public and needs no key. [docs/SOURCES.md](docs/SOURCES.md) has every source checked, with its licence, date and coverage, and why it was used or not.

| Layer | Source | Detail |
| --- | --- | --- |
| Ground, roofs, trees, plant cover | Utah Geospatial Resource Center 2020 lidar | 0.5 m |
| Aerial photo with infrared | USDA NAIP, 9 July 2024 | 0.6 m |
| Which trees are evergreens | Sentinel-2 in late October | 10 m |
| Where aspen, maple and oak grow | LANDFIRE 2025 | 30 m |
| Lakes, ponds and wide rivers | USGS 3D Hydrography Program | outlines, at the lidar's height |
| What buildings are for | USA Structures (FEMA, Oak Ridge) | one word each |
| Buildings, roads, streams | OpenStreetMap, Overture Maps | outlines |
| The mountains around | USGS 3D Elevation Program, NAIP | 5.5 m by the map's edge to 44 m far out, photo 2.2 to 17.5 m |

- **Roofs** (`scripts/roofs.py`): flat faces are fitted to the lidar and squared up with the mapped outline. No corner may stand higher
  than the lidar beside it, which is what used to make odd spikes. Where trees or clutter hide the faces, the best of a
  few plain shapes (flat, one slope, gable, hip) is fitted to what shows. Homes built since 2020 can't be measured.
  `scripts/guesses.py` sets their heights from what the measured homes around them show, about 1 m off on homes it was tried
  on. Homes no map has yet come from `data/traced.json`, outlines traced from the 2024 photo and checked by eye.
  188 of those are on the map. [docs/GAPS.md](docs/GAPS.md) says what else
  the lidar misses.
- **Trees** (`scripts/lidar.py`) are peaks in the lidar's height above ground. An evergreen is a tall tree that's
  still green in late October satellite scenes and dark in July's infrared, or that has a spire's shape. LANDFIRE says
  where aspen and maple grow; the rest are oak. The limits are an estimate, checked against a November photo. Trees that
  were bare in 2024 and lone masts are left out. Growth since 2020 isn't in it.
- **The `plants/` files** say what grows on each 10 m: how tall, how thick, and LANDFIRE's kinds of grass, brush and woods sharpened with
  the lidar. That's where animals would be: in brush, in woods or on a meadow. They come with the animals.
- **The mountains around** (`prep_far` in `scripts/prep_data.py`) are tiles like the map's own, from the USGS's heights and the same July 2024 photo, only as fine as they're ever
  seen: `far_m` in `data/region.json` says how far out each level goes. So they're drawn by the same code as the canyon, in the same light, season and snow. They have no trees, homes
  or roads of their own beyond what the photo shows, and nobody gets closer to them than 3.4 km. Their heights are bent to the map's own over the first 500 m, where the two are 0.7 m apart as a rule, so there's no step.
- **Radio towers** are in `data/masts.json`, put together by hand from the lidar, the photo and the FCC's licences. `python3 scripts/masts.py` checks those against the lidar and lists other
  tall, narrow things that stand alone. Most of those are power poles and lone evergreens. Two more look like real towers in the photo and aren't drawn: near
  4350, 2131 (a T-Mobile licence fits it) and 5283, 2572, in metres east and north of the region's corner.

To rebuild it, or map somewhere else in the same lidar area, edit `data/region.json` (the note in it says what fits) and run:

```bash
pip install -r requirements.txt
npm run data                                        # everything; picks up where it stopped
python3 scripts/prep_data.py --squares 0-3,1-3 --again   # or just some squares, by column and row from the north-west
```

A square takes two to three minutes. Downloads are kept in `.cache/`, up to about 8 GB, oldest dropped first.

**Where the map is kept** (`scripts/map.mjs`): on a release of this repository, in five files, with their fingerprints in
`data/map.json`. `npm run map -- --pack public/data NAME` makes the files for a new one. The **data** workflow builds and
packs a map on GitHub's machines, nine at once, when started by hand or when a pull request gets the `map` label.

## Workflow

- Every change goes through a pull request and is squash-merged; merged branches are deleted automatically.
- `npm install` turns on the git hooks in `.githooks/`: no Claude attribution in commit messages, no secrets or
  map tags committed, README.md updated with every change to the app, and the typecheck and tests before every push. See
  [CONTRIBUTING.md](CONTRIBUTING.md).
- [CLAUDE.md](CLAUDE.md) has the same rules for Claude Code, plus how it should test, report progress and treat
  other agents, and [Ponytail](https://github.com/DietrichGebert/ponytail)'s rules for keeping changes small.

## The simulations that were here

Until December 2026 this also simulated wildfires, with firefighters and a replay of the 2021 Parleys Canyon Fire, and heavy rain with floods.
They're in the git history: `git checkout ab5f452` is the last version with all of them.
