import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { readDecision, writeDecision } from "../src/decisions.ts";
import { createTeamWork } from "../src/index.ts";
import { SECTION, SETUP_MESSAGE } from "../src/prompt.ts";
import { fakeTtt, gitRepo, loadPi, type Rule, routingRunner } from "./helpers.ts";

const VERSION_321 = "team-toon-tack v3.21.0\n";
const VERSION_320 = "team-toon-tack v3.20.0\n";
const VERSION_3211 = "team-toon-tack v3.21.1\n";

const GITHUB_PROJECT = { version: 1, source: { type: "github", github: { host: "github.com", repo: "acme/app", labels: { in_progress: "doing", in_review: "review" } } }, team: "app", teams: { app: { id: "APP", name: "app" } } };

/** A clone of a repo whose first user shared `.ttt/project.toon`; this user has no personal config yet. */
function sharedClone(project: Record<string, unknown> = GITHUB_PROJECT) {
	const repo = gitRepo();
	repo.git(repo.work, "remote", "set-url", "origin", "git@github.com:acme/app.git");
	const work = realpathSync(repo.work);
	const personal = realpathSync(mkdtempSync(join(tmpdir(), "team-work-home-")));
	const ttt = join(work, ".ttt");
	mkdirSync(ttt);
	const paths = {
		project: join(ttt, "project.toon"),
		config: join(personal, "config.toon"),
		local: join(personal, "local.toon"),
		env: join(personal, ".env"),
		cache: join(ttt, "cache.toon"),
		cycle: join(ttt, "cycle.toon"),
	};
	writeFileSync(paths.project, encode(project));
	return { repo, work, personal, ttt, paths };
}

function setupPi(paths: Record<string, string>, extra: Rule[] = [], env: NodeJS.ProcessEnv = {}, version = VERSION_321) {
	const fake = fakeTtt([{ match: ["--version"], stdout: version }, { match: ["config", "paths", "--json"], stdout: JSON.stringify(paths) }, ...extra, { match: ["init"], stdout: "ok\n" }], env);
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	return { fake, pi };
}

const inits = (fake: ReturnType<typeof fakeTtt>) => fake.work().filter((argv) => argv[0] === "init" && !argv.includes("--help"));

// ---- setup in a clone with a shared project.toon

test("a shared GitHub project gets personal-only init: target pin, user, and auth, no label, key, or share flags", async () => {
	const c = sharedClone();
	const { fake, pi } = setupPi(c.paths);
	const { text, details } = await pi.call({ action: "setup" }, { cwd: c.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "github", "-y", "--repo=acme/app", "--auth=cli"]]);
	assert.deepEqual(fake.work().filter((argv) => argv[0] === "gh"), [], "the repo's labels are the team's: nothing reads them");
	const message = pi.confirms[0]?.message ?? "";
	assert.match(message, /Personal setup for the shared project in \.ttt\/project\.toon/);
	assert.match(message, /Shared target: github github\.com\/acme\/app/);
	assert.match(message, /Confirming this target lets your credentials \(the logged-in gh\) go to github\.com for acme\/app/);
	assert.match(text, /ttt is set up/);
	assert.equal(details.personalOnly, true);
	const record = readDecision(fake.env, c.work);
	assert.equal(record?.state === "configured" ? record.target : undefined, "acme/app");
});

test("personal setup passes the user and a checked token variable", async () => {
	const c = sharedClone();
	const { fake, pi } = setupPi(c.paths, [], { WORK_GH_TOKEN: "ghp_x" });
	await pi.call({ action: "setup", user: "bob", auth: "token", tokenEnv: "WORK_GH_TOKEN" }, { cwd: c.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "github", "-y", "--repo=acme/app", "--user=bob", "--auth=token", "--token-env=WORK_GH_TOKEN"]]);
	assert.match(pi.confirms[0]?.message ?? "", /your credentials \(\$WORK_GH_TOKEN\) go to github\.com/);
});

test("personal setup checks tokenEnv like the full setup and never echoes it", async () => {
	const c = sharedClone();
	const { fake, pi } = setupPi(c.paths, [], { GH_TOKEN: "ghp_x" });
	await assert.rejects(pi.call({ action: "setup", auth: "token", tokenEnv: "NOT_SET_TOKEN" }, { cwd: c.work, answer: true }), (error: Error) => {
		assert.match(error.message, /must be one of the variables set/);
		assert.ok(!error.message.includes("NOT_SET_TOKEN"));
		return true;
	});
	assert.deepEqual(inits(fake), []);
});

for (const [name, params, pattern] of [
	["labels", { labels: { inProgress: { name: "x" }, inReview: { name: "y" } } }, /labels.*shared project/s],
	["createLabels", { createLabels: true }, /createLabels.*shared project/s],
	["key", { key: "XYZ" }, /key.*shared project/s],
	["shareProject: false", { shareProject: false }, /already shared/],
	["another repo", { repo: "acme/other" }, /project\.toon sets acme\/app/],
	["another source", { source: "gitlab" }, /project\.toon sets github/],
] as const) {
	test(`personal setup refuses ${name}, and nothing runs`, async () => {
		const c = sharedClone();
		const { fake, pi } = setupPi(c.paths);
		await assert.rejects(pi.call({ action: "setup", ...params }, { cwd: c.work, answer: true }), pattern);
		assert.deepEqual(inits(fake), []);
		assert.equal(pi.confirms.length, 0);
	});
}

test("a self-hosted GitLab target passes its host, and the confirmation names it", async () => {
	const c = sharedClone({ version: 1, source: { type: "gitlab", gitlab: { host: "git.acme.dev", project: "grp/sub/app", labels: { in_progress: "doing" } } }, team: "app", teams: { app: { id: "APP", name: "app" } } });
	const { fake, pi } = setupPi(c.paths);
	await pi.call({ action: "setup" }, { cwd: c.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "gitlab", "-y", "--project=grp/sub/app", "--host=git.acme.dev", "--auth=cli"]]);
	assert.match(pi.confirms[0]?.message ?? "", /go to git\.acme\.dev for grp\/sub\/app/);
});

test("a shared local board pins its team key; nothing leaves the machine", async () => {
	const c = sharedClone({ version: 1, source: { type: "local" }, team: "rep", teams: { rep: { id: "REP", name: "REP" } } });
	const { fake, pi } = setupPi(c.paths);
	await pi.call({ action: "setup", user: "bob" }, { cwd: c.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "local", "-y", "--team=REP", "--user=bob"]]);
	const message = pi.confirms[0]?.message ?? "";
	assert.match(message, /Shared target: local board REP/);
	assert.match(message, /no credentials leave this machine/);
});

test("a shared Trello board needs the member and selects the board by its id", async () => {
	const c = sharedClone({ version: 1, source: { type: "trello" }, team: "b", teams: { b: { id: "5f0a1b2c3d4e", name: "Board" } } });
	const { fake, pi } = setupPi(c.paths, [], { TRELLO_API_KEY: "k", TRELLO_TOKEN: "t" }, VERSION_3211);
	await assert.rejects(pi.call({ action: "setup" }, { cwd: c.work, answer: true }), /needs user \(the member\)/);
	await pi.call({ action: "setup", user: "bob" }, { cwd: c.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "trello", "-y", "--team-id=5f0a1b2c3d4e", "--user=bob"]]);
	assert.match(pi.confirms[0]?.message ?? "", /TRELLO_API_KEY and TRELLO_TOKEN go to Trello for board 5f0a1b2c3d4e/);
});

test("a shared Linear team needs the key in the environment", async () => {
	const c = sharedClone({ version: 1, source: { type: "linear" }, team: "eng", teams: { eng: { id: "a1b2c3d4-0000-4000-8000-000000000000", name: "Eng" } } });
	const { pi } = setupPi(c.paths, [], {}, VERSION_3211);
	await assert.rejects(pi.call({ action: "setup" }, { cwd: c.work, answer: true }), /LINEAR_API_KEY/);
});

test("an existing personal config is replaced with --force, re-pinning the target", async () => {
	const c = sharedClone();
	writeFileSync(c.paths.local, "current_user: bob\nproject_target: old\n");
	const { fake, pi } = setupPi(c.paths);
	await pi.call({ action: "setup" }, { cwd: c.work, answer: true });
	assert.ok(inits(fake)[0]?.includes("--force"));
});

test("a project.toon whose target is not a valid forge host or repo is refused", async () => {
	const c = sharedClone({ ...GITHUB_PROJECT, source: { type: "github", github: { host: "evil.example/x y", repo: "acme/app" } } });
	const { fake, pi } = setupPi(c.paths);
	await assert.rejects(pi.call({ action: "setup" }, { cwd: c.work, answer: true }), /project\.toon is not valid/);
	assert.deepEqual(inits(fake), []);
});

test("a shared project.toon with a ttt older than 3.21 is refused", async () => {
	const c = sharedClone();
	const { fake, pi } = setupPi(c.paths, [], {}, VERSION_320);
	await assert.rejects(pi.call({ action: "setup" }, { cwd: c.work, answer: true }), /needs ttt ≥3\.21\.0/);
	assert.deepEqual(inits(fake), []);
});

// ---- the prompt in such a clone

function promptPi(c: ReturnType<typeof sharedClone>) {
	const fake = fakeTtt([{ match: ["--version"], stdout: VERSION_321 }, { match: ["config", "paths", "--json"], stdout: JSON.stringify(c.paths) }]);
	return { fake, pi: loadPi(fake.env) };
}

test("a shared project without your personal config gets the personal-setup instruction once, not the wizard", async () => {
	const c = sharedClone();
	const { pi } = promptPi(c);
	const first = await pi.beforeAgentStart({ cwd: c.work });
	assert.match(first.sections[SECTION] ?? "", /you: not set up/);
	assert.equal(first.result?.message?.customType, SETUP_MESSAGE);
	const content = first.result?.message?.content ?? "";
	assert.match(content, /shares its ttt settings/);
	assert.match(content, /github acme\/app/);
	assert.match(content, /personal/);
	assert.match(content, /team_work action=setup/);
	assert.match(content, /not the full setup/);
	assert.doesNotMatch(content, /local ttt board/);
	assert.equal((await pi.beforeAgentStart({ cwd: c.work })).result, undefined, "once per session");
});

test("a declined shared project, or one with your personal config, gets no instruction", async () => {
	const declined = sharedClone();
	const a = promptPi(declined);
	writeDecision(a.fake.env, declined.work, { state: "declined", at: "2026-11-30" });
	assert.equal((await a.pi.beforeAgentStart({ cwd: declined.work })).result, undefined);

	const done = sharedClone();
	writeFileSync(done.paths.local, encode({ current_user: "bob", share_project: true }));
	const b = promptPi(done);
	const fired = await b.pi.beforeAgentStart({ cwd: done.work });
	assert.equal(fired.result, undefined);
	assert.match(fired.sections[SECTION] ?? "", /you: bob/);
});

// ---- ttt 3.21.0 does not check a Linear or Trello target against project.toon on a first personal init (fixed in 3.21.1)

for (const [source, project] of [
	["linear", { version: 1, source: { type: "linear" }, team: "eng", teams: { eng: { id: "a1b2c3d4-0000-4000-8000-000000000000", name: "Eng" } } }],
	["trello", { version: 1, source: { type: "trello" }, team: "b", teams: { b: { id: "5f0a1b2c3d4e", name: "Board" } } }],
] as const) {
	test(`personal setup of a shared ${source} target needs ttt ≥3.21.1; a forge target 3.21.0`, async () => {
		const env = { LINEAR_API_KEY: "lin_x", TRELLO_API_KEY: "k", TRELLO_TOKEN: "t" };
		const c = sharedClone(project);
		const { fake, pi } = setupPi(c.paths, [], env, VERSION_321);
		await assert.rejects(pi.call({ action: "setup", user: "bob" }, { cwd: c.work, answer: true }), /needs ttt ≥3\.21\.1/);
		assert.deepEqual(inits(fake), []);
		assert.equal(pi.confirms.length, 0);
		const ok = setupPi(c.paths, [], env, VERSION_3211);
		await ok.pi.call({ action: "setup", user: "bob" }, { cwd: c.work, answer: true });
		assert.equal(inits(ok.fake).length, 1);
	});
}

// ---- a full Linear or Trello setup that shares the project can become a personal init if project.toon appears before the run

test("a Linear setup that passes --share-project needs ttt ≥3.21.1; without sharing 3.21.0 is enough", async () => {
	const repo = gitRepo();
	const env = { LINEAR_API_KEY: "lin_x" };
	const old = fakeTtt([{ match: ["--version"], stdout: VERSION_321 }, { match: ["init"], stdout: "ok" }], env);
	const oldPi = loadPi(old.env, createTeamWork({ env: old.env, runner: routingRunner }));
	await assert.rejects(oldPi.call({ action: "setup", source: "linear", team: "ENG", shareProject: true }, { cwd: repo.work, answer: true }), /needs ttt ≥3\.21\.1/);
	assert.equal(oldPi.confirms.length, 0);
	await oldPi.call({ action: "setup", source: "linear", team: "ENG" }, { cwd: repo.work, answer: true });
	assert.ok(inits(old).at(-1)?.includes("--no-share-project"));
	const fresh = fakeTtt([{ match: ["--version"], stdout: VERSION_3211 }, { match: ["init"], stdout: "ok" }], env);
	const freshPi = loadPi(fresh.env, createTeamWork({ env: fresh.env, runner: routingRunner }));
	await freshPi.call({ action: "setup", source: "linear", team: "ENG", shareProject: true }, { cwd: repo.work, answer: true });
	assert.ok(inits(fresh).at(-1)?.includes("--share-project"));
});

test("a Trello setup that passes --share-project needs ttt ≥3.21.1", async () => {
	const repo = gitRepo();
	const resolved = JSON.stringify({ board: { id: "b1", name: "Board" }, member: { id: "m1", username: "bob" } });
	const fake = fakeTtt([{ match: ["--version"], stdout: VERSION_321 }, { match: ["init", "--resolve"], stdout: resolved }, { match: ["init"], stdout: "ok" }], { TRELLO_API_KEY: "k", TRELLO_TOKEN: "t" });
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	await assert.rejects(pi.call({ action: "setup", source: "trello", team: "Board", user: "bob", shareProject: true }, { cwd: repo.work, answer: true }), /needs ttt ≥3\.21\.1/);
	assert.equal(pi.confirms.length, 0);
});
