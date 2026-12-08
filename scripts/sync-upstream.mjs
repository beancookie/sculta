#!/usr/bin/env node
/**
 * Keep a fork in sync with its upstream.
 *
 * Pulls the latest upstream commits into the current branch (fast-forward when
 * possible, otherwise a merge commit), then pushes the result to the fork.
 * Zero dependencies; works on Windows, macOS and Linux as long as `git` is on
 * PATH and the fork remote is pushable.
 *
 * Remote discovery (when --upstream / --fork are not given):
 *   - upstream: the remote literally named `upstream`, else `origin`
 *   - fork:     the remote named `fork`, else the same remote as upstream
 *
 * Usage:
 *   node scripts/sync-upstream.mjs [options]
 *   npm run sync-upstream
 *
 * Options:
 *   --upstream <name>   Remote to pull from        (default: upstream or origin)
 *   --fork <name>       Remote to push to          (default: fork)
 *   --branch <name>     Branch to sync             (default: current branch)
 *   --dry-run, -n       Show what would happen without merging or pushing
 *   --allow-dirty       Proceed even with uncommitted changes
 *   --help, -h          Show this help
 */
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const opts = {
  upstream: null,
  fork: null,
  branch: null,
  dryRun: false,
  allowDirty: false,
};

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  const value = () => {
    const v = args[++i];
    if (!v || v.startsWith("-")) fail(`${arg} needs a value`);
    return v;
  };
  if (arg === "--upstream") opts.upstream = value();
  else if (arg === "--fork") opts.fork = value();
  else if (arg === "--branch") opts.branch = value();
  else if (arg === "--dry-run" || arg === "-n") opts.dryRun = true;
  else if (arg === "--allow-dirty") opts.allowDirty = true;
  else if (arg === "--help" || arg === "-h") usage(0);
  else fail(`unknown argument: ${arg}`);
}

function usage(code) {
  const text = [
    "Keep a fork in sync with its upstream.",
    "",
    "Usage: node scripts/sync-upstream.mjs [options]",
    "",
    "Options:",
    "  --upstream <name>   Remote to pull from   (default: upstream, else origin)",
    "  --fork <name>       Remote to push to     (default: fork, else upstream)",
    "  --branch <name>     Branch to sync        (default: current branch)",
    "  --dry-run, -n       Show the plan without merging or pushing",
    "  --allow-dirty       Proceed with uncommitted changes",
    "  --help, -h          Show this help",
    "",
    "Examples:",
    "  npm run sync-upstream",
    "  node scripts/sync-upstream.mjs --dry-run",
    "  node scripts/sync-upstream.mjs --upstream origin --fork fork --branch main",
  ].join("\n");
  console.log(text);
  process.exit(code);
}

function fail(message) {
  console.error(`sync-upstream: ${message}`);
  process.exit(1);
}

function git(argv) {
  const run = spawnSync("git", argv, {
    encoding: "utf-8",
    windowsHide: true,
  });
  return {
    code: run.status ?? 1,
    out: (run.stdout ?? "").trim(),
    err: (run.stderr ?? "").trim(),
    missing: run.error != null,
  };
}

function must(argv) {
  const r = git(argv);
  if (r.missing) fail(`could not run git (${r.code}) - is git installed and on PATH?`);
  if (r.code !== 0) fail(r.err || r.out || `git ${argv.join(" ")} failed`);
  return r.out;
}

// --- resolve remotes -------------------------------------------------------
const remotes = must(["remote"]).split(/\r?\n/).filter(Boolean);
if (remotes.length === 0) fail("this repository has no remotes");

let upstream = opts.upstream;
if (!upstream) {
  if (remotes.includes("upstream")) upstream = "upstream";
  else if (remotes.includes("origin")) upstream = "origin";
  else fail(`no upstream remote found (have: ${remotes.join(", ")})`);
}

let fork = opts.fork;
if (!fork) fork = remotes.includes("fork") ? "fork" : upstream;

for (const [label, name] of [["upstream", upstream], ["fork", fork]]) {
  if (!remotes.includes(name)) {
    fail(`${label} remote '${name}' does not exist (have: ${remotes.join(", ")})`);
  }
}
if (fork === upstream) {
  console.warn(`note: upstream and fork are both '${upstream}'; pushing will go there too.`);
}

// --- resolve branch --------------------------------------------------------
const branch = opts.branch || must(["rev-parse", "--abbrev-ref", "HEAD"]);
if (branch === "HEAD") fail("detached HEAD; pass --branch <name>");

const dirty = must(["status", "--porcelain"]).split(/\r?\n/).filter(Boolean);
if (dirty.length > 0 && !opts.allowDirty) {
  fail("working tree has uncommitted changes; commit or stash them first (or pass --allow-dirty)");
}

const ref = `${upstream}/${branch}`;
const lsRemote = git(["rev-parse", "--verify", "--quiet", ref]);
if (lsRemote.code !== 0) fail(`branch '${branch}' does not exist on remote '${upstream}'`);

console.log(`upstream : ${upstream}/${branch}`);
console.log(`fork     : ${fork}/${branch}`);
console.log(`branch   : ${branch}`);
if (opts.dryRun) console.log("mode     : dry run");
console.log("");

// --- fetch & merge ---------------------------------------------------------
console.log(`fetching ${upstream} ...`);
must(["fetch", upstream, "--prune"]);

const behind = Number(must(["rev-list", "--count", `HEAD..${ref}`]));
if (behind === 0) {
  console.log(`already contains ${ref}; nothing to pull.`);
} else if (opts.dryRun) {
  console.log(`would merge ${behind} commit(s) from ${ref}.`);
} else {
  const ff = git(["merge", "--ff-only", ref]);
  if (ff.code === 0) {
    console.log(`fast-forwarded ${behind} commit(s) from ${ref}.`);
  } else {
    console.log(`history diverged; merging ${behind} commit(s) from ${ref} ...`);
    const merge = git(["merge", "--no-edit", "--no-ff", ref]);
    if (merge.code !== 0) {
      console.error(merge.err || merge.out);
      fail(
        "merge failed - resolve conflicts, then `git add -A && git commit`, or run `git merge --abort`.",
      );
    }
    console.log("created a merge commit.");
  }
}

// --- push to the fork ------------------------------------------------------
const forkRef = `${fork}/${branch}`;
if (fork !== upstream) must(["fetch", fork, "--prune", "--quiet"]);

const forkHasBranch = git(["rev-parse", "--verify", "--quiet", forkRef]).code === 0;
const pushCount = forkHasBranch
  ? Number(must(["rev-list", "--count", `${forkRef}..HEAD`]))
  : null;

if (opts.dryRun) {
  if (!forkHasBranch) console.log(`would create ${forkRef} and push ${branch}.`);
  else if (pushCount === 0) console.log(`${forkRef} is already up to date; nothing to push.`);
  else console.log(`would push ${pushCount} commit(s) to ${forkRef}.`);
  process.exit(0);
}

if (forkHasBranch && pushCount === 0) {
  console.log(`${forkRef} is already up to date; nothing to push.`);
  process.exit(0);
}

console.log(
  pushCount === null
    ? `creating ${forkRef} and pushing ${branch} ...`
    : `pushing ${pushCount} commit(s) to ${forkRef} ...`,
);
const push = git(["push", fork, `HEAD:${branch}`]);
if (push.code !== 0) {
  console.error(push.err || push.out);
  fail(
    "push failed - check that you are authenticated for the fork remote and that the branch is not protected.",
  );
}

const head = must(["rev-parse", "--short", "HEAD"]);
console.log("");
console.log(`done: ${fork}/${branch} is at ${head} and contains ${ref}.`);
