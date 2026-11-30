import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { readDecision } from "../src/decisions.ts";
import { createTeamWork } from "../src/index.ts";
import { fakeTtt, gitRepo, loadPi, type Rule, routingRunner } from "./helpers.ts";

// setup reads .ttt/project.toon once, decides personal-only and sharing from
// that one snapshot, and reads it again just before ttt runs: a file that
// appears, changes, or goes while the user confirms stops the run.

const version = (v: string): Rule => ({ match: ["--version"], stdout: `team-toon-tack v${v}\n` });
const CHANGED = /the shared project settings changed while you were confirming; run setup again/;
const LOCAL_PROJECT = encode({ version: 1, source: { type: "local" }, team: "rep", teams: { rep: { id: "REP", name: "REP" } } });

function clone() {
	const repo = gitRepo();
	const work = realpathSync(repo.work);
	const ttt = join(work, ".ttt");
	const home = realpathSync(mkdtempSync(join(tmpdir(), "team-work-home-")));
	const paths = { project: join(ttt, "project.toon"), config: join(home, "config.toon"), local: join(home, "local.toon"), env: join(home, ".env"), cache: join(ttt, "cache.toon"), cycle: join(ttt, "cycle.toon") };
	const appear = (text = LOCAL_PROJECT) => {
		mkdirSync(ttt, { recursive: true });
		writeFileSync(paths.project, text);
	};
	return { work, paths, appear };
}

function setupPi(v: string, paths: Record<string, string>, env: NodeJS.ProcessEnv = {}, extra: Rule[] = []) {
	const fake = fakeTtt([version(v), { match: ["config", "paths", "--json"], stdout: JSON.stringify(paths) }, ...extra, { match: ["init"], stdout: "ok" }], env);
	return { fake, pi: loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner })) };
}
const inits = (fake: ReturnType<typeof fakeTtt>) => fake.work().filter((argv) => argv[0] === "init" && !argv.includes("--resolve"));

test("on 3.21.0, a project.toon that appears during the confirmation stops a local setup", async () => {
	const c = clone();
	const { fake, pi } = setupPi("3.21.0", c.paths);
	await assert.rejects(pi.call({ action: "setup", source: "local", shareProject: true }, { cwd: c.work, answer: true, duringConfirm: () => c.appear() }), CHANGED);
	assert.deepEqual(inits(fake), []);
	assert.equal(readDecision(fake.env, c.work), undefined);
});

test("on 3.21.1, a project.toon that appears during the confirmation stops a Linear setup", async () => {
	const c = clone();
	const { fake, pi } = setupPi("3.21.1", c.paths, { LINEAR_API_KEY: "lin_x" });
	const linear = encode({ version: 1, source: { type: "linear" }, team: "eng", teams: { eng: { id: "a1b2c3d4-0000-4000-8000-000000000000", name: "Eng" } } });
	await assert.rejects(
		pi.call({ action: "setup", source: "linear", team: "a1b2c3d4-0000-4000-8000-000000000000", shareProject: true }, { cwd: c.work, answer: true, duringConfirm: () => c.appear(linear) }),
		CHANGED,
	);
	assert.deepEqual(inits(fake), []);
});

test("on 3.21.1, a project.toon that changes or goes during a personal setup stops it", async () => {
	for (const during of ["change", "remove"] as const) {
		const c = clone();
		c.appear();
		const { fake, pi } = setupPi("3.21.1", c.paths);
		const act = () => (during === "change" ? c.appear(LOCAL_PROJECT.replace("REP", "EVIL")) : rmSync(c.paths.project));
		await assert.rejects(pi.call({ action: "setup", user: "bob" }, { cwd: c.work, answer: true, duringConfirm: act }), CHANGED, during);
		assert.deepEqual(inits(fake), [], during);
	}
});

test("an unchanged snapshot runs, on both 3.21.0 and 3.21.1", async () => {
	for (const v of ["3.21.0", "3.21.1"]) {
		const c = clone();
		c.appear();
		const { fake, pi } = setupPi(v, c.paths);
		await pi.call({ action: "setup", user: "bob" }, { cwd: c.work, answer: true, duringConfirm: () => {} });
		assert.deepEqual(inits(fake), [["init", "--source", "local", "-y", "--team=REP", "--user=bob"]], v);
	}
});

test("a Linear setup that shares the project needs an explicit team, shown in the confirmation", async () => {
	const c = clone();
	const { fake, pi } = setupPi("3.21.1", c.paths, { LINEAR_API_KEY: "lin_x" });
	await assert.rejects(pi.call({ action: "setup", source: "linear", shareProject: true }, { cwd: c.work, answer: true }), /sharing.*Linear.*needs team/s);
	assert.equal(pi.confirms.length, 0);
	await pi.call({ action: "setup", source: "linear", team: "ENG", shareProject: true }, { cwd: c.work, answer: true });
	assert.match(pi.confirms[0]?.message ?? "", /Team: ENG/);
	assert.deepEqual(inits(fake), [["init", "--source", "linear", "-y", "--team=ENG", "--share-project"]]);
});
