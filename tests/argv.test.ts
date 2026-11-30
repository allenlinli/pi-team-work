import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { createTeamWork } from "../src/index.ts";
import { fakeTtt, gitRepo, loadPi, type Rule, routingRunner } from "./helpers.ts";

// Every value that comes from the user or a repo file goes to ttt (and gh or
// glab) as one `--flag=value` argument, after it is trimmed and checked, so
// no value can become a flag of its own: ttt's global parser would read
// `--dir` or `--help` in a separate argument.

const V321: Rule = { match: ["--version"], stdout: "team-toon-tack v3.21.0\n" };
const GH_LABELS = JSON.stringify([{ name: "status: doing" }, { name: "type: feature" }]);

function setupPi(rules: Rule[], env: NodeJS.ProcessEnv = {}) {
	const fake = fakeTtt([V321, ...rules, { match: ["init"], stdout: "ok" }], env);
	return { fake, pi: loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner })) };
}
const inits = (fake: ReturnType<typeof fakeTtt>) => fake.work().filter((argv) => argv[0] === "init");

function github() {
	const repo = gitRepo();
	repo.git(repo.work, "remote", "set-url", "origin", "git@github.com:acme/app.git");
	writeFileSync(join(repo.work, ".gitignore"), ".ttt/\n");
	return repo;
}

function shared(project: Record<string, unknown>) {
	const repo = gitRepo();
	const ttt = join(realpathSync(repo.work), ".ttt");
	mkdirSync(ttt);
	writeFileSync(join(ttt, "project.toon"), encode(project));
	const home = realpathSync(mkdtempSync(join(tmpdir(), "team-work-home-")));
	const paths = { project: join(ttt, "project.toon"), config: join(home, "config.toon"), local: join(home, "local.toon"), env: join(home, ".env"), cache: join(ttt, "cache.toon"), cycle: join(ttt, "cycle.toon") };
	return { repo, rule: { match: ["config", "paths", "--json"], stdout: JSON.stringify(paths) } as Rule };
}

test("full GitHub setup passes every value as --flag=value", async () => {
	const repo = github();
	const { fake, pi } = setupPi([{ match: ["gh", "label", "list"], stdout: GH_LABELS }], { GH_TOKEN: "ghp_x" });
	await pi.call(
		{ action: "setup", source: "github", user: "  bob ", key: "APP", auth: "token", labels: { inProgress: { name: " status: doing " }, inReview: { name: "type: feature" } } },
		{ cwd: repo.work, answer: true },
	);
	assert.deepEqual(fake.work().find((argv) => argv[0] === "gh"), ["gh", "label", "list", "--repo=acme/app", "--json", "name,color,description", "--limit", "500"]);
	assert.deepEqual(inits(fake), [
		[
			"init",
			"--source",
			"github",
			"-y",
			"--repo=acme/app",
			"--key=APP",
			"--user=bob",
			"--in-progress-label=status: doing",
			"--in-review-label=type: feature",
			"--auth=token",
			"--token-env=GH_TOKEN",
			"--json",
			"--no-share-project",
		],
	]);
});

test("a local board's team and user are trimmed and passed as --flag=value", async () => {
	const repo = gitRepo();
	const { fake, pi } = setupPi([]);
	await pi.call({ action: "setup", source: "local", team: " mp ", user: " weihung " }, { cwd: repo.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "local", "-y", "--team=mp", "--user=weihung", "--no-share-project"]]);
});

for (const [name, params] of [
	["user", { source: "local", user: "  --dir=/tmp/elsewhere" }],
	["team", { source: "local", team: " -h" }],
	["repo", { source: "github", repo: "\t--help" }],
	["host", { source: "github", repo: "acme/app", host: " --dir=/x" }],
	["key", { source: "github", key: " -y" }],
] as const) {
	test(`a ${name} that starts with "-" after trimming is refused, and nothing runs`, async () => {
		const repo = github();
		const { fake, pi } = setupPi([{ match: ["gh", "label", "list"], stdout: GH_LABELS }]);
		await assert.rejects(pi.call({ action: "setup", ...params }, { cwd: repo.work, answer: true }), new RegExp(`${name} must not start with "-"`));
		assert.deepEqual(inits(fake), []);
		assert.equal(pi.confirms.length, 0);
	});
}

test("personal setup trims, then checks, the user: a leading-space flag is refused", async () => {
	const s = shared({ version: 1, source: { type: "local" }, team: "rep", teams: { rep: { id: "REP", name: "REP" } } });
	const { fake, pi } = setupPi([s.rule]);
	await assert.rejects(pi.call({ action: "setup", user: " --dir=/tmp/x" }, { cwd: s.repo.work, answer: true }), /user must not start with "-"/);
	assert.deepEqual(inits(fake), []);
	await pi.call({ action: "setup", user: " bob " }, { cwd: s.repo.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "local", "-y", "--team=REP", "--user=bob"]]);
});

test("personal setup passes the shared forge target as --flag=value, even one starting with '-'", async () => {
	const s = shared({ version: 1, source: { type: "gitlab", gitlab: { host: "git.acme.dev", project: "-grp/app" } }, team: "app", teams: { app: { id: "APP", name: "app" } } });
	const { fake, pi } = setupPi([s.rule]);
	await pi.call({ action: "setup" }, { cwd: s.repo.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "gitlab", "-y", "--project=-grp/app", "--host=git.acme.dev", "--auth=cli"]]);
});

test("Trello resolve trims the board and member before checking them", async () => {
	const repo = gitRepo();
	const { fake, pi } = setupPi([{ match: ["init", "--resolve"], code: 1, stderr: "no board" }], { TRELLO_API_KEY: "k", TRELLO_TOKEN: "t" });
	await assert.rejects(pi.call({ action: "setup", source: "trello", team: " --help", user: "x" }, { cwd: repo.work, answer: true }), /team must not start with "-"/);
	await assert.rejects(pi.call({ action: "setup", source: "trello", team: "  Board ", user: " bob " }, { cwd: repo.work, answer: true }), /no board/);
	assert.deepEqual(inits(fake), [["init", "--source", "trello", "--team=Board", "--user=bob", "--resolve", "--json"]]);
});

// ---- label styling: color, description, and a new name go as one --flag=value each

test("setup styles a created label with --color= and --description= in single arguments", async () => {
	const repo = github();
	const fake = fakeTtt([
		{ match: ["--version"], stdout: "team-toon-tack v3.20.0\n" },
		{ match: ["gh", "label", "list"], stdout: GH_LABELS },
		{ match: ["label", "edit"], stdout: "edited" },
		{ match: ["init"], stdout: JSON.stringify({ labels: { in_progress: { name: "status: new", action: "created" }, in_review: { name: "type: feature", action: "bound" } } }) },
	]);
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	await pi.call(
		{ action: "setup", source: "github", createLabels: true, labels: { inProgress: { name: "status: new", color: "fbca04", description: "--help: someone is on it" }, inReview: { name: "type: feature" } } },
		{ cwd: repo.work, answer: true },
	);
	assert.deepEqual(
		fake.work().filter((argv) => argv[0] === "label"),
		[["label", "edit", "status: new", "--color=fbca04", "--description=--help: someone is on it"]],
	);
});

test("the labels action passes --name=, --color=, and --description= as single arguments", async () => {
	const fake = fakeTtt([{ match: ["label", "--help"], stdout: "bind" }, { match: ["label"], stdout: "done\n" }]);
	const pi = loadPi(fake.env);
	await pi.call({ action: "labels", op: "create", name: "status: x", color: "1D76DB", description: "-y means yes" }, { answer: true });
	await pi.call({ action: "labels", op: "edit", name: "status: x", newName: "status: y", description: "--dir=/tmp" }, { answer: true });
	assert.deepEqual(
		fake.work().filter((argv) => argv[0] === "label" && argv[1] !== "--help"),
		[
			["label", "create", "status: x", "--color=1d76db", "--description=-y means yes"],
			["label", "edit", "status: x", "--name=status: y", "--description=--dir=/tmp"],
		],
	);
});
