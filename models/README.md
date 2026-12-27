# Models made in Blender

The trees, brush, house parts and ground you see close to the camera, and the car and animals for exploring. Everything is built by the scripts here, so any of
it can be changed and rebuilt.

## Rebuild

Needs Python 3.13. `bpy` is Blender itself as a Python package, published by the Blender Foundation. No graphics card or
Blender window needed. About ten minutes on four cores.

```bash
python3.13 -m venv .venv && .venv/bin/pip install -r models/requirements.txt
cd models
for s in aspen_leaves aspen conifer_leaves conifer broadleaf_leaves broadleaf brush house_surfaces house_parts ground_surfaces car animals; do ../.venv/bin/python $s.py; done
```

| Script | Makes | What's in it |
| --- | --- | --- |
| `aspen_leaves.py`, `aspen.py` | `aspen.*` | Four sprigs modelled leaf by leaf and photographed flat by Cycles, a trunk of bark, and two trees |
| `conifer_leaves.py`, `conifer.py` | `conifer.*` | Three boughs and a treetop, needle by needle, bark, and two Douglas-firs |
| `broadleaf_leaves.py`, `broadleaf.py` | `oak.*`, `maple.*` | Gambel oak, in clumps leafy to the ground, and bigtooth maple: four sprigs, bark and two trees each |
| `brush.py` | `brush.*` | Big sagebrush, a leafy shrub like snowberry, and bunchgrass, two of each |
| `house_surfaces.py` | `surfaces.webp` | Lap siding, logs, board and batten, shingles, metal roofing, stone. Each repeats every 2 m |
| `house_parts.py` | `house.glb` | Windows, doors, garage doors, deck, steps, gutters, corner boards, rafter ends, chimney |
| `ground_surfaces.py` | `ground.webp` | Dry grass, green grass, dirt, gravel, rock, fallen leaves, asphalt and stony soil, 2 m each |
| `car.py` | `car.glb` | An off-road wagon of no real make: its left half, its windows, what there's one of, and a wheel. 48,000 triangles with the other half and five wheels |
| `animals.py` | `animals/*` | Thirteen kinds, each its own shape and two pictures: its colours, and which way every hair or feather leans. Mule deer, elk and moose with antlers, coyote, red fox, black bear, mountain lion, sandhill crane, and five birds on the wing. 4,400 to 6,400 triangles close by, 500 to 700 further off |

Every tree and shrub comes near (6,000 to 9,000 triangles a tree, 324 a shrub) and mid-distance (240 to 810, and 6).
`kit.py` and `plant.py` hold what the scripts share. After a plant's script, run `python lighter.py oak` (or without a name, for all): it rounds the numbers in
its `.glb` so they squeeze well, and makes the half-size pictures for phones in `phone/`.

`panels.py` is sheet metal for the car: a skin given as a function, and panels cut out of it with rounded edges. It writes its own small `.glb`.

`python animals.py moose elk` makes only those, and `QUICK=1` a rough one in a few seconds. The animals' own files:

- `sculpt.py` is clay: pieces along a line and round ones, melted together, then a skin, thinned to few triangles and laid flat.
- `beast.py` turns clay into a finished animal: hair cut into the clay, painted, and baked into its pictures.
- `hoofed.py`, `pawed.py` and `flyers.py` hold each kind's body and colours. `quills.py` draws wings and tails feather by feather.
- Only one side is made. `src/explore/shapes.ts` mirrors it, which halves the download.

## Sources and licences

Every shape and picture is made by these scripts from nothing: no downloaded models, photos or scans, so there's no
licence to follow and nobody to credit. Blender is free (GPL); what you make with it is yours. Leaf, needle, stone and
board sizes are ordinary ones and count as estimates. Douglas-fir was chosen because it grows in the central Wasatch from
low to high elevations ([Central Wasatch Commission](https://cwc.utah.gov/central-wasatch-dashboard/vegetation)); oak and
maple sizes are the middle of what the lidar measured here.
Animals' sizes are the National Park Service's for Yellowstone: mule deer about 3.5 feet at the shoulder, elk about 5 and moose 5.5 to 7.5, and
coats and plumage go by its descriptions and by looking at photos, none of which are used or kept here. Coyotes and foxes follow its numbers too, and bears those of Bryce Canyon's page. The birds' lengths and wingspans are the
middle of what the Cornell Lab's [All About Birds](https://www.allaboutbirds.org) gives. The mountain lion's size and all the shapes are estimates.

## How they fit the app

- **Trees** (`src/scene/treeLooks.ts`): the lidar still sets each tree's place, height and crown, and the photo its
  colour. Within 45 m (22 m on phones) a tree is the near model, then the mid-distance one to 150 m (85 m), then flat
  pictures the app takes of the near model when it starts.
- **Brush** (`src/scene/brush.ts`): the photo decides what stands where, as before. Nothing grows on mapped roads.
- **Homes** (`src/scene/houses.ts`, `houseLayout.ts`): measured walls and roofs get the surfaces, and the parts are placed
  by rules: doors where the ground meets the floor, decks over a drop, garages on level ground toward the road.
- **Ground** (`src/scene/groundDetail.ts`, `cover.ts`): the photo's colour, the slope, the map's roads and the measured
  crowns pick between the eight surfaces. They only add light, shade and bumps, and fade into the photo by 140 m.
- **Animals** (`src/explore/beasts.ts`): each corner knows which leg it's on and how far it moves with the neck and head, and the graphics card
  does the rest. Where the hips, knees and neck are travels with each file.
- **Car** (`src/explore/carShape.ts`, `carPaint.ts`): `_LOOK` says what each corner is made of, like paint, metal or a lamp, and how much of its surroundings it sees. The app has the colours.

The pictures' channels: on leaves, red is how light it is, green tells leaf from twig, and blue is each leaf's own number.
On surfaces red is light, averaging a half; green and blue are which way it leans.
