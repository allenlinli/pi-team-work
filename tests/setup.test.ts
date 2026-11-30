import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { decisionsPath, readDecision, writeDecision } from "../src/decisions.ts";
import { createTeamWork } from "../src/index.ts";
import { SECTION } from "../src/prompt.ts";
import { capsToon, fakeTtt, gitRepo, loadPi, type Rule, routingRunner, showToon } from "./helpers.ts";

const INIT_HELP_320 = "ttt init\n  --create-labels   Create missing labels\n  --json   Print the result as JSON\n";
const INIT_HELP_319 = "ttt init\n  --in-progress-label <name>   Existing label\n";
const LABEL_HELP = "ttt label list|create|edit|bind\n  bind <in-progress|in-review|canceled> <name>\n";
const GH_LABELS = JSON.stringify([
	{ name: "type: bug", color: "d73a4a", description: "Something is broken" },
	{ name: "type: feature", color: "a2eeef", description: "" },
	{ name: "status: doing", color: "fbca04", description: "" },
]);

function setupPi(rules: Rule[], extraEnv: NodeJS.ProcessEnv = {}) {
	const fake = fakeTtt(rules, extraEnv);
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	return { fake, pi };
}

/** A clone whose origin points at the given GitHub repo, with `.ttt/` ignored. */
function githubClone(remote = "git@github.com:wayne930242/skald.git", ignore = true) {
	const repo = gitRepo();
	repo.git(repo.work, "remote", "set-url", "origin", remote);
	if (ignore) writeFileSync(join(repo.work, ".gitignore"), ".ttt/\n");
	return repo;
}

const initCalls = (calls: string[][]) => calls.filter((argv) => argv[0] === "init" && !argv.includes("--help"));

// ---- the decision record

test("the record lives in the agent dir, written 0600, keyed by project", () => {
	const fake = fakeTtt([]);
	writeDecision(fake.env, "/p/one", { state: "declined", at: "2026-11-30" });
	writeDecision(fake.env, "/p/two", { state: "configured", source: "local", target: "TWO", at: "2026-11-30" });
	assert.equal(decisionsPath(fake.env), join(fake.agentDir, "team-work", "projects.json"));
	assert.equal(statSync(decisionsPath(fake.env)).mode & 0o777, 0o600);
	assert.deepEqual(readDecision(fake.env, "/p/one"), { state: "declined", at: "2026-11-30" });
	writeDecision(fake.env, "/p/one", undefined);
	assert.equal(readDecision(fake.env, "/p/one"), undefined);
	assert.equal(readDecision(fake.env, "/p/two")?.state, "configured");
});

test("decline records the date and the next session's status says declined; forget makes it undecided again", async () => {
	const { fake, pi } = setupPi([]);
	const repo = gitRepo();
	const { text } = await pi.call({ action: "decline" }, { cwd: repo.work });
	assert.match(text, /declined/);
	const record = readDecision(fake.env, repo.work);
	assert.equal(record?.state, "declined");
	assert.match(record?.state === "declined" ? record.at : "", /^\d{4}-\d{2}-\d{2}$/);
	const next = loadPi(fake.env);
	const fired = await next.beforeAgentStart({ cwd: repo.work });
	assert.match(fired.sections[SECTION] ?? "", /^ttt: not set up \(declined \d{4}-\d{2}-\d{2}\)$/);
	assert.equal(fired.result, undefined);

	await pi.call({ action: "forget" }, { cwd: repo.work });
	assert.equal(readDecision(fake.env, repo.work), undefined);
	assert.equal((await loadPi(fake.env).beforeAgentStart({ cwd: repo.work })).sections[SECTION], "ttt: undecided");
	assert.deepEqual(fake.calls(), [], "decline and forget never run ttt");
});

test("the record is not written into the repository", async () => {
	const { pi } = setupPi([]);
	const repo = gitRepo();
	await pi.call({ action: "decline" }, { cwd: repo.work });
	assert.equal(repo.git(repo.work, "status", "--porcelain"), "");
});

// ---- setup: local board

test("setup of a local board runs `ttt init --source local -y` after confirmation and records configured", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["init"], stdout: "✅ Initialization complete!\n" }]);
	const repo = gitRepo();
	writeFileSync(join(repo.work, ".gitignore"), ".ttt/\n");
	const { text } = await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, answer: true });
	assert.deepEqual(initCalls(fake.work()), [["init", "--source", "local", "-y"]]);
	assert.equal(pi.confirms.length, 1);
	assert.match(pi.confirms[0]?.message ?? "", /Source: local board/);
	assert.match(pi.confirms[0]?.message ?? "", /ttt init --source local -y/);
	assert.match(text, /Initialization complete/);
	assert.match(text, /Ignored by git: \.ttt\/config\.toon, \.ttt\/local\.toon, \.ttt\/\.env, \.ttt\/cache\.toon, \.ttt\/cycle\.toon\./);
	const record = readDecision(fake.env, repo.work);
	assert.equal(record?.state, "configured");
	assert.equal(record?.state === "configured" ? record.source : "", "local");
});

test("setup passes the local board's team and user, and --force over an existing config", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["init"], stdout: "ok" }]);
	const repo = gitRepo();
	writeFileSync(join(repo.work, ".gitignore"), ".ttt/\n");
	mkdirSync(join(repo.work, ".ttt"));
	writeFileSync(join(repo.work, ".ttt", "config.toon"), "source:\n  type: local\n");
	await pi.call({ action: "setup", source: "local", team: "MP", user: "weihung" }, { cwd: repo.work, answer: true });
	assert.deepEqual(initCalls(fake.work()), [["init", "--source", "local", "-y", "--team", "MP", "--user", "weihung", "--force"]]);
	assert.match(pi.confirms[0]?.message ?? "", /replaces the existing ttt config/);
});

test("setup runs nothing when the user says no, and without a UI returns the preview", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["init"], stdout: "ok" }]);
	const repo = gitRepo();
	const no = await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, answer: false });
	assert.match(no.text, /did not confirm/);
	const headless = await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, hasUI: false });
	assert.match(headless.text, /ttt init --source local -y/);
	assert.match(headless.text, /nothing ran/);
	assert.deepEqual(initCalls(fake.work()), []);
	assert.equal(readDecision(fake.env, repo.work), undefined);
});

test("setup warns when .ttt/ is not ignored by git", async () => {
	const { pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["init"], stdout: "ok" }]);
	const repo = gitRepo();
	const { text } = await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, answer: true });
	assert.match(text, /NOT ignored by git: \.ttt\/config\.toon/);
});

// ---- setup: forges and labels

test("setup of GitHub without labels lists the repo's labels and proposes names in their style, running no init", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }]);
	const repo = githubClone();
	const { text, details } = await pi.call({ action: "setup", source: "github" }, { cwd: repo.work });
	assert.deepEqual(
		fake.work().find((argv) => argv[0] === "gh"),
		["gh", "label", "list", "--repo", "wayne930242/skald", "--json", "name,color,description", "--limit", "500"],
	);
	assert.deepEqual(initCalls(fake.work()), []);
	assert.equal(details.phase, "labels");
	assert.match(text, /type: bug/);
	assert.match(text, /status: doing/);
	assert.match(text, /status: in progress/, "the proposal follows the repo's `prefix: name` style");
	assert.match(text, /status: in review/);
	assert.match(text, /bind/);
	assert.match(text, /createLabels/);
	assert.equal(pi.confirms.length, 0);
});

test("setup binds existing GitHub labels without --create-labels", async () => {
	const { fake, pi } = setupPi([
		{ match: ["init", "--help"], stdout: INIT_HELP_320 },
		{ match: ["gh", "label", "list"], stdout: GH_LABELS },
		{ match: ["init"], stdout: JSON.stringify({ source: "github", repo: "wayne930242/skald", user: "wayne930242", labels: { in_progress: { name: "status: doing", action: "bound" }, in_review: { name: "type: feature", action: "bound" } } }) },
	]);
	const repo = githubClone();
	const { text } = await pi.call(
		{ action: "setup", source: "github", labels: { inProgress: { name: "status: doing" }, inReview: { name: "type: feature" } } },
		{ cwd: repo.work, answer: true },
	);
	assert.deepEqual(initCalls(fake.work()), [
		["init", "--source", "github", "-y", "--repo", "wayne930242/skald", "--in-progress-label", "status: doing", "--in-review-label", "type: feature", "--auth", "cli", "--json"],
	]);
	const message = pi.confirms[0]?.message ?? "";
	assert.match(message, /Repo: wayne930242\/skald/);
	assert.match(message, /User: the authenticated login/);
	assert.match(message, /In Progress label: status: doing \(bind existing\)/);
	assert.match(message, /Auth: cli/);
	assert.match(text, /status: doing: bound/);
	const record = readDecision(fake.env, repo.work);
	assert.deepEqual(record?.state === "configured" ? [record.source, record.target] : [], ["github", "wayne930242/skald"]);
});

test("setup refuses a label the repo lacks unless createLabels is set", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }]);
	const repo = githubClone();
	await assert.rejects(
		pi.call({ action: "setup", source: "github", labels: { inProgress: { name: "status: in progress" }, inReview: { name: "status: doing" } } }, { cwd: repo.work, answer: true }),
		/status: in progress.*not a label of wayne930242\/skald.*createLabels/s,
	);
	assert.deepEqual(initCalls(fake.work()), []);
});

test("setup creates new labels with --create-labels, then sets the colors it proposed", async () => {
	const { fake, pi } = setupPi([
		{ match: ["init", "--help"], stdout: INIT_HELP_320 },
		{ match: ["label", "--help"], stdout: LABEL_HELP },
		{ match: ["gh", "label", "list"], stdout: GH_LABELS },
		{ match: ["label", "edit"], stdout: "edited" },
		{
			match: ["init"],
			stdout: JSON.stringify({ source: "github", repo: "wayne930242/skald", user: "wayne930242", labels: { in_progress: { name: "status: in progress", action: "created" }, in_review: { name: "status: doing", action: "bound" } } }),
		},
	]);
	const repo = githubClone();
	const { text } = await pi.call(
		{
			action: "setup",
			source: "github",
			user: "wayne930242",
			createLabels: true,
			labels: { inProgress: { name: "status: in progress", color: "#FBCA04", description: "Someone is on it" }, inReview: { name: "status: doing" } },
		},
		{ cwd: repo.work, answer: true },
	);
	assert.deepEqual(initCalls(fake.work()), [
		[
			"init",
			"--source",
			"github",
			"-y",
			"--repo",
			"wayne930242/skald",
			"--user",
			"wayne930242",
			"--in-progress-label",
			"status: in progress",
			"--in-review-label",
			"status: doing",
			"--auth",
			"cli",
			"--create-labels",
			"--json",
		],
	]);
	assert.deepEqual(
		fake.work().filter((argv) => argv[0] === "label" && argv[1] === "edit"),
		[["label", "edit", "status: in progress", "--color", "fbca04", "--description", "Someone is on it"]],
	);
	const message = pi.confirms[0]?.message ?? "";
	assert.match(message, /In Progress label: status: in progress \(create, color fbca04\)/);
	assert.match(message, /In Review label: status: doing \(bind existing\)/);
	assert.match(text, /status: in progress: created/);
});

test("setup refuses createLabels on a ttt without --create-labels, naming 3.20.0, and never calls gh to create", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }]);
	const repo = githubClone();
	await assert.rejects(
		pi.call({ action: "setup", source: "github", createLabels: true, labels: { inProgress: { name: "status: in progress" }, inReview: { name: "status: in review" } } }, { cwd: repo.work, answer: true }),
		/needs ttt ≥3\.20\.0/,
	);
	assert.deepEqual(
		fake.work().filter((argv) => argv[0] === "gh" && argv[2] !== "list"),
		[],
	);
	assert.deepEqual(initCalls(fake.work()), []);
});

test("setup of GitLab maps the project, token auth, and the canceled label", async () => {
	const { fake, pi } = setupPi([
		{ match: ["init", "--help"], stdout: INIT_HELP_320 },
		{ match: ["glab", "label", "list"], stdout: JSON.stringify([{ name: "Doing" }, { name: "Review" }, { name: "Won't do" }]) },
		{ match: ["init"], stdout: "{}" },
	], { GITLAB_TOKEN: "glpat-test-only" });
	const repo = githubClone("https://gitlab.com/group/sub/mp.git");
	await pi.call(
		{
			action: "setup",
			source: "gitlab",
			auth: "token",
			tokenEnv: "GITLAB_TOKEN",
			labels: { inProgress: { name: "Doing" }, inReview: { name: "Review" }, canceled: { name: "Won't do" } },
		},
		{ cwd: repo.work, answer: true },
	);
	assert.deepEqual(fake.work().find((argv) => argv[0] === "glab"), ["glab", "label", "list", "--repo", "group/sub/mp", "--output", "json", "--per-page", "100"]);
	assert.deepEqual(initCalls(fake.work()), [
		[
			"init",
			"--source",
			"gitlab",
			"-y",
			"--project",
			"group/sub/mp",
			"--in-progress-label",
			"Doing",
			"--in-review-label",
			"Review",
			"--canceled-label",
			"Won't do",
			"--auth",
			"token",
			"--token-env",
			"GITLAB_TOKEN",
			"--json",
		],
	]);
	assert.match(pi.confirms[0]?.message ?? "", /Auth: token from \$GITLAB_TOKEN/);
});

test("setup refuses a token value where an env var name belongs", async () => {
	const { pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }]);
	const repo = githubClone();
	await assert.rejects(pi.call({ action: "setup", source: "github", auth: "token", tokenEnv: "ghp_abc123secret" }, { cwd: repo.work }), /tokenEnv must name an environment variable/);
});

test("setup of Linear refuses without its key in the environment, and never takes a key argument", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }]);
	const repo = gitRepo();
	await assert.rejects(pi.call({ action: "setup", source: "linear", team: "MP" }, { cwd: repo.work, answer: true }), /LINEAR_API_KEY/);
	assert.deepEqual(initCalls(fake.work()), []);
});

test("setup of Linear with its key in the environment passes team and user only", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["init"], stdout: "ok" }], { LINEAR_API_KEY: "lin_test" });
	const repo = gitRepo();
	writeFileSync(join(repo.work, ".gitignore"), ".ttt/\n");
	await pi.call({ action: "setup", source: "linear", team: "MP", user: "alice@example.com" }, { cwd: repo.work, answer: true });
	assert.deepEqual(initCalls(fake.work()), [["init", "--source", "linear", "-y", "--team", "MP", "--user", "alice@example.com"]]);
	assert.ok(!JSON.stringify(fake.work()).includes("lin_test"));
});

test("setup runs ttt init in the checkout's top folder", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["init"], stdout: "ok" }]);
	const repo = gitRepo();
	mkdirSync(join(repo.work, "sub"));
	await pi.call({ action: "setup", source: "local" }, { cwd: join(repo.work, "sub"), answer: true });
	const init = fake.calls().find((c) => c.argv[0] === "init" && !c.argv.includes("--help"));
	assert.ok(init?.cwd.endsWith("/work"), init?.cwd);
});

test("the record file keeps other projects when one changes", () => {
	const fake = fakeTtt([]);
	const dir = mkdtempSync(join(tmpdir(), "x-"));
	writeDecision(fake.env, `${dir}/a`, { state: "declined", at: "2026-11-30" });
	writeDecision(fake.env, `${dir}/b`, { state: "declined", at: "2026-11-29" });
	const doc = JSON.parse(readFileSync(decisionsPath(fake.env), "utf8"));
	assert.deepEqual(Object.keys(doc.projects).sort(), [`${dir}/a`, `${dir}/b`]);
});

// ---- F003: one resolved workspace for the preview, the overwrite check, the run, the status line, and the record

test("with TOON_DIR set, setup previews, checks, runs, and records that workspace, not the checkout's", async () => {
	const elsewhere = mkdtempSync(join(tmpdir(), "team-work-toon-"));
	const toon = join(elsewhere, "ws");
	mkdirSync(toon);
	writeFileSync(join(toon, "config.toon"), "source:\n  type: local\n");
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["init"], stdout: "ok" }], { TOON_DIR: toon, LINEAR_TOON_DIR: "/somewhere/else" });
	const repo = gitRepo();
	await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, answer: true });
	const message = pi.confirms[0]?.message ?? "";
	assert.match(message, new RegExp(`Workspace: ${toon.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.*TOON_DIR`));
	assert.match(message, /replaces the existing ttt config/);
	const init = fake.calls().find((c) => c.argv[0] === "init" && !c.argv.includes("--help"));
	assert.deepEqual(init?.argv, ["init", "--source", "local", "-y", "--force"]);
	assert.equal(init?.toonDir, toon, "the run is pinned to the previewed workspace");
	assert.equal(init?.linearToonDir, null);
	const record = readDecision(fake.env, repo.work);
	assert.equal(record?.state === "configured" ? record.workspace : undefined, toon);
});

test("with TOON_DIR pointing at a new workspace, the checkout's own config is not overwritten", async () => {
	const toon = join(mkdtempSync(join(tmpdir(), "team-work-toon-")), "ws");
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["init"], stdout: "ok" }], { TOON_DIR: toon });
	const repo = gitRepo();
	mkdirSync(join(repo.work, ".ttt"));
	writeFileSync(join(repo.work, ".ttt", "config.toon"), "source:\n  type: local\n");
	await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, answer: true });
	assert.deepEqual(initCalls(fake.work()), [["init", "--source", "local", "-y"]]);
	assert.doesNotMatch(pi.confirms[0]?.message ?? "", /replaces/);
	assert.match(pi.confirms[0]?.message ?? "", /outside the checkout/);
});

test("LINEAR_TOON_DIR, relative, resolves against the session folder as ttt does", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["init"], stdout: "ok" }], { LINEAR_TOON_DIR: "config/ttt" });
	const repo = gitRepo();
	await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, answer: true });
	const init = fake.calls().find((c) => c.argv[0] === "init" && !c.argv.includes("--help"));
	assert.ok(init?.toonDir?.endsWith("/work/config/ttt"), String(init?.toonDir));
	assert.match(pi.confirms[0]?.message ?? "", /Workspace: .*\/work\/config\/ttt \(from \$LINEAR_TOON_DIR\)/);
});

test("without TOON_DIR the run is pinned to the checkout's .ttt", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_319 }, { match: ["init"], stdout: "ok" }]);
	const repo = gitRepo();
	await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, answer: true });
	const init = fake.calls().find((c) => c.argv[0] === "init" && !c.argv.includes("--help"));
	assert.ok(init?.toonDir?.endsWith("/work/.ttt"), String(init?.toonDir));
});

test("the status line reads the TOON_DIR workspace", async () => {
	const toon = join(mkdtempSync(join(tmpdir(), "team-work-toon-")), "ws");
	mkdirSync(toon);
	writeFileSync(join(toon, "config.toon"), "source:\n  type: local\nteams:\n  mp:\n    id: MP\n    name: MP\n");
	const fake = fakeTtt([], { TOON_DIR: toon });
	const repo = gitRepo();
	assert.match((await loadPi(fake.env).beforeAgentStart({ cwd: repo.work })).sections[SECTION] ?? "", /^ttt: local board MP/);
});

// ---- F004: tokenEnv is checked at least as strictly as ttt's forge/auth.ts, and never echoed

for (const bad of ["GHP_ABCDEF1234567890", "GITHUB_PAT_11ABCDEF", "GLPAT-XYZ123", "GHO_TOKEN_LIKE", "ghs_lowercase", "MY TOKEN", `A${"B".repeat(80)}`]) {
	test(`setup refuses tokenEnv ${JSON.stringify(bad.slice(0, 12))}… without echoing it, before reading labels or previewing`, async () => {
		const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }]);
		const repo = githubClone();
		await assert.rejects(
			pi.call({ action: "setup", source: "github", auth: "token", tokenEnv: bad, labels: { inProgress: { name: "status: doing" }, inReview: { name: "type: feature" } } }, { cwd: repo.work, answer: true }),
			(error: Error) => {
				assert.match(error.message, /tokenEnv must name an environment variable/);
				assert.ok(!error.message.includes(bad), "the input is not echoed");
				return true;
			},
		);
		assert.deepEqual(fake.work().filter((argv) => argv[0] !== "init" || !argv.includes("--help")), []);
		assert.equal(pi.confirms.length, 0);
	});
}

test("a tokenEnv refusal offers the token variables already set, by name only", async () => {
	const { pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }], { GH_TOKEN: "ghp_secretvalue1", WORK_GITHUB_TOKEN: "ghp_secretvalue2", UNRELATED: "x" });
	const repo = githubClone();
	await assert.rejects(pi.call({ action: "setup", source: "github", auth: "token", tokenEnv: "ghp_pasted" }, { cwd: repo.work }), (error: Error) => {
		assert.match(error.message, /set in pi's environment: GH_TOKEN, WORK_GITHUB_TOKEN/);
		assert.doesNotMatch(error.message, /secretvalue|UNRELATED|ghp_pasted/);
		return true;
	});
});

test("the label step offers the token variables already set for token auth", async () => {
	const { pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }], { GITHUB_TOKEN: "ghp_secretvalue" });
	const repo = githubClone();
	const { text, details } = await pi.call({ action: "setup", source: "github" }, { cwd: repo.work });
	assert.match(text, /Token variables set in pi's environment: GITHUB_TOKEN/);
	assert.doesNotMatch(text, /secretvalue/);
	assert.deepEqual(details.tokenEnvChoices, ["GITHUB_TOKEN"]);
});

// ---- F005: Trello's board and member are resolved through ttt and shown before the confirmation

const TRELLO_ENV = { TRELLO_API_KEY: "k-test", TRELLO_TOKEN: "t-test" };
const INIT_HELP_RESOLVE = `${INIT_HELP_320}  --resolve   Resolve the board and member, write nothing\n  --team-id <id>   The board id\n  --user-id <id>   The member id\n`;
const RESOLVED = JSON.stringify({ board: { id: "5f1b2c", name: "Skald Dev" }, member: { id: "m77", username: "wayne930242", fullName: "Wei Hung" } });

test("Trello setup needs both the board and the member", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_RESOLVE }], TRELLO_ENV);
	const repo = gitRepo();
	await assert.rejects(pi.call({ action: "setup", source: "trello", team: "Skald Dev" }, { cwd: repo.work, answer: true }), /Trello needs team \(the board\) and user \(the member\)/);
	await assert.rejects(pi.call({ action: "setup", source: "trello", user: "wayne930242" }, { cwd: repo.work, answer: true }), /Trello needs team/);
	assert.deepEqual(fake.work().filter((argv) => !argv.includes("--help")), []);
});

test("Trello setup on a ttt without init --resolve refuses naming 3.20.0", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }], TRELLO_ENV);
	const repo = gitRepo();
	await assert.rejects(pi.call({ action: "setup", source: "trello", team: "Skald Dev", user: "wayne930242" }, { cwd: repo.work, answer: true }), /needs ttt ≥3\.20\.0/);
	assert.deepEqual(fake.work().filter((argv) => !argv.includes("--help")), []);
});

test("a Trello board or member that matches none is refused with ttt's candidates, before any confirmation", async () => {
	const { fake, pi } = setupPi(
		[
			{ match: ["init", "--help"], stdout: INIT_HELP_RESOLVE },
			{ match: ["init", "--resolve"], code: 1, stderr: 'Error: no board named "Skald Dve". Boards: Skald Dev, Personal\n' },
			{ match: ["init"], stdout: "ok" },
		],
		TRELLO_ENV,
	);
	const repo = gitRepo();
	await assert.rejects(pi.call({ action: "setup", source: "trello", team: "Skald Dve", user: "wayne930242" }, { cwd: repo.work, answer: true }), /Boards: Skald Dev, Personal/);
	assert.equal(pi.confirms.length, 0);
	assert.deepEqual(initCalls(fake.work()).filter((argv) => !argv.includes("--resolve")), []);
	assert.equal(readDecision(fake.env, repo.work), undefined);
});

test("Trello setup shows the resolved board and member ids, then runs init by those ids", async () => {
	const { fake, pi } = setupPi(
		[{ match: ["init", "--help"], stdout: INIT_HELP_RESOLVE }, { match: ["init", "--resolve"], stdout: RESOLVED }, { match: ["init"], stdout: "ok" }],
		TRELLO_ENV,
	);
	const repo = gitRepo();
	writeFileSync(join(repo.work, ".gitignore"), ".ttt/\n");
	await pi.call({ action: "setup", source: "trello", team: "skald dev", user: "WAYNE930242" }, { cwd: repo.work, answer: true });
	assert.deepEqual(initCalls(fake.work()), [
		["init", "--source", "trello", "--team=skald dev", "--user=WAYNE930242", "--resolve", "--json"],
		["init", "--source", "trello", "-y", "--team-id=5f1b2c", "--user-id=m77"],
	]);
	const message = pi.confirms[0]?.message ?? "";
	assert.match(message, /Board: Skald Dev \(id 5f1b2c\)/);
	assert.match(message, /Member: Wei Hung \(@wayne930242, id m77\)/);
	const record = readDecision(fake.env, repo.work);
	assert.deepEqual(record?.state === "configured" ? [record.source, record.target] : [], ["trello", "5f1b2c"]);
	assert.ok(!JSON.stringify(fake.work()).includes("t-test"), "no key or token in argv");
});

test("Trello setup on a ttt with --resolve but without --team-id/--user-id refuses naming 3.20.0", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: `${INIT_HELP_320}  --resolve   Resolve\n` }], TRELLO_ENV);
	const repo = gitRepo();
	await assert.rejects(pi.call({ action: "setup", source: "trello", team: "Skald Dev", user: "wayne930242" }, { cwd: repo.work, answer: true }), /needs ttt ≥3\.20\.0/);
	assert.deepEqual(fake.work().filter((argv) => !argv.includes("--help")), []);
});

test("a Trello board or member named like a flag still runs init by id", async () => {
	const { fake, pi } = setupPi(
		[
			{ match: ["init", "--help"], stdout: INIT_HELP_RESOLVE },
			{ match: ["init", "--resolve"], stdout: JSON.stringify({ board: { id: "b1", name: "--help" }, member: { id: "-m1", username: "--force", fullName: "X" } }) },
			{ match: ["init"], stdout: "ok" },
		],
		TRELLO_ENV,
	);
	const repo = gitRepo();
	await pi.call({ action: "setup", source: "trello", team: "b1", user: "x" }, { cwd: repo.work, answer: true });
	assert.deepEqual(initCalls(fake.work()).at(-1), ["init", "--source", "trello", "-y", "--team-id=b1", "--user-id=-m1"]);
});

// ---- F004 (round 3): tokenEnv is one of the variables actually set, and never a credential's value

test("setup refuses a well-formed tokenEnv that no variable in pi's environment holds, without echoing it", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }], { GH_TOKEN: "ghp_value" });
	const repo = githubClone();
	await assert.rejects(pi.call({ action: "setup", source: "github", auth: "token", tokenEnv: "ABC123DEF456XYZ" }, { cwd: repo.work }), (error: Error) => {
		assert.match(error.message, /must be one of the variables set in pi's environment/);
		assert.match(error.message, /GH_TOKEN/);
		assert.ok(!error.message.includes("ABC123DEF456XYZ"));
		return true;
	});
	assert.deepEqual(fake.work().filter((argv) => argv[0] === "gh"), []);
});

test("setup refuses a tokenEnv equal to a set credential's value, naming neither the value nor the input", async () => {
	const secret = "ABCDEF0123456789TOKENVALUE";
	const { pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }], { CI_DEPLOY_TOKEN: secret });
	const repo = githubClone();
	await assert.rejects(pi.call({ action: "setup", source: "github", auth: "token", tokenEnv: secret }, { cwd: repo.work }), (error: Error) => {
		assert.match(error.message, /is the value of a credential variable/);
		assert.ok(!error.message.includes(secret));
		return true;
	});
	assert.equal(pi.confirms.length, 0);
});

test("setup accepts a tokenEnv picked from the variables set", async () => {
	const { fake, pi } = setupPi(
		[{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }, { match: ["init"], stdout: "{}" }],
		{ WORK_GH_TOKEN: "ghp_value" },
	);
	const repo = githubClone();
	await pi.call(
		{ action: "setup", source: "github", auth: "token", tokenEnv: "WORK_GH_TOKEN", labels: { inProgress: { name: "status: doing" }, inReview: { name: "type: feature" } } },
		{ cwd: repo.work, answer: true },
	);
	assert.ok(initCalls(fake.work())[0]?.includes("WORK_GH_TOKEN"));
	assert.ok(!JSON.stringify(fake.work()).includes("ghp_value"));
});

// ---- F003 (round 3): a relative TOON_DIR resolves against the session folder, once, for setup, the status line, and every ttt call

test("from a subfolder, a relative TOON_DIR names the same workspace for setup, the status line, and later ttt calls", async () => {
	const { fake, pi } = setupPi(
		[
			{ match: ["init", "--help"], stdout: INIT_HELP_319 },
			{ match: ["init"], stdout: "ok" },
			{ match: ["capabilities"], stdout: capsToon() },
			{ match: ["show"], stdout: showToon() },
		],
		{ TOON_DIR: "ws" },
	);
	const repo = gitRepo();
	const sub = join(repo.work, "sub");
	mkdirSync(sub);
	await pi.call({ action: "setup", source: "local" }, { cwd: sub, answer: true });
	const init = fake.calls().find((c) => c.argv[0] === "init" && !c.argv.includes("--help"));
	assert.ok(init?.toonDir?.endsWith("/work/sub/ws"), String(init?.toonDir));
	assert.match(pi.confirms[0]?.message ?? "", /Workspace: \S*\/work\/sub\/ws /);

	await pi.call({ action: "pickup", ticket: "42" }, { cwd: sub });
	const later = fake.calls().filter((c) => c.argv[0] === "capabilities" || c.argv[0] === "show");
	assert.ok(later.length > 0 && later.every((c) => c.toonDir === init?.toonDir), JSON.stringify(later.map((c) => c.toonDir)));

	const ws = init?.toonDir ?? "";
	mkdirSync(ws, { recursive: true });
	writeFileSync(join(ws, "config.toon"), "source:\n  type: local\nteams:\n  mp:\n    id: MP\n    name: MP\n");
	assert.match((await loadPi(fake.env).beforeAgentStart({ cwd: sub })).sections[SECTION] ?? "", /^ttt: local board MP/);
});

test("labels runs ttt with the session-resolved TOON_DIR", async () => {
	const fake = fakeTtt([{ match: ["label", "--help"], stdout: "bind" }, { match: ["label", "list"], stdout: "[]" }], { TOON_DIR: "rel/ws" });
	const dir = mkdtempSync(join(tmpdir(), "team-work-cwd-"));
	await loadPi(fake.env).call({ action: "labels", op: "list" }, { cwd: dir });
	assert.ok(fake.calls().every((c) => c.toonDir === join(realpathSync(dir), "rel", "ws") || c.toonDir === join(dir, "rel", "ws")), JSON.stringify(fake.calls().map((c) => c.toonDir)));
	assert.ok(fake.calls().every((c) => c.toonDir?.startsWith("/")));
});

// ---- F004 (round 4): no list or preview can carry a name equal to a credential's value

const CRED_VALUE = "LEAKED_TOKEN_VALUE";

test("the credential-value refusal is a fixed message with no list of names", async () => {
	const { pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }], { CI_DEPLOY_TOKEN: CRED_VALUE, [CRED_VALUE]: "set", GH_TOKEN: "ghp_x" });
	const repo = githubClone();
	await assert.rejects(pi.call({ action: "setup", source: "github", auth: "token", tokenEnv: CRED_VALUE }, { cwd: repo.work }), (error: Error) => {
		assert.equal(error.message, "setup: the token variable name (tokenEnv, or its default) is the value of a credential variable, not a variable's name; it is not shown. Nothing ran.");
		return true;
	});
});

test("the label step's token names leave out any name equal to a credential's value", async () => {
	const { pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }], {
		CI_DEPLOY_TOKEN: CRED_VALUE,
		[CRED_VALUE]: "set",
		GH_TOKEN: "ghp_x",
	});
	const repo = githubClone();
	const { text, details } = await pi.call({ action: "setup", source: "github" }, { cwd: repo.work });
	assert.ok(!text.includes(CRED_VALUE));
	assert.ok(!JSON.stringify(details).includes(CRED_VALUE));
	assert.deepEqual(details.tokenEnvChoices, ["GH_TOKEN", "CI_DEPLOY_TOKEN"]);
});

test("other tokenEnv refusals leave such a name out of their list too", async () => {
	const { pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }], { CI_DEPLOY_TOKEN: CRED_VALUE, [CRED_VALUE]: "set", GH_TOKEN: "ghp_x" });
	const repo = githubClone();
	await assert.rejects(pi.call({ action: "setup", source: "github", auth: "token", tokenEnv: "NOT_SET_TOKEN" }, { cwd: repo.work }), (error: Error) => {
		assert.match(error.message, /GH_TOKEN/);
		assert.ok(!error.message.includes(CRED_VALUE));
		return true;
	});
});

// ---- F004 (round 5): the default token name is checked like an explicit one

test("token auth without tokenEnv checks the default name, and refuses when it equals a credential's value", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }], { DEPLOY_SECRET: "GH_TOKEN", GH_TOKEN: "ghp_x" });
	const repo = githubClone();
	await assert.rejects(
		pi.call({ action: "setup", source: "github", auth: "token", labels: { inProgress: { name: "status: doing" }, inReview: { name: "type: feature" } } }, { cwd: repo.work, answer: true }),
		(error: Error) => {
			assert.equal(error.message, "setup: the token variable name (tokenEnv, or its default) is the value of a credential variable, not a variable's name; it is not shown. Nothing ran.");
			return true;
		},
	);
	assert.equal(pi.confirms.length, 0);
	assert.deepEqual(fake.work().filter((argv) => argv[0] === "gh" || (argv[0] === "init" && !argv.includes("--help"))), []);
});

test("token auth without tokenEnv refuses when the default variable is not set", async () => {
	const { fake, pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }], { WORK_GH_TOKEN: "ghp_x" });
	const repo = githubClone();
	await assert.rejects(pi.call({ action: "setup", source: "github", auth: "token" }, { cwd: repo.work }), /not set.*WORK_GH_TOKEN/s);
	assert.deepEqual(fake.work().filter((argv) => argv[0] === "gh"), []);
});

test("token auth without tokenEnv runs with the checked default name, passed explicitly", async () => {
	const { fake, pi } = setupPi(
		[{ match: ["init", "--help"], stdout: INIT_HELP_320 }, { match: ["gh", "label", "list"], stdout: GH_LABELS }, { match: ["init"], stdout: "{}" }],
		{ GH_TOKEN: "ghp_x" },
	);
	const repo = githubClone();
	await pi.call({ action: "setup", source: "github", auth: "token", labels: { inProgress: { name: "status: doing" }, inReview: { name: "type: feature" } } }, { cwd: repo.work, answer: true });
	const argv = initCalls(fake.work())[0] ?? [];
	assert.deepEqual(argv.slice(argv.indexOf("--auth")), ["--auth", "token", "--token-env", "GH_TOKEN", "--json"]);
	assert.match(pi.confirms[0]?.message ?? "", /Auth: token from \$GH_TOKEN/);
});

test("a tokenEnv refusal names no example variable that could equal a credential's value", async () => {
	const { pi } = setupPi([{ match: ["init", "--help"], stdout: INIT_HELP_320 }], { DEPLOY_SECRET: "GH_TOKEN", GH_TOKEN: "ghp_x" });
	const repo = githubClone();
	await assert.rejects(pi.call({ action: "setup", source: "github", auth: "token", tokenEnv: "bad-name" }, { cwd: repo.work }), (error: Error) => {
		assert.ok(!error.message.includes("GH_TOKEN"), error.message);
		return true;
	});
});
