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
| `car.py` | `car.glb` | A small off-road wagon of no real make, and its wheel. 9,000 triangles with four wheels |
| `animals.py` | `animals.glb` | Mule deer, elk and moose, 3,200 triangles close by and 420 further off, and their antlers |
| `animals.py` | `wildlife.glb` | Coyote, red fox, black bear, mountain lion and sandhill crane, 1,400 to 2,200 triangles close by and 260 to 320 further off, and five birds on the wing, about 700 each |

Every tree and shrub comes near (6,000 to 9,000 triangles a tree, 324 a shrub) and mid-distance (240 to 810, and 6).
`kit.py` and `plant.py` hold what the scripts share.

## Sources and licences

Every shape and picture is made by these scripts from nothing: no downloaded models, photos or scans, so there's no
licence to follow and nobody to credit. Blender is free (GPL); what you make with it is yours. Leaf, needle, stone and
board sizes are ordinary ones and count as estimates. Douglas-fir was chosen because it grows in the central Wasatch from
low to high elevations ([Central Wasatch Commission](https://cwc.utah.gov/central-wasatch-dashboard/vegetation)); oak and
maple sizes are the middle of what the lidar measured here.
Animals' sizes are the National Park Service's for Yellowstone: mule deer about 3.5 feet at the shoulder, elk about 5 and moose 5.5 to 7.5, and
coats go by its descriptions. Coyotes and foxes follow its numbers too, and bears those of Bryce Canyon's page. The birds' lengths and wingspans are the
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
  does the rest. If you move a hip, a knee or a neck in `animals.py`, copy what it prints to `JOINTS` there.
- **Car** (`src/explore/carLook.ts`): `_KIND` says what's paint, glass, metal or a lamp.

The pictures' channels: on leaves, red is how light it is, green tells leaf from twig, and blue is each leaf's own number.
On surfaces red is light, averaging a half; green and blue are which way it leans.
