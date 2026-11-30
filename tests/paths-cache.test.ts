import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { createTeamWork } from "../src/index.ts";
import { FAKE_TTT, fakeTtt, loadPi, type Rule, routingRunner } from "./helpers.ts";

const V321: Rule = { match: ["--version"], stdout: "team-toon-tack v3.21.0\n" };
const lookups = (fake: ReturnType<typeof fakeTtt>) => fake.calls().filter((c) => c.argv[0] === "config" && c.argv[1] === "paths").length;

/** A 3.21 workspace: `.ttt` in a git checkout, personal files in their own folder. */
function layout(personalHome?: string) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "team-work-cache-")));
	execFileSync("git", ["init", "-q"], { cwd: dir });
	const ttt = join(dir, ".ttt");
	mkdirSync(ttt);
	const personal = personalHome ?? realpathSync(mkdtempSync(join(tmpdir(), "team-work-home-")));
	mkdirSync(personal, { recursive: true });
	const paths = { project: join(ttt, "project.toon"), config: join(personal, "config.toon"), local: join(personal, "local.toon"), env: join(personal, ".env"), cache: join(ttt, "cache.toon"), cycle: join(ttt, "cycle.toon") };
	writeFileSync(paths.config, encode({ source: { type: "local" }, teams: { rep: { id: "REP", name: "REP" } } }));
	return { dir, ttt, personal, paths };
}

test("a different ttt binary (another file, or the same one rebuilt) is asked again", async () => {
	const l = layout();
	const bin = join(mkdtempSync(join(tmpdir(), "team-work-bin-")), "ttt");
	copyFileSync(FAKE_TTT, bin);
	chmodSync(bin, 0o755);
	const fake = fakeTtt([V321, { match: ["config", "paths", "--json"], stdout: JSON.stringify(l.paths) }], { TTT_BIN: bin });
	const pi = loadPi(fake.env);
	await pi.beforeAgentStart({ cwd: l.dir });
	await pi.beforeAgentStart({ cwd: l.dir });
	assert.equal(lookups(fake), 1);
	const later = new Date(Date.now() + 60_000);
	utimesSync(bin, later, later);
	await pi.beforeAgentStart({ cwd: l.dir });
	assert.equal(lookups(fake), 2, "an upgraded binary is asked again");
	fake.env.TTT_BIN = FAKE_TTT;
	await pi.beforeAgentStart({ cwd: l.dir });
	assert.equal(lookups(fake), 3, "another binary is asked again");
});

test("a personal local.toon appearing in the personal folder makes ttt be asked again", async () => {
	const l = layout();
	const fake = fakeTtt([V321, { match: ["config", "paths", "--json"], stdout: JSON.stringify(l.paths) }]);
	const pi = loadPi(fake.env);
	await pi.beforeAgentStart({ cwd: l.dir });
	await pi.beforeAgentStart({ cwd: l.dir });
	assert.equal(lookups(fake), 1);
	writeFileSync(l.paths.local, encode({ current_user: "bob", team: "rep" }));
	await pi.beforeAgentStart({ cwd: l.dir });
	assert.equal(lookups(fake), 2);
});

test("in a legacy layout, personal files appearing where ttt 3.21 keeps them make ttt be asked again", async () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "team-work-cfg-")));
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "team-work-legacy-")));
	const ttt = join(dir, ".ttt");
	mkdirSync(ttt);
	writeFileSync(join(ttt, "config.toon"), encode({ source: { type: "local" }, teams: { mp: { id: "MP", name: "MP" } } }));
	const legacy = { project: join(ttt, "project.toon"), config: join(ttt, "config.toon"), local: join(ttt, "local.toon"), env: join(ttt, ".env"), cache: join(ttt, "cache.toon"), cycle: join(ttt, "cycle.toon") };
	const fake = fakeTtt([V321, { match: ["config", "paths", "--json"], stdout: JSON.stringify(legacy) }], { TTT_CONFIG_HOME: home });
	const pi = loadPi(fake.env);
	await pi.beforeAgentStart({ cwd: dir });
	await pi.beforeAgentStart({ cwd: dir });
	assert.equal(lookups(fake), 1);
	const personal = join(home, "projects", createHash("sha256").update(dir).digest("hex"));
	mkdirSync(personal, { recursive: true });
	writeFileSync(join(personal, "config.toon"), "source:\n  type: local\n");
	await pi.beforeAgentStart({ cwd: dir });
	assert.equal(lookups(fake), 2);
});

test("a setup that ran clears the paths the status line remembered", async () => {
	const l = layout();
	writeFileSync(join(l.dir, ".gitignore"), ".ttt/\n");
	const fake = fakeTtt([V321, { match: ["config", "paths", "--json"], stdout: JSON.stringify(l.paths) }, { match: ["init"], stdout: "ok" }]);
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	await pi.beforeAgentStart({ cwd: l.dir });
	assert.equal(lookups(fake), 1);
	await pi.call({ action: "setup", source: "local" }, { cwd: l.dir, answer: true });
	const afterSetup = lookups(fake);
	await pi.beforeAgentStart({ cwd: l.dir });
	assert.equal(lookups(fake), afterSetup + 1, "the next turn asks ttt again");
	assert.equal(dirname(l.paths.config), l.personal);
});

test("with a custom TOON_DIR, the personal folder ttt would use is keyed by that folder itself", async () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "team-work-cfg-")));
	const cwd = realpathSync(mkdtempSync(join(tmpdir(), "team-work-toon-")));
	const ws = join(cwd, "ws");
	mkdirSync(ws);
	writeFileSync(join(ws, "config.toon"), encode({ source: { type: "local" }, teams: { mp: { id: "MP", name: "MP" } } }));
	const legacy = { project: join(ws, "project.toon"), config: join(ws, "config.toon"), local: join(ws, "local.toon"), env: join(ws, ".env"), cache: join(ws, "cache.toon"), cycle: join(ws, "cycle.toon") };
	const fake = fakeTtt([V321, { match: ["config", "paths", "--json"], stdout: JSON.stringify(legacy) }], { TTT_CONFIG_HOME: home, TOON_DIR: ws });
	const pi = loadPi(fake.env);
	await pi.beforeAgentStart({ cwd });
	await pi.beforeAgentStart({ cwd });
	assert.equal(lookups(fake), 1);
	// ttt's personal-paths.ts: the root is the folder itself unless it is named .ttt.
	const personal = join(home, "projects", createHash("sha256").update(ws).digest("hex"));
	mkdirSync(personal, { recursive: true });
	writeFileSync(join(personal, "local.toon"), "current_user: bob\n");
	await pi.beforeAgentStart({ cwd });
	assert.equal(lookups(fake), 2);
});

test("in a registered linked worktree, the personal folder ttt would use is the main checkout's", async () => {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "team-work-cfg-")));
	const root = realpathSync(mkdtempSync(join(tmpdir(), "team-work-wt-")));
	const main = join(root, "main");
	mkdirSync(main);
	const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
	git(main, "init", "-q");
	git(main, "commit", "-q", "--allow-empty", "-m", "base");
	const tree = join(root, "tree");
	git(main, "worktree", "add", "-q", tree, "-b", "other");
	const ttt = join(tree, ".ttt");
	mkdirSync(ttt);
	writeFileSync(join(ttt, "config.toon"), encode({ source: { type: "local" }, teams: { mp: { id: "MP", name: "MP" } } }));
	const legacy = { project: join(ttt, "project.toon"), config: join(ttt, "config.toon"), local: join(ttt, "local.toon"), env: join(ttt, ".env"), cache: join(ttt, "cache.toon"), cycle: join(ttt, "cycle.toon") };
	const fake = fakeTtt([V321, { match: ["config", "paths", "--json"], stdout: JSON.stringify(legacy) }], { TTT_CONFIG_HOME: home });
	const pi = loadPi(fake.env);
	await pi.beforeAgentStart({ cwd: tree });
	assert.equal(lookups(fake), 1);
	const personal = join(home, "projects", createHash("sha256").update(main).digest("hex"));
	mkdirSync(personal, { recursive: true });
	writeFileSync(join(personal, "config.toon"), "source:\n  type: local\n");
	await pi.beforeAgentStart({ cwd: tree });
	assert.equal(lookups(fake), 2);
});
