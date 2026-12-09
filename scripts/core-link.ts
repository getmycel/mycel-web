/**
 * Makes this checkout's `core/` a git worktree of a local `mycel-core`
 * clone, instead of the submodule's own clone. A commit made in `core/` is
 * then in that clone at once, with its branches shared by every worktree.
 * The app still records which core commit it uses (`git add core`).
 *
 *   bun run core:link              # the clone is ../mycel-core next to the main checkout
 *   MYCEL_CORE=/path/to/mycel-core bun run core:link
 *
 * `core/` keeps its commit and branch, its build output (`target/`) and
 * `node_modules/`. Its own branches are kept in the clone, under
 * `refs/remotes/<this worktree>-core/`. It refuses when `core/` has
 * uncommitted changes.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const git = (dir: string, args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
  return { exitCode: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
};
const out = async (dir: string, cmd: string[]) => {
  const result = git(dir, cmd);
  return result.exitCode === 0 ? result.stdout.toString().trim() : undefined;
};
const fail = (message: string): never => {
  console.error(`core:link: ${message}`);
  process.exit(1);
};

const root = (await out(process.cwd(), ["rev-parse", "--show-toplevel"])) ?? fail("not in a git checkout");
const common = resolve(root, (await out(root, ["rev-parse", "--git-common-dir"])) ?? fail("no git directory"));
const clone = resolve(process.env.MYCEL_CORE ?? join(dirname(dirname(common)), "mycel-core"));
const cloneGit = (await out(clone, ["rev-parse", "--path-format=absolute", "--git-common-dir"])) ?? fail(`no git clone at ${clone} (set MYCEL_CORE)`);
const core = join(root, "core");

// Already a worktree of the clone: nothing to do.
const dotGit = join(core, ".git");
if (existsSync(dotGit) && readFileSync(dotGit, "utf8").includes(join(cloneGit, "worktrees"))) {
  console.log(`core/ is already a worktree of ${clone}`);
  process.exit(0);
}

const pointer = ((await out(root, ["ls-tree", "HEAD", "core"])) ?? "").split(/\s+/)[2] ?? fail("HEAD has no core submodule");
// What core/ has checked out now, when it is a checkout: its commit and branch.
let commit = pointer;
let branch: string | undefined;
if (existsSync(dotGit)) {
  if (await out(core, ["status", "--porcelain", "--untracked-files=normal"])) fail("core/ has uncommitted changes; commit or remove them first");
  commit = (await out(core, ["rev-parse", "HEAD"])) ?? pointer;
  branch = await out(core, ["symbolic-ref", "--short", "-q", "HEAD"]);
  // Keep core/'s commits and branches in the clone before core/ goes.
  const keep = `+refs/heads/*:refs/remotes/${basename(root)}-core/*`;
  if (git(clone, ["fetch", "--quiet", core, keep]).exitCode !== 0) fail("couldn't copy core/'s branches into the clone");
}

// Build output and installed packages move over, so nothing rebuilds.
const kept = ["target", "node_modules"].filter((name) => existsSync(join(core, name)));
const parked = join(root, ".core-link-parked");
rmSync(parked, { recursive: true, force: true });
if (kept.length) {
  mkdirSync(parked);
  for (const name of kept) renameSync(join(core, name), join(parked, name));
}
rmSync(core, { recursive: true, force: true });

// The branch when the clone has it at the same commit and no other worktree uses it, else the commit.
let target = commit;
if (branch && (await out(clone, ["rev-parse", `refs/heads/${branch}`])) === commit) {
  const used = (await out(clone, ["worktree", "list", "--porcelain"])) ?? "";
  if (!used.includes(`branch refs/heads/${branch}\n`) && !used.endsWith(`branch refs/heads/${branch}`)) target = branch;
}
const added = target === commit ? git(clone, ["worktree", "add", "--detach", core, commit]) : git(clone, ["worktree", "add", core, target]);
if (added.exitCode !== 0) fail(`git worktree add failed:\n${added.stderr}`);

for (const name of kept) renameSync(join(parked, name), join(core, name));
rmSync(parked, { recursive: true, force: true });

const at = target === commit ? commit.slice(0, 7) : `${target} (${commit.slice(0, 7)})`;
console.log(`core/ is now a worktree of ${clone}, at ${at}${commit === pointer ? "" : `; the app's pointer is ${pointer.slice(0, 7)}`}`);
