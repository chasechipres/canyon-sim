# canyon-sim

Tollgate Canyon, near Park City, Utah, mapped in 3D from real public data (lidar elevation, aerial photos,
vegetation and fuel maps), with weather and natural disaster simulations that run in your browser. Wildfire
comes first: tap anywhere to start a fire and watch it spread with the real terrain, fuel and wind.

Status: **repository set up.** The first version (the canyon in 3D plus the wildfire simulation) is in progress.

## Workflow

- Every change goes through a pull request and is squash-merged; merged branches are deleted automatically.
- `npm install` turns on the git hooks in `.githooks/`: no Claude attribution in commit messages, no secrets or
  map tags committed, and README.md updated with every change to the app. See [CONTRIBUTING.md](CONTRIBUTING.md).
- [CLAUDE.md](CLAUDE.md) has the same rules for Claude Code, plus how it should test, report progress and treat
  other agents.
