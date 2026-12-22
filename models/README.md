# Models made in Blender

Two aspens, two Douglas-firs, and the parts and surfaces that turn a measured roof into a mountain house. Everything is
built by the scripts here, so any of it can be changed and rebuilt. They're a trial: the app doesn't use them yet. See
them beside today's with `npm run dev`, then open `/models.html`.

## Rebuild

Needs Python 3.13. `bpy` is Blender itself as a Python package, published by the Blender Foundation. No graphics card or
Blender window needed. About five minutes on four cores.

```bash
python3.13 -m venv .venv && .venv/bin/pip install -r models/requirements.txt
cd models
for s in aspen_leaves aspen conifer_leaves conifer house_surfaces house_parts; do ../.venv/bin/python $s.py; done
```

| Script | Makes | What's in it |
| --- | --- | --- |
| `aspen_leaves.py` | `aspen.webp`, `aspen-facing.webp` | Four sprigs modelled leaf by leaf (200,000 triangles), photographed flat by Cycles, and a trunk of bark |
| `aspen.py` | `aspen.glb` | Two trees, each near (about 9,000 triangles) and mid-distance (about 800) |
| `conifer_leaves.py` | `conifer.webp`, `conifer-facing.webp` | Three boughs and a treetop, needle by needle, and bark |
| `conifer.py` | `conifer.glb` | Two trees, near (about 7,300) and mid-distance (about 470) |
| `house_surfaces.py` | `surfaces.webp` | Lap siding, logs, board and batten, shingles, metal roofing, stone. Each repeats every 2 m |
| `house_parts.py` | `house.glb` | Windows, doors, garage doors, deck, steps, gutters, corner boards, rafter ends, chimney |

`kit.py` and `plant.py` hold what they share.

## Sources and licences

Every shape and picture is made by these scripts from nothing: no downloaded models, photos or scans, so there's no
licence to follow and nobody to credit. Blender is free (GPL); what you make with it is yours. Leaf, needle and board
sizes are ordinary ones and count as estimates. Douglas-fir was chosen because it grows in the central Wasatch from low
to high elevations ([Central Wasatch Commission](https://cwc.utah.gov/central-wasatch-dashboard/vegetation)).

## How they fit the app

- **Trees** (`src/models/trees.ts`): the lidar still sets each tree's place, height and crown, and the photo its colour.
  Within 45 m (22 m on phones) a tree is the near model, then the mid-distance one, then a flat picture of the near one.
  Season, snow and fire work as before. Oak keeps today's shape.
- **Houses** (`src/models/house.ts`, `layout.ts`): walls and roofs stay the measured ones. The surfaces go on them, and
  `layout.ts` places the parts by rule: the door where the ground meets the main floor on the road side, a deck over the
  longest drop, windows evenly on each floor that clears the ground and the eave. It works on every building with no
  work by hand. All of that is a guess that fits the measurements, never what the house really has.
- One set of parts serves the whole map, drawn many times in one go: full parts within 260 m, flat windows to 1.5 km.

## Cost

| | Today | Blender |
| --- | --- | --- |
| Extra download | none | 4 MB: trees 3.5 MB, houses 0.4 MB |
| Triangles, thick woods, full quality (850 trees nearby) | 284,000 | 1,283,000 |
| The same woods on phone settings (210 trees) | 22,000 | 248,000 |
| House parts, 28 homes nearby | none | 142,000 in 24 draws |

Speed on a real graphics card or phone hasn't been measured. Drawn in software, a frame took 6% longer in the woods and
at a house, but that says little about a phone. `/models.html` shows frames a second on whatever opens it.

## Before using them everywhere

These were built on the 12 km map (pull request 13). The trees were also tried on the bigger map (pull request 20) and
work there unchanged. The houses need a small change first, because buildings load a square at a time there.

1. Measure on a phone, then set how many near trees it can take.
2. Give Gambel oak and brush the same treatment: with maple, which borrows its shape, it's most of the trees on the map.
3. Move the swaps in `src/models/` into `trees.ts` and `buildings.ts` in place of today's shapes.
4. From far away the new trees are a little flatter than today's: give their flat pictures more light and shade.
