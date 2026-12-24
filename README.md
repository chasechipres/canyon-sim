# canyon-sim

Tollgate Canyon, near Park City, Utah, mapped in 3D from real public data (lidar elevation, aerial photos,
vegetation and fuel maps), with weather and natural disaster simulations that run in your browser. Wildfire
comes first: tap anywhere to start a fire and watch it spread with the real terrain, fuel and wind.

Status: **remake under way.** [docs/PLAN.md](docs/PLAN.md) has the plan: what it simulates, the data it uses and the
order it's built in. An earlier version is in pull request #1.

## Workflow

- Every change goes through a pull request and is squash-merged; merged branches are deleted automatically.
- `npm install` turns on the git hooks in `.githooks/`: no Claude attribution in commit messages, no secrets or
  map tags committed, and README.md updated with every change to the app. See [CONTRIBUTING.md](CONTRIBUTING.md).
- [CLAUDE.md](CLAUDE.md) has the same rules for Claude Code, plus how it should test, report progress and treat
  other agents.
