# canyon-sim

A real canyon in your browser, to explore and to run simulations on. It's Tollgate Canyon, near Park City, Utah, in 3D from
lidar, aerial photos and other public map data: every tree and roof the lidar saw, 27 by 18 km, from Lewis Peak and I-80
southwest to Summit Park, Lambs Canyon and the ground the 2021 Parleys Canyon Fire burned.

**[Open it](https://chasechipres.github.io/canyon-sim/).** It starts with nothing but the canyon. Look around, then pick something to simulate.

![The first screen: the canyon, and one button to simulate something](docs/screenshots/first-screen.webp)

| Simulation | What you can do | State |
| --- | --- | --- |
| **Wildfire** | Start one, or run a real one again. Give it real weather, send firefighters, and find out what protects homes best | Working |
| **Heavy rain and floods** | Pick how rare a storm and how long, watch the creeks rise, and see which roads go under | Working, with rough flood sizes |
| **Floods on burned ground**, **snow and avalanches**, **wind damage** | | Planned |

They all have the same two aims: to be as realistic as public data and published science allow, and to show which ways of
protecting people and homes would really help. They share the map, the weather and the way they open, one step at a time.
[Adding a simulation](#adding-a-simulation) says how.

![A fire an hour after it started in the canyon on a red flag evening](docs/screenshots/fire.webp)

| Up close | Comparing ways to protect homes |
| --- | --- |
| ![The edge of a burning hillside, with flames, smoke and embers](docs/screenshots/fire-close.webp) | ![The step that saves the most homes in this fire, and every other one beside it](docs/screenshots/compare.webp) |

![An hour's rain that comes once in 100 years: the creek near the canyon's mouth runs over two roads, with a red sign at the flooded stretch](docs/screenshots/rain.webp)

| Lewis Peak | Toward I-80 |
| --- | --- |
| ![Lewis Peak with aspen and brush on its slopes](docs/screenshots/lewis-peak.webp) | ![Fields and homes on the way to I-80](docs/screenshots/i80.webp) |

It's for learning and planning, **not a forecast**. The fire's spread formulas are published ones; some rules, listed under
[How the fire behaves](#how-the-fire-behaves), are estimates. In a real emergency, follow official orders.

## Run it

You need Node 22.18 or newer. The map is too big for git, so it's on this repository's releases.

```bash
npm install
npm run map        # downloads the map into public/data/
npm run dev        # then open http://127.0.0.1:5173
```

| Command | What it does |
| --- | --- |
| `npm test`, `npm run typecheck` | Check the code, the map and the fire model |
| `npm run map` | Download the map that goes with this version of the code |
| `npm run data:check` | Compare the map with its sources |
| `node scripts/wet_roads.ts` | Work out again which roads and homes the creeks can reach. Run it after the map changes |
| `python3 scripts/rain_sources.py FOLDER` | Turn NOAA's rain amounts and the soil survey into the rain simulation's files |
| `npm run testfires` | Light test fires and look for impossible results |
| `npm run calibrate` | Compare protection with real fires |
| `npm run replay` | Run real past fires and score the result against what burned |
| `npm run build`, `npm run budget` | Build the site and check how much it downloads |
| `npm run screenshots` | Take pictures in a real browser, of every step too |
| `npm run site`, `WHICH=site npm run demo:check` | Build [the live site](#the-live-site-and-the-demo) and check it in a real browser |
| `npm run demo`, `npm run demo:check` | The same for the small demo |
| `node scripts/webgpu-check.mjs` | Time the smoke in a real browser and take pictures of it, or check the fallback |
| `BROWSER=webkit node scripts/memory-check.mjs` | Fly over the canyon at a phone's size and add up what the page holds in memory |
| `node scripts/film-check.mjs` | Check the film look's switch in a real browser, and time it against the plain look |
| `npm run speed`, or `?speed` in the address | [Find out what's slow](#what-makes-it-slow) on this device |

## Exploring

You arrive with the canyon, its name and one big button. Over it are two small ones, for [a car and animals](#a-car-and-animals). Nothing is
burning, and a tap does nothing yet.

- **Moving around by touch** works like Google Earth. The ground stays under your fingers, on slopes too.
  - One finger moves, and a flick carries on.
  - Pinch to zoom toward the spot between your fingers, and twist to turn around it.
  - Slide two fingers up together to look toward the horizon, or down to look from above.
  - Double tap to zoom in. Or keep the second tap held and slide: down zooms in, up zooms out.
  - While a brush is on, one finger paints and two still move.
- **With a mouse, a trackpad or the keyboard** it works like Google Earth on a computer:

  | To | Mouse or trackpad | Keys |
  | --- | --- | --- |
  | Move | Drag | Arrows |
  | Zoom toward the pointer | Scroll or pinch, or drag down with the right button | Page Up, Page Down, `+`, `-` |
  | Turn and tilt | Shift and drag, or drag with the middle button. Down is toward the horizon | Shift and arrows |
  | Look around from one spot | Ctrl and drag | |
  | Come closer, or go back | Double-click, or double-click with the right button | |
  | North up, straight down, the whole canyon | | N, U, R |

- **Angles:** the view looks down more steeply from further away and flatter again as you come closer, but straight down stays straight down.
  Low over the ground it can look up at the hills. Flying to a place goes up and over what's in between, and stops where no hill hides it.
- **Left alone**, the view sways slowly around what's in the middle, and stops the moment you move it. Around a fire it also keeps the
  whole fire in sight, going back as it grows, until one of several days is wider than the furthest view. After a minute without a touch it sways again, around whatever you left it looking at.
  Not if your device is set to reduce motion.
- **How far out:** the view stops about where homes and flames stop reading, and the blurrier hills around the map stay mostly out of view. On
  the full map that's about 8 km from the ground in the middle; on the 12 km map of the small demo, 3.7 to 5.6 km. If you light a first fire from
  too far off to see its flames, the view comes closer.
- **The round button** at the top right is for the picture: the whole canyon at once, [the film look](#the-film-look), detailed or
  simple trees and homes, and where the map comes from.

### A car and animals

**Drive** puts you in a car on the road you're looking at, and **Find animals** takes you to elk, mule deer or moose. Both go away when a
simulation opens. Nothing of them is fetched until it's wanted: the car when you get in (about 250 KB), the animals when you come down near
the ground (about 500 KB).

![The car on Tollgate Canyon Road](docs/screenshots/drive.webp)

- **Driving:** arrow keys or W A S D, and Esc to get out. On a phone, slide your left thumb to steer and hold Go. Drag the view to look around.
  It starts on the road nearest to what you're looking at, or at the mouth of Tollgate Canyon from high up. "Back on the road" helps
  if you get stuck.
- The roads are the map's, with their real bends and slopes. The car follows a bend by itself if you don't steer, eases off before a sharp
  one, and grips less on dirt. How it drives is by feel, not a model of a real car.
- It keeps to roads: 6 m past the edge it runs out of room. Driveways don't count as roads, so it never goes up to a home. Where a road ends it turns round.
- **Animals:** the three big ones that live on this side of I-80, going by the
  [elk](https://wildlife.utah.gov/pdf/bg/plans/elk_05.pdf) and [mule deer](https://wildlife.utah.gov/pdf/bg/plans/deer_05_2023.pdf) plans for
  Utah's East Canyon unit and the state's [moose plan](https://wildlife.utah.gov/pdf/bg/moose_plan.pdf).
  **They're made up, not sightings.** `src/explore/habitat.ts` puts them where the plants, the slope and the water would suit, away from
  roads and homes: elk on high meadows in summer and lower down in winter, deer in brush, moose by streams.
- There are about as many as the agency counts on average (2,900 elk in 2023 and 2,700 deer in 2024, over the unit). The number of moose, the size of herds
  and everything they do are guesses.
- They graze, wander, look up when you come near, and move off if you come too close. They never go on a road, so the car can't hit one.

  ![A made-up herd of elk on a meadow](docs/screenshots/elk.webp)

- Antlers grow and drop with the date, by the National Park Service's months for [elk](https://www.nps.gov/yell/learn/nature/elk.htm),
  [mule deer](https://www.nps.gov/yell/learn/nature/mule-deer.htm) and [moose](https://www.nps.gov/yell/learn/nature/moose.htm) in Yellowstone.
- The shapes are made by [models/car.py and models/animals.py](models/). The car is no real make.
- `src/explore/open.ts` is the way in. It knows nothing about simulations: `main.ts` gives it a row over the big button, calls `tick` while
  exploring and `away` when a simulation opens.

## Simulating a wildfire

**Simulate something**, then **Wildfire**, asks one thing: where does it start? Tap the canyon, let the app pick a spot, or run a real fire again.
Then you watch it, with the acres and homes lost, and a bar to play it, drag back and forth, or speed it up. Everything else
comes one step at a time, with the button that starts "Next:". Each step stays as a tab once you've had it, only one is open at a
time, and "Show every step" brings them all in at once. × goes back to exploring.

1. **Weather:** ready-made days first. Under them, real weather (now and the next nine days, or any day since 1940) or your own. Live weather
   has a different wind every 3 km, from NOAA, for the next 17 hours or so; a switch turns that off. It follows the square
   being simulated: start a fire somewhere else on the map and it gets that place's wind.
2. **Crews:** nobody (the normal setting), a typical or a big first response, or your own from Fine-tune: how many engines, crews,
   bulldozers and aircraft, how soon, and how fast they work. It shows the line they've built and how much of the edge it holds.
   **Watch them** and **Drone view** come up once you've sent some. See [below](#watching-the-firefighters-and-the-drone).
3. **Protect:** "What protects homes best?" tries every ready-made kind of work on your fire, five times each, and says which single step
   saves the most homes. Under that are all of them, best first; tap one to see what it is and which homes it helps. "Show this fire
   with that done" runs the fire on screen again with the work in place, and a switch shows it without.
   Under "Make your own plan": tap homes to harden them, clear the first 5 feet or add defensible space, drag to
   thin brush or cut a fuel break, or add a ready-made plan to the whole canyon. Your plan joins the comparison.
4. **Look closer:** how fast, how tall and how far it threw embers, everything that has happened so far, "What's here?" to tap a spot and
   see how fire would behave there, the wind over the ground, and the fuel map.
5. **Fine-tune:** the same fire with different luck, embers on or off, all 32 numbers behind the fire with their sources, and tags for what the map doesn't know:
   propane tanks, fuel tanks, woodpiles, hay, vehicles, sheds, water and lawns, with notes.

- **What's kept:** your plan, tags and changed numbers stay in your browser for next time. The first step says when any of that is still in place, and "Start fresh"
  puts the plan and the numbers back to normal.
- **On a phone** the panel is a sheet along the bottom, folded as soon as the fire starts so you can see it. It stops folded, half way or tall. Pull it
  up or down by its handle, name or tabs, or pull down on what's in it when it's scrolled to the top. A tap on the handle works too, and so do Enter and
  Escape on a keyboard (`src/app/sheet.ts`).
- A fire is simulated in a 12 km square around where it starts, which grows as the fire does: when it comes within 2 km of a
  side, the next 3 km of map is added there and the same fire carries on. Tap further away, with nothing burning, and the
  square moves there. Your plan and tags stay where you put them.
- A fire burns for up to a week, through real days and nights: it lies down in the cool and calm of the night and gets up again
  the next afternoon. The bar shades the nights. It stops sooner if it goes out by itself, and the app says when it does. In
  live or past weather it stops where the hours run out.
- At the edge of the whole map it stops too. The app says so, and from then on its size is a minimum, because the real one
  would keep going.
- Purple homes have lost their road out. Hardened homes are blue; green ones have the first 5 feet cleared.

**Tags are private.** They're kept in your browser only, along with your plan. The app never uploads them, and a test
checks that no code can. Export makes a file on your own device; git ignores those files and the commit hook refuses
them.

## Simulating heavy rain

**Simulate something**, then **Heavy rain**, asks how big a storm. One slider is how rare it is, once in 1 to 1,000 years, and the other how long
it rains, 15 minutes to 24 hours. It shows how much rain that is, from NOAA's figures for this canyon, and how sure NOAA is of it. **Start the storm**
does the rest: the creeks rise and go down again, with the rain so far, how much road is under water, and a bar to play, drag or speed up. Red signs
stand where a road is under 6 inches of water or more. "Show me a flooded road" goes to a creek running across one nearby, looking along the creek. Once it's worked out, it says how much
road the storm floods in all, for how long at most, and how many homes the water reaches.

**Flood sizes are rough**, and the app says so. [Below](#heavy-rain-and-floods) is why, and how it works.
Like a fire, a storm falls on the 12 km square around what you're looking at, but that square doesn't grow.

## Adding a simulation

`src/app/shell.ts` is the page: the first screen, the panel and its steps. It knows nothing about fire. A simulation is one file that gives it
the parts in `src/app/simulations.ts`, and a line in the list there:

- `place`, what's asked first; `watch`, what matters most once it runs; and `steps`, its controls in the order people need them, each
  with the words for its "Next:" button. The simplest choice goes at the top of a step, and the rest under a line that opens.
- `subject`, where it's happening and how far it reaches: left alone, the view sways around that and keeps all of it in sight.
- `bar` for its clock, `hands` for what a tap or a brush does, `tick` for every picture, and `close`, which leaves the canyon as it was.
- `load` fetches it. Nothing of a simulation, code or data, is fetched before someone picks it, and `npm run budget` checks the first view.

`src/app/storm.ts` is the short one to copy from, and `src/app/wildfire.ts` the full one. The button on the first screen opens a short choice of all of them.
Simulation code itself stays in `src/sim/`, without a page, so tests and scripts can run it.

## Replaying the Parleys Canyon Fire

On 14 August 2021 two fires about a mile apart beside I-80 grew into one that burned 541 acres above Parleys Canyon. "The 2021
Parleys Canyon Fire", where a wildfire asks where it starts, or `?replay=parleys-canyon-2021` in the address, lights both again, in that day's
weather and wind, on the plants from before it, against the engines, crews, bulldozers and aircraft its own reports counted.

![The simulated fire in black and orange beside the real one's edge in blue](docs/screenshots/parleys-replay.webp)

- **It doesn't match.** With those crews it burns about 843 acres, and about 270 of the real 543 are among them. It runs too far
  east along I-80, toward the homes at Summit Park, and not far enough up the slope. It loses 13 homes there, on ground the
  real fire never reached. With nobody fighting it, it's at about 2,900 acres
  after a day and still growing.
- Under **Crews** you can send nobody, or others, and see what changes. Different luck, weather and settings work too.
- The real edge comes from satellite pictures before and after (`burned` in the fire's file), smoothed a little. Patches under
  5,000 m² are left out of the line but counted in the numbers.
- The picture shows today's ground: the 2024 photo and the trees the lidar saw in 2020. Only the fire runs on the older plants.
- It reads the same files as `npm run replay -- --on-map`, about 1.4 MB, fetched when you ask for it (`src/map/pastFire.ts`,
  `src/map/loadPast.ts`). A test checks that the app's fire comes out like the script's.
- It's on [the live site](https://chasechipres.github.io/canyon-sim/?replay=parleys-canyon-2021) too, but not in the small demo, whose map stops
  short of Parleys Canyon.

## Watching the firefighters and the drone

Pick who to send under **Crews** and they're on the map. That runs the same fire again with them in it, so it burns
differently. **Watch them** and **Drone view** come up there too, and nowhere before that. **Watch them** lists who is there.
Tap one, in the list or on the map, and the camera follows it. Drag to swing round, pinch or scroll to go closer, × to stop. Following an aircraft
slows the clock to 10 seconds a second, and following anyone else to a minute a second. It goes back after.

**What comes from the simulation, and what's a guess**

- **From the simulation:** how many engines, hand crews, bulldozers and aircraft are there and from when, which stretch of line
  each kind built in every five minutes, when it was too hot or steep to work, and that nobody flies at night.
- **A guess:** which engine built which bit, the drive in, the ways between, every flight, all speeds and heights, which aircraft are
  helicopters and which airtankers (two to one), and the 25 minutes an airtanker takes to load up. Helicopters
  fill up at the nearest mapped pond over 1,000 m², whether or not they could in real life. The line shows when the simulation
  has it, and people reach it a few minutes later, up to 20 when it's on the far side of the fire.
- Showing them changes nothing about the fire. It reads the simulation's notes (`Shift` in `src/sim/response.ts`) and tells it nothing.
- Faster than a minute a second, aircraft only circle over the fire. Slow down to see their runs.

**Drone view** circles the fire and marks its five hottest places, where the flames are tallest. Tap one to go closer. It has
a plain picture and a heat picture, which sees through smoke. The colours are the simulated flames and coals, not a measured temperature: strong flames are nearly
white, weaker ones orange, coals red, and the land is grey. Burning homes show too. It isn't part of the response.

It's all in `src/crews/`, about 20 KB, fetched when first needed. The machines, people and icons are plain shapes made in code
(`shapes.ts`, `marks.ts`), so they carry no other licence.

## The live site and the demo

[The live site](https://chasechipres.github.io/canyon-sim/) is this app with the whole map, for a phone or a computer. Only tags and live
weather are left out, so it asks nothing of any other site.

```bash
npm run map && npm run site                          # the live site, in dist-site/

npm run map -- --list data/demo-map.json --replace   # the 12 km map around the canyon; replaces the one in public/data/
npm run demo                                         # the small demo, in dist-demo/; needs python3 with pillow 11.3 or newer
```

- The live site is about 460 MB of the 1 GB GitHub Pages takes, in some 9,600 files, and nobody downloads it all: ground, photos, trees
  and homes come in tiles as they come into view. Behind you the ground stays coarse, with no trees or homes, until you turn. A visit
  that lights a fire and watches the first hour downloads about 25 MB on a computer or a phone, and more as you look around. `npm run demo:check` says
  how much, and fails over 32 MB of files on a phone or 40 on a computer.
- **The small demo** is for places that can't take thousands of files. `scripts/demo_map.py` cuts a 12 km map down: coarse ground and
  photos everywhere, the finest only where the fire burns, and trees as far as they show. It packs them into a few dozen
  files, which `src/map/files.ts` takes apart. It's about 60 MB, and a visit downloads about 28 MB, less where the host
  squeezes JSON.
- `npm run demo:check` also moves around with one and two fingers on the phone's screen (`src/scene/touch.ts`), and with a mouse and
  the keys on the computer's (`src/scene/mouse.ts`). Chrome gets real touches; in Safari's engine all but the taps are made up by the page. On the live site it burns a fire past the square it started
  in, and plays the replay. It starts on the first screen, checks that nothing is burning or fetched for a fire yet, and goes through every step.
- `src/app/explore.ts` has the first look and the spot "Pick a spot for me" uses. A fire there burns about 66 acres in the first
  hour, and `npm run demo:check` fails if it's under 40. To change the spot, change `ONLY` in `scripts/demo_map.py` too, for the small demo.
- The **pages** workflow builds the live site, checks it in Chrome and in Safari's engine, and puts it on GitHub Pages with every
  push to `main`, once Pages is turned on (Settings > Pages > Source: GitHub Actions). It builds and checks the small demo too. Pages is free only for public repositories.

## The view

- The ground is the lidar surface with the 2024 aerial photo on it. Up close, the trees, shadows and roofs in the photo
  are painted over with the ground colour around them, because the real ones stand there in 3D. Hidden
  road is filled in from the road. It's set in the 48 km of hills around it.
- All 5,934,113 trees stand where the lidar found them, at their measured height. Near you each is a full shape; further
  off it's a lit picture of that shape; they burn with the fire. Sagebrush, shrubs and grass appear close to the ground.
- **Detail:** trees, brush, homes and the ground close by are models and surfaces made in Blender ([models/](models/)),
  fetched after everything else (7 MB). Leaves, bark, siding, windows, doors, decks, stones and blades of grass are all a
  guess laid on what was measured; the photo still sets the ground's colour. "Detailed trees and homes", or `?detail=simple`,
  shows simpler shapes instead, and slow devices drop to those by themselves.
- 8,206 of 10,499 buildings have their real roof: every face at its measured height and slope, in its colour in the photo.
  Another 560 have a plain shape fitted to the lidar.
- The sun is where it would be at that hour. Grass greens in May and leaves turn in September.
- Smoke and flames follow the simulated fire and wind, but are for show: they don't affect the fire.
- **Fuller smoke:** browsers with WebGPU (Safari 26, iOS 26, recent Chrome, Edge and Firefox) get smoke that moves as air
  does. A box of up to 900,000 cells of air sits over the fire. Every burning cell and home warms it and fills it with
  smoke, the simulated wind blows through it, and the sun and the flames light it. Flames stand on the line where the
  ground is catching, and on the roofs of burning homes. It's a layer on top (`src/webgpu/`): the land is still drawn as
  before, then its colours and distances are handed over. A phone gets a lighter kind: fewer and bigger cells of air, and a
  small see-through picture laid over the land, because handing over the whole picture takes Safari longer than drawing it.
  Everyone else gets the simple smoke, and so does a device that
  can't keep up. `?smoke=simple` always picks the simple one. How much heat rises, how much smoke a fuel gives and how
  a home burns are estimates, marked in `src/webgpu/source.ts`.
- The simulation runs in a worker, about ten seconds of watching ahead of the picture. It sends only the cells that caught
  since the last time, and the ground and the smoke take only those (`src/sim/frame.ts`), so a day-old fire costs no more
  to follow than a new one. The graphics card gets the time each cell caught, so going back through a fire only changes
  the clock. When a very big fire can't be worked out as fast as it's played, playing slows down instead of stopping and
  starting.
- **Loading:** the map is in tiles that load as you zoom, finest near the camera and in view. There's something to look at after
  about 1.2 MB, and a fire can start after about 4.9 MB. The whole map is 456 MB, but nobody loads it all.
  Code that isn't needed at first, like detailed homes and NOAA's wind, comes later too, and everything about a fire once you ask for one.
  A phone also gets the drawing code for near trees, brush and house parts ready then (`src/scene/ready.ts`), so coming close to the
  first ones doesn't stop the picture.
  `npm run budget` fails the build if any of that grows. Slow devices drop to a softer picture.
- Phones and computers with few cores get simpler shapes and load less, but the same sharp screen; the picture softens by
  itself if drawing falls behind. `?quality=low` or `?quality=high` picks one.
- When a finer piece of ground arrives, only the homes, brush and roadsides on it are laid out again, a few milliseconds
  in each picture. The plan is looked through when it changes, not in every picture.
- **Memory:** photos stay unpacked only on the graphics card, and the page unpacks the few it plants by, up to 20 at a time.
  A phone closes a page that holds too much. A fire keeps its working numbers for the ground it's on, not the whole map: three
  days and 23,000 acres in, the page and the simulation hold about 460 MB between them, graphics not counted.
- **Limits:** however thick the woods, trees close by stop at 2.1 million triangles, or 300,000 on phones, nearest first;
  the rest are flat pictures. Phones also get smaller leaf pictures, 14 homes with all their parts instead of 80, and
  one layer of ground instead of two. Speed on a real phone hasn't been measured yet.

### From far away

From a few hundred metres up, `src/scene/afar.ts` takes over from the close-up detail, in both looks. It loads after the first
view. It's light only: the photo, the measured ground and the simulated fire don't change. All of it is by eye.

- **Slopes** are lit as if they were a quarter steeper, or up to 60% with the sun high, with crisper edges. Hollows get less
  light from the sky than ridges, as on a shaded map.
- **Trees** darken with distance to about what woods are in the photo (`treeLooks.ts`).
- **The fire's edge** is one glowing line, at least a pixel or two wide, wherever the simulation still has flames there. Where they
  have died down it's a faint line of embers, then nothing.
- **Burned ground** smoulders in slow patches. Single embers are smaller than a pixel from here and only glittered.
- **Flames** in the fuller smoke are drawn up to 2.3 times as tall as simulated, in bigger tongues, or they'd be flat smears. Within
  500 m they're true to size.
- **Haze** in the film look is a third as thick from 700 m up as on the ground, the hills' shadows reach up to twice as far, and
  a high sun gets more contrast.
- **What it costs:** how the land bends is worked out once, as each tile of ground loads and away from the page, so a pixel only
  needs two more looks at a picture, and nine at the fire's edge. To pay for that, ground with no snow, fire, ash or embers on it no
  longer works out what they'd look like. It takes about 3 MB more on a phone. The hills' shadows are drawn anew half as often from high
  up, with about 8% more to draw each time.

### The film look

**Film look**, under the round button, turns it on and off, and your choice is remembered. It starts on, except on phones, and
`?look=film` or `?look=plain` picks one. It changes light and air only, over the whole map (`src/scene/film.ts`):

- **Sky** (`filmSky.ts`): sunlight scattered by air, dust and ozone for that hour, with as much cloud as the weather has. The
  sun, the shade and far hills take their colours from it. What the clouds look like, and where they are, is a guess.
- **Shadows** in three rings, from grass at your feet to whole hills, and leaves that don't turn white against a low sun.
- **Haze** that's thickest in the canyons, thinner by midday and from high up, and lights up where the sun reaches it, in front of the smoke
  too. Shade in corners, a camera's exposure and colours, and a little motion blur.
- **Smoke at dusk** gets a paler sun than the land does, and the simple smoke a weaker one, by eye. As it was, it glowed orange.
- **Close to a road** (`roadside.ts`): an evened-out surface with wheel tracks, and tall dry grass along the edges. The road's
  line, width and colour are the map's; the rest is a guess.

It's one pass in place of the plain look's, so turning it off gives back exactly the picture there was. If drawing falls
behind, the app turns it off by itself before the picture gets blurry.

What it costs, in milliseconds for the middle picture at 1600x900, in Chrome on GitHub's virtual Mac. No real computer or
phone has been timed yet:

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
| Homes | Outline, and for 8,766 the roof's faces, heights and colours | Walls, windows, doors, decks and overhangs; what they're built of; the other 1,733 roofs |
| Trees | Place, height and spacing | Species (from satellite, shape and infrared), leaves and branches; crown width comes from spacing |
| Brush and grass | Share of each 10 m that's covered, used by the fire | Where each plant stands (led by the photo) |
| Season | The photo's colours, 9 July 2024 | Every other time of year |

"What's here?" on a home says how its roof is known: measured, a plain shape fitted, or a guess. `npm run data:check` compares the finished map with its sources
and writes [docs/ACCURACY.json](docs/ACCURACY.json):

| Check | Typical difference | Nine in ten within |
| --- | --- | --- |
| Drawn ground and the lidar | 4 cm | 12 cm |
| Drawn ground and USGS elevation | 21 cm | 56 cm |
| Roof faces and the lidar | 7 cm | 30 cm |
| Tree heights and the lidar | 4 cm | 7 cm |
| Photo and roof edges, sideways | 1.4 m | 4.9 m |

- The lidar and photo rows come from 8 of the 54 squares, spread over the map.
- Of eight government survey marks on the map, four agree with the ground to 0.2 m, and one to 0.5 m on top of Lewis
  Peak. Two are off by 1.2 and 1.8 m. The last is 12 m off: it's on a rock outcrop beside the road on a steep slope, and
  its own position is only good to 10 m. The map reaches its height within 20 m of there. USGS elevation may share
  some of the same lidar, so the marks are the more independent check.
- Of 10,499 buildings, 8,206 roofs are measured, 560 are plain shapes fitted to the lidar and 1,733 are guesses.
- Mapped outlines sat about 2.6 m from the real roofs, so they were moved to fit.
- Tall things lean in the photo, so roofs and treetops in it can be a few metres from where they stand.

The same views on the 12 km map before this one (left) and now (right):

![Four views and a phone, before and after](docs/screenshots/before-after.webp)

New ground: Summit Park, the hillside the 2021 Parleys Canyon Fire burned, Lambs Canyon and the end of Rockport Reservoir:

![Four places added in the southwest and east](docs/screenshots/new-ground.webp)

`npm run screenshots` takes pictures in a real browser, and checks a fire that outgrows its square. On GitHub, label a pull request `pictures` to run it there,
or `webgpu` to check the simple smoke in Chrome.
It also takes the same views (`VIEWS` in `scripts/screenshots.mjs`) at full quality, to compare one version with the
next.

## What makes it slow

Add `?speed` to the address, on a phone or a computer, and leave the page alone for a few minutes. The test (`src/speed/`, fetched
only then) ends with its results on one screen. It sends nothing. `npm run speed` does the same in Chrome, at a computer's size and a phone's.

- It stands at fixed views, turns one part off at a time and times what's left, waiting for the graphics card to finish each
  picture. What a part costs is the difference.
- It flies one fixed route and notes which part of the app had the page's time in each slow picture.
- It times the fuller smoke against the simple smoke and none, the firefighters, the drone's heat picture, and the fire itself.
- Each part is written down as it ends. If a phone closes the page, opening it again says in which part and goes on with the
  next. The flight comes last, because it moves the most in and out of memory.
- This copy compares kinds of smoke on a phone instead (`src/speed/smoke.ts`): each one's time, where it goes, and a fire playing with it.
- `?speed=quick` only checks that it works.
- Sharpness is held still meanwhile. The app lowers it by itself when it's slow, which would hide the slow part.

## The map

27 by 18 km, from Lewis Peak and I-80 southwest to where the 2021 Parleys Canyon Fire burned, prepared by
`scripts/prep_data.py` into `public/data/`. It's made of 3 km squares that are built, loaded and simulated separately, so
it can grow. Every source is free, public and needs no key. [docs/SOURCES.md](docs/SOURCES.md) has every source checked, with its licence, date and coverage, and why it was used or not.

| Layer | Source | Detail |
| --- | --- | --- |
| Ground, roofs, trees, plant cover | Utah Geospatial Resource Center 2020 lidar | 0.5 m |
| Aerial photo with infrared | USDA NAIP, 9 July 2024 | 0.6 m |
| Which trees are evergreens | Sentinel-2 in late October | 10 m |
| Where aspen, maple and oak grow | LANDFIRE 2025 | 30 m |
| Lakes, ponds and wide rivers | USGS 3D Hydrography Program | outlines, at the lidar's height |
| What buildings are for | USA Structures (FEMA, Oak Ridge) | one word each |
| Fuel, canopy base height, canopy bulk density | LANDFIRE 2025 | 30 m, sharpened to 10 m |
| Buildings, roads, streams | OpenStreetMap, Overture Maps | outlines |
| Hills around the map (48 km square) | USGS elevation, NAIP | view only |

- **Roofs** (`scripts/roofs.py`): flat faces are fitted to the lidar and squared up with the mapped outline. No corner may stand higher
  than the lidar beside it, which is what used to make odd spikes. Where trees or clutter hide the faces, the best of a
  few plain shapes (flat, one slope, gable, hip) is fitted to what shows. Homes built since 2020 can't be measured.
  `scripts/guesses.py` sets their heights from what the measured homes around them show, about 1 m off on homes it was tried
  on. Homes no map has yet come from `data/traced.json`, outlines traced from the 2024 photo and checked by eye.
  262 of those are on the map. The small demo has an older map without them. [docs/GAPS.md](docs/GAPS.md) says what else
  the lidar misses.
- **Trees** (`scripts/lidar.py`) are peaks in the lidar's height above ground. An evergreen is a tall tree that's
  still green in late October satellite scenes and dark in July's infrared, or that has a spire's shape. LANDFIRE says
  where aspen and maple grow; the rest are oak. The limits are an estimate, checked against a November photo. Trees that
  were bare in 2024 and lone masts are left out. Growth since 2020 isn't in it.
- **Fuel** starts from LANDFIRE, which gives one value per 30 m and marks whole house lots as unburnable. The lidar's
  plant cover puts back clearings, thickets and the brush around homes (`sharpen_fuel` in `scripts/prep_data.py`).
  Lakes, ponds and the Weber River are water, which doesn't burn. Those rules are this project's estimate and change 28% of cells; LANDFIRE's own value is kept beside it.

To rebuild it, or map somewhere else in the same lidar area, edit `data/region.json` and run:

```bash
pip install -r requirements.txt
npm run data                                        # everything; picks up where it stopped
python3 scripts/prep_data.py --squares 0-3,1-3 --again   # or just some squares, by column and row from the north-west
```

A square takes two to three minutes. Downloads are kept in `.cache/`, up to about 8 GB, oldest dropped first.

**Where the map is kept** (`scripts/map.mjs`): on a release of this repository, in four files, with their fingerprints in
`data/map.json`. `npm run map -- --pack public/data NAME` makes the files for a new one. The **data** workflow builds and
packs a map on GitHub's machines, nine at once, when started by hand or when a pull request gets the `map` label.

## How the fire behaves

All in `src/sim/`, plain TypeScript with no browser needed.

- **Surface fire** (`rothermel.ts`, `fuelModels.ts`): Rothermel's 1972 model with Albini's changes and the 40 Scott and
  Burgan fuel models, the same as BehavePlus and FARSITE. A test compares it with BehavePlus's own code on 351 cases.
- **Crown fire** (`crown.ts`): Van Wagner's 1977 threshold for lighting treetops, then Rothermel's 1991 crown fire rate,
  joined the way FARSITE does (Finney 1998). A stand can torch tree by tree or run through the crowns.
- **Dead fuel moisture** (`moisture.ts`): moves toward what the air allows with 1, 10 and 100 hour lags. Slopes facing
  the sun dry faster, shade keeps fuel damp, rain soaks it.
- **Live fuel moisture:** follows the time of year, from 9,741 samples of oak, sagebrush and grass cut in Utah and southern
  Idaho ([Globe-LFMC 2.0](https://doi.org/10.6084/m9.figshare.c.6980418), CC0). Winter grass is an estimate. Grass cures
  sooner in a dry spell, by the Growing Season Index over the last 21 days.
- **Set on real fires:** brush spreads 0.4 times Rothermel's rate, embers are at 0.3, and crews build line at 0.4 of the
  published rates ([replays/README.md](replays/README.md)). Grass is at the published rate.

Marked "estimate" in the code: how fast rain soaks fuel, how much sunshine is scattered light, and how much wetter
large fuel starts when there's no weather history.

**Every number that can be changed** is in `src/sim/settings.ts` with its normal value, range and source, and listed in
[docs/SETTINGS.md](docs/SETTINGS.md) (`npm run settings` rewrites it). Leaving them alone gives the normal fire. Try one on
a real past fire with `npm run replay -- --set shrubMoisture=100`. In the app they're
under Fine-tune, on the last step.

**The fire** (`src/sim/fire.ts`) runs on 10 m cells:

- **Spread:** fire moves along 16 directions at the elliptical rate for each, so fronts keep their shape. A gust only
  speeds the fire up while it blows. Fire can't outrun the wind at flame height (Andrews, Cruz and Rothermel 2013). A cleared line one cell wide holds surface fire.
- **Across roads** (`gaps.ts`): a cell with a paved or graded road in it never burns, but a fire can get over it, from how strong
  the front is there, how wide the road really is, and whether there are trees or tall brush beside it to throw burning bits. The
  chance is from 113 grass fires lit against firebreaks in Australia (Wilson 1988), the way CSIRO's Spark uses it for roads
  (Swedosh and others 2021). Fire a hand-dug line would hold, under 4 ft of flame, never crosses. Before this a driveway stopped any fire,
  and four fifths of a fire's edge ended up along roads. Embers cross too. Dirt tracks don't stop a fire.
- **Embers** land ahead in a lognormal pattern (Sardoy and others 2008) and can light spot fires and homes.
- **Homes** catch from flames, embers and burning neighbours within 30 m, then light the ground around them.
- **Firefighters** (`src/sim/response.ts`), when you send some: they start at the part of the edge that has burned longest and
  build one unbroken line up both sides toward the front, as crews are taught to. How fast comes from the rates published for
  engines ([NWCG](https://www.nwcg.gov/page/engines)), bulldozers ([NWCG](https://www.nwcg.gov/page/dozers)) and hand crews
  ([Broyles 2011](https://www.fs.usda.gov/t-d/pubs//pdf/11511805.pdf)), by fuel and slope. They can't work beside flames
  that are too strong: 4 ft for people on foot, 8 ft for engines, bulldozers and aircraft (Andrews and Rothermel 1982). "Typical" (6 engines, a bulldozer, an aircraft)
  and "Big" (12 engines, 2 crews, 2 bulldozers, 8 aircraft) are the middle and the top tenth of what the first reports counted
  on 84 real fires. Embers can still cross the line. What an aircraft adds is an estimate. It doesn't model burnouts, crews guarding homes, water supply or night shifts.
- **Tanks** you've tagged vent burning gas or burst.
- **Room to grow** (`Fire.grown`, `src/map/window.ts`, `src/app/widen.ts`): nothing burns in the outermost cells of the square being
  simulated, so it gets bigger before the fire arrives. The wind already solved is kept and only the new ground is worked out,
  and luck goes by place on the map, so the fire is exactly what it would have been with that room from the start. A test
  checks that. "Compare plans" doesn't add ground; it says how many of its fires reached the edge.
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

- the best single step (`answer`): "everything together" always does best, so what's worth knowing is where to start
- homes lost as a range (the middle run, and what eight runs in ten fall between) and homes cut off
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
  | First 1.5 m cleared | 19% / 13% | 17% |
  | Hardening | 33% / 25% | |
  | Defensible space | 54% / 59% | |
  | Hardening and defensible space | 71% / 70% | up to 52% |

  **Full protection looks better here than it has been in real fires.** Homes here are further apart than in the towns
  studied, which may explain some of that, but treat those results as optimistic.

- `npm run replay` runs 42 real fires in Utah, Idaho and Nevada with their own ground, start, hourly weather and the crews
  their own reports counted, and scores the result against what really burned (`--crews none` leaves the crews out). On nine
  fires kept aside from tuning, the average miss in final size is 4.5 times with those crews and 11 times with nobody there. **So treat a size
  as rough**, and one with no firefighters as far too big for a fire people would fight. Shape beat a plain circle on seven of
  the nine with crews and eight without. See [replays/README.md](replays/README.md) for every score and
  [docs/REALISM.md](docs/REALISM.md) for the data and what comes next.

## Wind and weather

- **Wind over the terrain** (`src/sim/wind.ts`): the airflow is solved over the real ground, so wind speeds up on
  ridges, slows in hollows and bends around hills. The method is Jackson and Hunt's (1975) linear theory; a test checks
  it against the published speed-up over a ridge. Slopes also get daytime upslope and night-time downslope breezes.
  It doesn't model rotors or the fire's own wind. The shelter behind steep ridges is an estimate.
- **Real weather** (`src/weather/feeds.ts`), fetched by your browser, free and without keys. Only the
  middle of the first 12 km fire square is sent, never where you tapped or tagged. The square moves in 3 km steps, so its middle
  gives a rough idea of the part of the map you're looking at.
  - Open-Meteo: now, the next nine days and any past day since 1940, with the three weeks before it and the week after so the fuel starts
    as dry as it really was. Wind, gusts, temperature, humidity, sunshine, rain and snow.
  - National Weather Service: the nearest station's latest reading and any warnings in force.
- **Wind that differs across the map** (`src/weather/hrrr.ts`): reads NOAA's 3 km weather model (HRRR), a new run every
  hour and 18 hours ahead, straight from its public archive. Wind, gusts, temperature, humidity, sun, rain and snow at every
  3 km point, about 6 MB. It asks for a 450 km square, so the map's place isn't sent. The fire can take a different wind in
  each part of the map (`src/sim/windField.ts`) and then bends each one around the terrain. If it can't be had, the
  fire uses one wind for the whole map and the Weather step says so. Try it on a real fire with `npm run replay -- --winds model`.
- **Ready-made days** (`src/weather/presets.ts`): red flag evening (what you start with), dry July afternoon, red flag afternoon, windy fall day, dry summer
  night, green spring day, and 14 August 2021, when the Parleys Canyon Fire started nearby. All are real: each starts on a day that
  had that weather and carries on through the week that followed, hour by hour, from NOAA's 3 km model
  (`scripts/prep_days.py` writes `src/weather/days.ts`). The red flag evening is 4 August 2025, the start of the hottest, driest and
  windiest run of days here from 2019 to 2026, with a cold front on the fourth day. **Your own** weather is laid over the same
  week: ask for 10 mph more and every hour gets it, so nights stay calmer than days.

## Heavy rain and floods

The model is in `src/sim/rain/`, the picture of it in `src/scene/floodwater.ts` and `src/scene/rainfall.ts`, and its page in `src/app/storm.ts` and
`src/app/rain.ts`. Nothing of it is downloaded until someone picks it, and then it's about 0.9 MB, with 3.8 MB of the ground around it, which a
fire uses too. It runs in a worker, away from the picture.

- **The storm** comes from [NOAA Atlas 14](https://hdsc.nws.noaa.gov/pfds/) for three places in the canyon: how much falls in 5
  minutes to 24 hours, once in 1 to 1,000 years, with NOAA's 90% range. An hour's rain that comes once in 100 years is 1.72 inches
  at the canyon's mouth (1.37 to 2.05). Long storms rain more higher up, 24% more in a day at the top. Between NOAA's own lengths
  and rarities the amount is filled in: along a straight line on log paper for the length, and along the logarithm of the years
  for the rarity. `listed()` says which are NOAA's own. In storms up to 6 hours the heaviest 5 minutes, 10
  minutes, hour and so on are nested around the middle of the storm, so each is as rare as the whole: a cloudburst.
- **Longer storms** are spread out as NOAA found the biggest ones here to be ([Atlas 14's temporal distributions](https://hdsc.nws.noaa.gov/pfds/pfds_temporal.html)).
  Its line between a "general" area and a "convective" one crosses the canyon. The convective tables are used, because the big storms behind them mostly came in the warm
  season, as the storms here do. Of their storms with most rain in the first quarter of the time, the curve is the 20% one: one in
  five was at least that bunched up. NOAA warns that the middle curves flatten a flood's peak. Which curve fits best is this project's
  estimate, and a cool-season storm would be spread out more. In a day-long storm 63% of the rain is down after 2 hours.
- **What soaks in** follows the US soil survey's curve numbers (TR-55), from the tables the Army Corps of Engineers gives for
  [HEC-HMS](https://www.hec.usace.army.mil/confluence/hmsdocs/hmstrm/cn-tables), for each 10 m cell. The soil group is the Web Soil
  Survey's (27% of the map is group B, 57% C, 16% D, by the share of each soil in a map unit). The ground cover is the fire's
  fuel map:

  | Ground here | Row of the tables | B | C | D |
  | --- | --- | --- | --- | --- |
  | Oak brush, maple and aspen | Oak-aspen, good | 30 | 41 | 48 |
  | Sagebrush and grass | Sagebrush with grass, fair | 51 | 63 | 70 |
  | Grass | Herbaceous, fair | 71 | 81 | 89 |
  | Evergreens | Woods, good | 55 | 70 | 77 |
  | Paved roads (county roads and up) | Paved, open ditches | 89 | 92 | 93 |
  | Other roads, taken for gravel | Gravel | 85 | 89 | 91 |
  | Tracks, pits and bare ground | Dirt | 82 | 87 | 89 |
  | Roofs | Roofs | 98 | 98 | 98 |

  "Good" and "fair" are how much of the ground is covered: over 70%, and 30 to 70%. Which one fits is this project's estimate.
- **Slope** comes in twice, for two different things. The tables have no slope in them, so steep ground gets a correction for *how
  much* runs off (Sharpley and Williams 1990, as in the SWAT model's manual, which takes the tables to be for 5%). *How fast* it
  runs is Manning's formula, with the slope of the lidar ground.
- **Wetness:** a storm in the app starts on dry ground. The soil survey's old rule counted summer ground as dry with
  under 1.4 inches of rain in the 5 days before, and here even 4 days rarely bring that much. The survey dropped the rule in 1993 as too
  crude. It matters more than anything else: on ground of average wetness, which the model can do too, the same 3 hour storm makes a flood about four times
  as big.
- **Running water** goes from each cell to the next one down as a kinematic wave, about 100 feet as a sheet, then in rills and creeks, whose
  roughness is Jarrett's (1984). Not a drop is lost; a test checks it. Water doesn't back up behind anything or change course.
- **Roads and homes:** which creek flow reaches each stretch of road and each home is worked out ahead from cross sections of the finest
  lidar ground. A road counts as closed under 6 inches of water, and most cars float in 12 (National Weather Service). Pipes under roads follow the Federal Highway Administration's formula (HDS-5).
  Where a road runs along a creek, water crosses its surface faster than a creek's stones: Manning's n is 0.016 on asphalt (HEC-22) and 0.025 on
  gravel (Chow 1959). Nobody lists which local roads are paved: county roads and streets with homes close together are taken to be.
- **Drawing it:** within about 550 m the water is painted on the ground, wherever that lies lower than the nearest creek stands, so its shores are the
  land's own. The ground is drawn in steps of 3 to 6 m, wider than many creek beds, so the bed and the roads worked out to be under are always painted wet.
  Further off a creek is a line, drawn wider than it is to stay in sight.

**How far off it is.** Nobody measures the canyon's creek, so the yardstick is the
[USGS equations for the northern Wasatch](https://pubs.usgs.gov/sir/2007/5158/) and the Atlas 14 storm that's as rare. For the canyon's
once-in-100-years flood they expect 66 cubic feet a second, and two floods in three between 41 and 106:

| Storm, once in 100 years, on dry ground | At the canyon's mouth | 22 creeks here, on average against the USGS |
| --- | --- | --- |
| 1 hour | 61 cubic feet a second | 0.6 times |
| 3 hours | 89 | 0.9 times |
| 6 hours | 110 | 1.1 times |
| 12 hours | 109 | 1.3 times |
| 24 hours | 99 | 1.2 times |

One creek can be much further off than the average: only 8 to 11 of the 22 land inside the USGS range. Before long storms had NOAA's shape, the
rarest hour sat inside the rarest day, on soaked ground, and day-long floods averaged 2.6 times the USGS's. The method is known to do poorly in forest. **Treat flood sizes as rough, and never as a reason to think a place is safe.**

Estimates: how wide creeks are, how fast rills run, the shape of a storm, that pipes are 24 inches (nobody lists them; the canyon's
road had a pair replaced in 2023), gravel pits as group B, and that it rains
evenly over the 12 km square. Not in it yet: storm drains under village streets, burned ground, mud, hail, and creeks jumping their banks. The brown of the water
and the size of the drops are for show.

## Workflow

- Every change goes through a pull request and is squash-merged; merged branches are deleted automatically.
- `npm install` turns on the git hooks in `.githooks/`: no Claude attribution in commit messages, no secrets or
  map tags committed, README.md updated with every change to the app, and the typecheck and tests before every push. See
  [CONTRIBUTING.md](CONTRIBUTING.md).
- [CLAUDE.md](CLAUDE.md) has the same rules for Claude Code, plus how it should test, report progress and treat
  other agents.

## What's next

[docs/PLAN.md](docs/PLAN.md) has the design and the order it was built in. After wildfire, and heavy rain
and floods: floods on burned ground, snow and avalanches, and wind damage. Each opens the same way, from the same
first screen.
