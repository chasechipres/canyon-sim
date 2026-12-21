// Runs on `npm install` (the "prepare" script): points git at .githooks so the commit checks run.
// Does nothing outside a git checkout, so installs from a tarball or in CI still work.
import { execFileSync } from "node:child_process";

try {
  execFileSync("git", ["rev-parse", "--git-dir"], { stdio: "ignore" });
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "ignore" });
  console.log("git hooks: using .githooks (no Claude attribution, README with each change, no secrets or private tags)");
} catch {
  // Not a git checkout, or git isn't installed: nothing to set up.
}
