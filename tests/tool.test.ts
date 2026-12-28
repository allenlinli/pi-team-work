import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { EVERYDAY_ACTIONS, PROJECT_ACTIONS, projectParams, TICKET_ACTIONS, type TeamWorkParams } from "../src/params.ts";
import extension, { DESCRIPTION, TOOL_NAME } from "../src/index.ts";
import { CAPS, capsToon, fakeTtt, loadPi, showToon } from "./helpers.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("one tool, the read-only prompt hook and two explicit pool requests; no command or shortcut", () => {
	const pi = loadPi({}, extension);
	assert.deepEqual(pi.tools, [TOOL_NAME]);
	assert.deepEqual(pi.subscriptions.sort(), ["events.on:teamwork:create", "events.on:teamwork:start", "on:before_agent_start"]);
	assert.equal(pi.tool.description, DESCRIPTION);
});

test("only prompt.ts handles session events; only seam.ts answers the two pool requests", () => {
	const files = (dir: string): string[] =>
		readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
	for (const file of files("src")) {
		const source = readFileSync(join(root, file), "utf8");
		if (file === join("src", "prompt.ts")) {
			assert.deepEqual([...source.matchAll(/\bpi\.on\(\s*"([a-z_]+)"/g)].map((m) => m[1]), ["before_agent_start"]);
			assert.doesNotMatch(source, /^import (?!type )[^;]*from "\.\/(ttt|actions\/[a-z]+)\.ts"/m, "the prompt hook imports no runner or action, only types");
			continue;
		}
		if (file === join("src", "seam.ts")) {
			assert.doesNotMatch(source, /\bpi\.on\s*\(/);
			assert.deepEqual([...source.matchAll(/\bpi\.events\.on\(\s*"([^"]+)"/g)].map((m) => m[1]).sort(), ["teamwork:create", "teamwork:start"]);
			continue;
		}
		if (file === join("src", "paths.ts")) {
			const runs = [...source.matchAll(/\brunner\(\s*[a-z]+,\s*(\[[^\]]*\])/g)].map((m) => m[1]);
			assert.deepEqual(runs, ['["--version"]', '["config", "paths", "--json"]'], "paths.ts runs only the offline version probe and the read-only paths lookup");
		}
		assert.doesNotMatch(source, /\bpi\.(on|events\.on)\s*\(/, `${file} subscribes to an event`);
	}
});

test("everyday steps fit 2,900 characters; help covers every action without a runner (TWR-F011)", async () => {
	const { tool, call } = loadPi({});
	const schema = JSON.stringify(tool.parameters);
	const size = tool.description.length + schema.length;
	assert.match(tool.description, /1 urgent.*4 low.*0 none.*assignee none.*assignee any/);
	assert.match(tool.description, /pickup reads the latest handoff/);
	assert.ok(size <= 2900, `team_work: ${tool.description.length} of ${size} characters (was 4,995)`);
	assert.deepEqual(tool.promptGuidelines ?? [], []);
	for (const action of [...EVERYDAY_ACTIONS, "close", "help"]) assert.match(tool.description, new RegExp(`\\b${action}\\b`));
	const { text } = await call({ action: "help" });
	for (const action of [...EVERYDAY_ACTIONS, ...TICKET_ACTIONS, ...PROJECT_ACTIONS]) assert.match(text, new RegExp(`\\b${action}\\b`));
	assert.match(tool.description, /team-work skill/);
	assert.match(tool.description, /its own commit goes in tickets, even one/);
	assert.match(text, /Linear Done.*GitHub Closed/);
	assert.match(text, /Linear.*email/);
	assert.match(text, /edit replaces all/);
	assert.match((await call({ action: "help", topic: "handoff" })).text, /signals:/);
	const close = (await call({ action: "help", topic: "close" })).text;
	assert.match(close, /tickets\[\]\.commit:/);
	assert.doesNotMatch(close, /signals:/);
	assert.match(schema, /"repos"/);
	assert.match(schema, /"options"/);
	assert.doesNotMatch(schema, /"tokenEnv"|"createLabels"|"role"/);
});

test("narrow action help and reject handoff fields before release", async () => {
	const { call } = loadPi({});
	for (const topic of ["handoff", "comments", "unknown"]) {
		const { text } = await call({ action: "help", topic });
		assert.doesNotMatch(text, /tickets\[\]\.commit/);
		if (topic === "comments") assert.match(text, /commentId/);
		if (topic === "handoff") assert.match(text, /reviewedHead/);
	}
	for (const field of ["branch", "head", "next", "tests", "release", "reviewedHead", "order", "risk", "pr", "review", "blockers"]) {
		await assert.rejects(call({ action: "release", ticket: "MP-1", [field]: "x" }), /handoff.*release:true/);
	}
});

test("setup and labels take validated options, without copying their schema into the prompt", async () => {
	const fake = fakeTtt([{ match: ["--version"], stdout: "3.20.0" }, { match: ["label", "--help"], stdout: "ttt label list, create, edit, bind" }]);
	const pi = loadPi(fake.env);
	for (const options of [{ source: "bogus" }, { shareProject: "no" }, { labels: { inReview: { name: { wrong: true } } } }, { token: "do-not-echo" }, { action: "decline" }]) {
		await assert.rejects(pi.call({ action: "setup", options }), (e: Error) => /options/.test(e.message) && !e.message.includes("do-not-echo"));
	}
	await assert.rejects(pi.call({ action: "labels", options: { role: "bogus" } }), /options/);
	assert.deepEqual(fake.calls(), []);
	const setup = await pi.call({ action: "setup", options: { source: "local", team: "MP" } }, { cwd: fake.dir, hasUI: false });
	assert.match(setup.text, /--team=MP/);
	const edit = await pi.call({ action: "labels", options: { op: "edit", name: "wip", newName: "doing" } }, { hasUI: false });
	assert.match(edit.text, /label edit wip --name=doing/);
});

test("project options use pi coercion, tolerate unrelated flat fields, reject mixed choices and name the invalid key without values", async () => {
	const fields = { source: "github", shareProject: "true", tokenEnv: null, labels: { inProgress: { name: "wip", color: null } } };
	for (const input of [{ ...fields, ticket: "", limit: 2 }, { options: fields }]) {
		const parsed = projectParams({ action: "setup", ...input } as unknown as TeamWorkParams);
		assert.deepEqual(parsed, { action: "setup", source: "github", shareProject: true, labels: { inProgress: { name: "wip" } } });
	}
	const pi = loadPi({});
	await assert.rejects(pi.call({ action: "setup", source: "github", options: { source: "local" } }), /mix|both/i);
	await assert.rejects(pi.call({ action: "setup", options: { labels: { inReview: { name: "X", typo: "not-a-key" } } } }), (e: Error) => /typo/.test(e.message) && /color/.test(e.message) && !e.message.includes("not-a-key"));
	await assert.rejects(pi.call({ action: "labels", options: { op: "not-an-op" } }), (e: Error) => /op.*list.*create.*edit.*bind/.test(e.message) && !e.message.includes("not-an-op"));
});

test("the capability check runs once per workspace folder in a session", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }]);
	const pi = loadPi(fake.env);
	await pi.call({ action: "pickup", ticket: "42" });
	await pi.call({ action: "pickup", ticket: "42" });
	assert.equal(fake.calls().filter((c) => c.argv[0] === "capabilities").length, 1);
});

test("a refused capability check is not kept: after an upgrade the next call passes", async () => {
	const old = fakeTtt([{ match: ["capabilities"], stdout: capsToon({ ttt: "3.17.0" }) }]);
	const env = { ...old.env };
	const pi = loadPi(env);
	await assert.rejects(pi.call({ action: "pickup", ticket: "42" }), /3\.17\.0 is too old/);
	const upgraded = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }]);
	env.FAKE_TTT_DIR = upgraded.dir;
	const { text } = await pi.call({ action: "pickup", ticket: "42" });
	assert.match(text, /no handoff to pick up/);
});

test("the tool works without sb or any PI_SUBAGENT_* variable", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }, { match: ["claim"], stdout: "claimed\n" }]);
	for (const key of Object.keys(fake.env)) assert.doesNotMatch(key, /^(PI_SUBAGENT_|SB_)/);
	const { details } = await loadPi(fake.env).call({ action: "start", ticket: "42" });
	assert.equal(details.claimed, true);
	assert.ok(fake.calls().every((c) => c.sbVars.length === 0));
});

test("missing arguments are refused before anything is written", async () => {
	const fake = fakeTtt([CAPS]);
	const pi = loadPi(fake.env);
	await assert.rejects(pi.call({ action: "start", ticket: " " }), /start needs ticket/);
	await assert.rejects(pi.call({ action: "handoff", ticket: "42", branch: "feat/x" }), /handoff needs head, next/);
	assert.deepEqual(fake.work(), []);
});

test("ttt runs in the session's folder", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }]);
	await loadPi(fake.env).call({ action: "pickup", ticket: "42" }, { cwd: fake.dir });
	assert.ok(fake.calls().every((c) => c.cwd.endsWith(fake.dir.split("/").at(-1) ?? "")));
});
