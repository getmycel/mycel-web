/**
 * Shares one local `mycel-core` clone between every worktree of the app:
 * `core/` becomes a symlink to the clone, so a new worktree needs no
 * submodule checkout and no second core build. All worktrees then see the
 * same core checkout, so only one session at a time may work on core; the
 * claim below says which.
 *
 *   bun run core:link       # core/ → the clone (../mycel-core next to the main checkout, or MYCEL_CORE)
 *   bun run core:pin        # record the commit core/ is on as the app's `core` pointer
 *   bun run core:claim      # this worktree takes core (refused while another holds it)
 *   bun run core:release    # give it back
 *   bun run core:status     # who holds it, and where core/ and the pointer are
 *
 * Git can't have a symlink where a submodule is, so `link` marks `core`
 * skip-worktree: status stays clean, `git add -A` keeps the pointer, and the
 * pointer changes only through `core:pin`. A merge or reset that moves the
 * pointer puts an empty folder back; run `core:link` again after one. Every
 * command is safe to repeat.
 */
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const git = (dir: string, args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, stdout: r.stdout.toString().trim(), stderr: r.stderr.toString().trim() };
};
const out = (dir: string, args: string[]) => {
  const r = git(dir, args);
  return r.ok ? r.stdout : undefined;
};
const fail = (message: string): never => {
  console.error(`core: ${message}`);
  process.exit(1);
};

const root = out(process.cwd(), ["rev-parse", "--show-toplevel"]) ?? fail("not in a git checkout");
const common = resolve(root, out(root, ["rev-parse", "--git-common-dir"]) ?? fail("no git directory"));
const clone = resolve(process.env.MYCEL_CORE ?? join(dirname(dirname(common)), "mycel-core"));
const cloneGit = out(clone, ["rev-parse", "--path-format=absolute", "--git-common-dir"]) ?? fail(`no git clone at ${clone} (set MYCEL_CORE)`);
const core = join(root, "core");
const claimFile = join(cloneGit, "mycel-app-claim.json");

const isLink = () => existsSync(core) && lstatSync(core).isSymbolicLink();
const pointer = () => out(root, ["ls-files", "-s", "core"])?.split(/\s+/)[1];

interface Claim {
  worktree: string;
  branch?: string;
  since: string;
}
const readClaim = (): Claim | undefined => {
  if (!existsSync(claimFile)) return undefined;
  try {
    return JSON.parse(readFileSync(claimFile, "utf8")) as Claim;
  } catch {
    return undefined;
  }
};
/** A claim whose worktree is gone holds nothing. */
const liveClaim = () => {
  const claim = readClaim();
  return claim && existsSync(claim.worktree) ? claim : undefined;
};
const describe = (c: Claim) => `${c.worktree}${c.branch ? ` (${c.branch})` : ""} since ${c.since}`;

function link() {
  if (isLink()) {
    console.log(`core/ already links to ${resolve(root, readlinkTarget())}`);
  } else {
    if (existsSync(core)) {
      if (existsSync(join(core, ".git"))) fail("core/ is a checkout of its own; remove it first (after pushing anything in it), then run this again");
      if (readdirSync(core).length > 0) fail("core/ is not empty; remove it first, then run this again");
      rmdirSync(core);
    }
    symlinkSync(clone, core, "dir");
    console.log(`core/ → ${clone}`);
  }
  if (!git(root, ["update-index", "--skip-worktree", "core"]).ok) fail("couldn't mark core skip-worktree");
  const head = out(clone, ["rev-parse", "HEAD"]);
  const pin = pointer();
  if (head && pin && head !== pin) console.log(`note: the clone is at ${head.slice(0, 7)}, the app's pointer at ${pin.slice(0, 7)} (core:pin records the clone's)`);
  const claim = liveClaim();
  if (claim && claim.worktree !== root) console.log(`core is claimed by ${describe(claim)}: don't change core from here`);
}

function readlinkTarget() {
  return Bun.spawnSync(["readlink", core]).stdout.toString().trim();
}

function pin() {
  if (!isLink()) fail("core/ isn't linked; run core:link first");
  const head = out(clone, ["rev-parse", "HEAD"]) ?? fail("the clone has no HEAD");
  if (!git(root, ["update-index", "--cacheinfo", `160000,${head},core`]).ok) fail("couldn't record the pointer");
  // --cacheinfo drops the flag.
  git(root, ["update-index", "--skip-worktree", "core"]);
  console.log(`core pointer staged at ${head.slice(0, 7)}; commit it, and push core's commit first`);
}

function claim() {
  const held = liveClaim();
  if (held && held.worktree !== root) fail(`core is claimed by ${describe(held)}; wait for core:release there`);
  const branch = out(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  writeFileSync(claimFile, JSON.stringify({ worktree: root, branch, since: new Date().toISOString() } satisfies Claim, null, 2));
  console.log(`core is claimed by ${root}${branch ? ` (${branch})` : ""}`);
}

function release() {
  const held = readClaim();
  if (!held) return console.log("core isn't claimed");
  if (held.worktree !== root && existsSync(held.worktree)) fail(`core is claimed by ${describe(held)}, not this worktree`);
  rmSync(claimFile, { force: true });
  console.log("core released");
}

function status() {
  const held = liveClaim();
  console.log(`clone:   ${clone} at ${out(clone, ["rev-parse", "--short", "HEAD"])} ${out(clone, ["symbolic-ref", "--short", "-q", "HEAD"]) ?? "(detached)"}`);
  console.log(`core/:   ${isLink() ? "linked" : existsSync(join(core, ".git")) ? "a checkout of its own" : "not linked"}`);
  console.log(`pointer: ${pointer()?.slice(0, 7) ?? "none"}`);
  console.log(`claim:   ${held ? describe(held) : "free"}`);
  if (!held && readClaim()) unlinkSync(claimFile);
}

const command = process.argv[2] ?? "link";
const commands: Record<string, () => void> = { link, pin, claim, release, status };
(commands[command] ?? (() => fail(`unknown command ${command}; one of ${Object.keys(commands).join(", ")}`)))();
