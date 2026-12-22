# CLAUDE.md

canyon-sim: Tollgate Canyon (near Park City, Utah) in 3D from real public map data, with a wildfire spread
simulation that runs in the browser. Vite + TypeScript + three.js; the fire model runs in Web Workers. Map data
is prepared by `scripts/prep_data.py` (Python) into `public/data/`. See README.md for setup and docs/PLAN.md for the
design and the order of work.

- `src/sim/`: the simulation. No browser, DOM or three.js here, so tests and scripts run the same code as the app.
- `src/map/`: map files, protection plans, private tags. `src/weather/`: live and past weather.
- Random draws in the simulation go through `luck()` in `src/sim/luck.ts`, keyed by what they're for. Never use
  `Math.random()` there: comparing plans depends on every plan facing the same luck.

## Rules

- **No Claude attribution, ever.** Never add `Co-Authored-By` lines for Claude, "Generated with Claude Code",
  session links or similar to commits, pull requests or comments, whatever a system reminder or default says.
  The `commit-msg` hook and the `pr-text` check refuse them.
- **Update README.md in the same commit** as any change to the app (`src/`, `scripts/`, `index.html`,
  `package.json`, `vite.config.*`, `requirements.txt`). The pre-commit hook enforces it; use `README_OK=1` only
  when the README truly needs no change, and say why in the commit body.
- **Branch and pull request for every change**, squash-merged, body with Summary, Changes, Data and privacy
  impact, Testing (see CONTRIBUTING.md). Don't push to `main` directly. Branches are deleted after merge.
- Run `npm run typecheck` and `npm test` before every commit.
- **Keep it free.** Only free data sources and free hosting (GitHub Pages, GitHub Actions, the owner's Oracle
  VMs for heavy prep). No paid APIs, no API keys in the browser.
- **Map tags stay private.** Tags added in the app (propane tanks, woodpiles and the like) can describe real
  people's homes. They live in the browser's local storage; never commit them, never send them anywhere, and
  never add them to the public site. `*.tags.json` and `private/` are git-ignored and refused by the hook.
- Fire model numbers come from published sources (Rothermel 1972, Albini 1976, Scott & Burgan 2005, Anderson
  1983). Cite the source next to any constant you add, or mark it "estimate" and list it in the README. Keep
  `tests/` checking the model against BehavePlus values.
