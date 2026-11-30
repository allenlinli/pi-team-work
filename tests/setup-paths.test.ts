import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readDecision } from "../src/decisions.ts";
import { createTeamWork } from "../src/index.ts";
import { fakeTtt, gitRepo, loadPi, type Rule, routingRunner } from "./helpers.ts";

const VERSION_321 = "team-toon-tack v3.21.0\n";
const VERSION_320 = "team-toon-tack v3.20.0\n";

/** A clone and the 3.21 paths ttt reports for it: personal files in a home folder, the rest in `.ttt`. */
function clone321() {
	const repo = gitRepo();
	const work = realpathSync(repo.work);
	const personal = realpathSync(mkdtempSync(join(tmpdir(), "team-work-home-")));
	const ttt = join(work, ".ttt");
	const paths = {
		project: join(ttt, "project.toon"),
		config: join(personal, "config.toon"),
		local: join(personal, "local.toon"),
		env: join(personal, ".env"),
		cache: join(ttt, "cache.toon"),
		cycle: join(ttt, "cycle.toon"),
	};
	return { repo, work, personal, ttt, paths };
}

function setupPi(rules: Rule[], extraEnv: NodeJS.ProcessEnv = {}) {
	const fake = fakeTtt(rules, extraEnv);
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	return { fake, pi };
}

const rules = (version: string, paths: Record<string, string>): Rule[] => [
	{ match: ["--version"], stdout: version },
	{ match: ["config", "paths", "--json"], stdout: JSON.stringify(paths) },
	{ match: ["init"], stdout: "ok\n" },
];
const initArgv = (fake: ReturnType<typeof fakeTtt>) => fake.work().find((argv) => argv[0] === "init" && !argv.includes("--help")) ?? [];

test("setup keeps project settings local by default, and says so in the confirmation", async () => {
	const c = clone321();
	const { fake, pi } = setupPi(rules(VERSION_321, c.paths));
	await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	assert.deepEqual(initArgv(fake), ["init", "--source", "local", "-y", "--no-share-project"]);
	const message = pi.confirms[0]?.message ?? "";
	assert.match(message, /Share project settings: no \(\.ttt\/project\.toon is not written; pass shareProject: true to make it committable\)/);
	assert.match(message, new RegExp(`Personal settings: ${c.personal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(outside the checkout\\)`));
});

test("shareProject: true passes --share-project and shows it", async () => {
	const c = clone321();
	const { fake, pi } = setupPi(rules(VERSION_321, c.paths));
	await pi.call({ action: "setup", source: "local", shareProject: true }, { cwd: c.work, answer: true });
	assert.ok(initArgv(fake).includes("--share-project"));
	assert.ok(!initArgv(fake).includes("--no-share-project"));
	assert.match(pi.confirms[0]?.message ?? "", /Share project settings: yes \(\.ttt\/project\.toon can be committed; ttt never stages it\)/);
});

test("a ttt without --share-project refuses shareProject: true and passes no share flag otherwise", async () => {
	const c = clone321();
	const { fake, pi } = setupPi(rules(VERSION_320, c.paths));
	await assert.rejects(pi.call({ action: "setup", source: "local", shareProject: true }, { cwd: c.work, answer: true }), /needs ttt ≥3\.21\.0/);
	assert.equal(pi.confirms.length, 0);
	await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	assert.ok(!initArgv(fake).some((a) => a.includes("share-project")), JSON.stringify(initArgv(fake)));
});

test("an existing shared project.toon is kept: no share flag, and shareProject: false is refused", async () => {
	const c = clone321();
	mkdirSync(c.ttt);
	writeFileSync(c.paths.project, "version: 1\nsource:\n  type: local\nteam: rep\nteams:\n  rep:\n    id: REP\n    name: REP\n");
	const { fake, pi } = setupPi(rules(VERSION_321, c.paths));
	await assert.rejects(pi.call({ action: "setup", source: "local", shareProject: false }, { cwd: c.work, answer: true }), /already shared.*untrack/s);
	await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	assert.ok(!initArgv(fake).some((a) => a.includes("share-project")));
	assert.match(pi.confirms[0]?.message ?? "", /Share project settings: already shared \(\.ttt\/project\.toon exists\)/);
});

test("an existing personal config in the home folder is overwritten with --force", async () => {
	const c = clone321();
	writeFileSync(c.paths.config, "source:\n  type: local\n");
	const { fake, pi } = setupPi(rules(VERSION_321, c.paths));
	await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	assert.ok(initArgv(fake).includes("--force"));
	assert.match(pi.confirms[0]?.message ?? "", /This replaces the existing ttt config/);
});

test("setup asks ttt for the paths in the checkout with the workspace pinned", async () => {
	const c = clone321();
	const { fake, pi } = setupPi(rules(VERSION_321, c.paths));
	await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	const lookups = fake.calls().filter((call) => call.argv[0] === "config");
	assert.ok(lookups.length >= 1);
	assert.ok(lookups.every((call) => call.toonDir === c.ttt && realpathSync(call.cwd) === c.work), JSON.stringify(lookups));
});

test("after setup, cache and cycle must be ignored by git; project.toon may be tracked", async () => {
	const c = clone321();
	writeFileSync(join(c.work, ".gitignore"), "# ttt: .ttt project settings\n!/.ttt/\n/.ttt/*\n!/.ttt/project.toon\n.env\n# end ttt settings\n");
	const { pi } = setupPi(rules(VERSION_321, c.paths));
	const { text, details } = await pi.call({ action: "setup", source: "local", shareProject: true }, { cwd: c.work, answer: true });
	assert.match(text, /Ignored by git: \.ttt\/cache\.toon, \.ttt\/cycle\.toon\./);
	assert.match(text, /Personal settings are outside the checkout/);
	assert.match(text, /\.ttt\/project\.toon may be committed/);
	assert.equal(details.ignored, true);
});

test("after setup, an unignored cache or cycle file is named", async () => {
	const c = clone321();
	const { pi } = setupPi(rules(VERSION_321, c.paths));
	const { text, details } = await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	assert.match(text, /NOT ignored by git: \.ttt\/project\.toon, \.ttt\/cache\.toon, \.ttt\/cycle\.toon/);
	assert.equal(details.ignored, false);
});

test("the record's workspace and personal folder follow ttt's paths", async () => {
	const c = clone321();
	const { fake, pi } = setupPi(rules(VERSION_321, c.paths));
	await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	const record = readDecision(fake.env, c.work);
	assert.equal(record?.state, "configured");
	assert.equal(record?.state === "configured" ? record.workspace : undefined, c.ttt);
	assert.equal(record?.state === "configured" ? record.personal : undefined, c.personal);
});

// ---- the local board key, as ttt makes it

test("the local board key is shown as ttt derives it: the folder's first three letters", async () => {
	const c = clone321();
	const { pi } = setupPi(rules(VERSION_321, c.paths));
	await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	assert.match(pi.confirms[0]?.message ?? "", /Board key: WOR \(the first three letters of the folder name, upper-cased\)/);
});

test("a named board key is shown upper-cased, and an existing board keeps its key", async () => {
	const c = clone321();
	const { pi } = setupPi(rules(VERSION_321, c.paths));
	await pi.call({ action: "setup", source: "local", team: "mp" }, { cwd: c.work, answer: true });
	assert.match(pi.confirms[0]?.message ?? "", /Board key: MP\n/);
	mkdirSync(join(c.ttt, "local"), { recursive: true });
	writeFileSync(join(c.ttt, "local", "board.toon"), "team:\n  key: OLD\n");
	await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	assert.match(pi.confirms[1]?.message ?? "", /Board key: the existing board's key \(its tickets keep their numbers\)/);
});

// ---- F011: project.toon is skipped only when shared; inside() compares whole path segments

test("when the project is not shared, an unignored project.toon is named", async () => {
	const c = clone321();
	writeFileSync(join(c.work, ".gitignore"), "/.ttt/*\n!/.ttt/project.toon\n");
	const { pi } = setupPi(rules(VERSION_321, c.paths));
	const { text, details } = await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	assert.match(text, /NOT ignored by git: \.ttt\/project\.toon/);
	assert.equal(details.ignored, false);
});

test("a workspace in a folder whose name starts with '..' is inside the checkout", async () => {
	const c = clone321();
	const ws = join(c.work, "..cfg", "ws");
	const { fake, pi } = setupPi(rules(VERSION_320, c.paths), { TOON_DIR: ws });
	const { text } = await pi.call({ action: "setup", source: "local" }, { cwd: c.work, answer: true });
	assert.ok(!(pi.confirms[0]?.message ?? "").includes("outside the checkout"), pi.confirms[0]?.message);
	assert.match(text, /NOT ignored by git: \.\.cfg\/ws\/project\.toon, \.\.cfg\/ws\/config\.toon/);
	assert.ok(fake.calls().length > 0);
});
