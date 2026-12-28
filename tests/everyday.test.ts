import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { ANCHOR_PLACEHOLDER } from "../src/actions/start.ts";
import { createTeamWork } from "../src/index.ts";
import { type Runner, spawnRunner } from "../src/ttt.ts";
import { capsToon, FIXTURES, fakeTtt, loadPi, type Rule, showToon, type UiSetup } from "./helpers.ts";

// create, comment, edit, show, list, and close with several tickets: no dialog
// in the workspace's own project, with or without a UI.

const FEATURES = ["capabilities", "show-toon", "comment-file", "handoff", "json", "list-fields", "source-search", "done-list", "strict-labels", "quick-action-guard"];
const without = (...names: string[]) => FEATURES.filter((f) => !names.includes(f));
const capsOf = (features: string[], workspace?: Record<string, unknown>): Rule => ({
	match: ["capabilities", "--toon"], stdout: capsToon({ ttt: "4.4.0", features, ...(workspace ? { workspace } : {}) }),
});
const CAPS = capsOf(FEATURES);
const TRELLO = capsOf(FEATURES, { source: "trello", name: "Trello", capabilities: {} });
const ok = (command: string, data: unknown) => JSON.stringify({ v: 1, command, ok: true, data });
const NO_UI: UiSetup = { hasUI: false };

/** The fake, and every file a ttt run was given, read while ttt ran. */
function world(rules: Rule[], env: NodeJS.ProcessEnv = {}) {
	const fake = fakeTtt(rules, env);
	const files: { path: string; text: string }[] = [];
	const runner: Runner = (bin, args, options) => {
		const at = Math.max(args.indexOf("--file"), args.indexOf("--list"));
		if (at >= 0) files.push({ path: args[at + 1]!, text: readFileSync(args[at + 1]!, "utf8") });
		return spawnRunner(bin, args, options);
	};
	return { fake, files, pi: loadPi(fake.env, createTeamWork({ env: fake.env, runner })) };
}

// ---- create

const ME: Rule = { match: ["config", "show"], stdout: ok("config show", { currentUser: "weihung" }) };
const CREATED: Rule = {
	match: ["create"],
	stdout: ok("create", { ticket: { id: "SKALD-43", title: "Dice drop modifiers", status: "Open", url: "https://github.com/wayne930242/skald/issues/43", labels: ["bug"] }, cached: true }),
};

test("create opens a ticket for the current user without a dialog and returns the todo seed", async () => {
	const { fake, pi } = world([CAPS, ME, CREATED]);
	const { text, details } = await pi.call({ action: "create", title: "Dice drop modifiers", body: "Steps:\n1. roll", label: "bug, ui", priority: 2, parent: "SKALD-9", status: "Todo" }, NO_UI);
	assert.deepEqual(fake.work(), [
		["config", "show", "--json"],
		["create", "--no-interactive", "--title=Dice drop modifiers", "--description=Steps:\n1. roll", "--assignee=weihung", "--label=bug, ui", "--priority=2", "--parent=SKALD-9", "--status=Todo", "--json"],
	]);
	assert.deepEqual(pi.confirms, []);
	assert.match(text, /Created SKALD-43.*\n.*issues\/43/);
	assert.deepEqual(details.todoSeed, {
		metadata: { ticket: "SKALD-43", ticketSource: "github" },
		subject: "SKALD-43: Dice drop modifiers",
		description: "https://github.com/wayne930242/skald/issues/43\n\nSteps:\n1. roll",
		anchor: ANCHOR_PLACEHOLDER,
		next: "Read the ticket, then replace the anchor placeholder with its check",
	});
});

test("create with todo returns the call that links the caller's todo, not a second seed", async () => {
	const { pi } = world([CAPS, ME, CREATED]);
	const { text, details } = await pi.call({ action: "create", title: "x", todo: 12 }, NO_UI);
	assert.ok(text.includes('todo {"action":"update","id":12,"metadata":{"ticket":"SKALD-43","ticketSource":"github"}}'), text);
	assert.doesNotMatch(text, /anchor/);
	assert.equal(details.todo, 12);
});

test("create takes a named assignee or none, and says when no single user is configured", async () => {
	const named = world([CAPS, CREATED]);
	await named.pi.call({ action: "create", title: "x", assignee: "alice" }, NO_UI);
	assert.deepEqual(named.fake.work(), [["create", "--no-interactive", "--title=x", "--assignee=alice", "--json"]]);
	const nobody = world([CAPS, CREATED]);
	await nobody.pi.call({ action: "create", title: "x", assignee: "none" }, NO_UI);
	assert.deepEqual(nobody.fake.work(), [["create", "--no-interactive", "--title=x", "--json"]]);
	const team = world([CAPS, { ...ME, stdout: ok("config show", { currentUser: ["a", "b"] }) }, CREATED]);
	const { text } = await team.pi.call({ action: "create", title: "x" }, NO_UI);
	assert.match(text, /Unassigned: .*no single current user/);
});

test("create reports a ticket ttt opened but could not record, so nobody opens it twice", async () => {
	const { pi } = world([CAPS, ME, { match: ["create"], code: 3, stdout: JSON.stringify({ v: 1, command: "create", ok: false, error: { code: "refused", message: "Created SKALD-43, but the local cache was not updated. Do not recreate it" } }) }]);
	await assert.rejects(pi.call({ action: "create", title: "x" }, NO_UI), /Created SKALD-43.*Do not recreate it/);
});

// ---- comment

const COMMENTED: Rule = { match: ["comment"], stdout: ok("comment", { id: "SKALD-42", title: "Fix the dice roller", commented: true }) };

test("comment posts body exactly, through a private file that is gone afterwards", async () => {
	const { fake, files, pi } = world([CAPS, COMMENTED]);
	const body = "Slice 1 is in.\n```sh\nnpm test\n```\n";
	const { text } = await pi.call({ action: "comment", ticket: "42", body, release: false, title: "", tickets: [] }, NO_UI);
	assert.deepEqual(fake.work(), [["comment", "42", "--file", files[0]!.path, "--json"]]);
	assert.equal(files[0]!.text, body);
	assert.equal(existsSync(files[0]!.path), false);
	assert.deepEqual(pi.confirms, []);
	assert.match(text, /Comment posted to SKALD-42 \(Fix the dice roller\)/);
});

test("comment and create read bodyFile from the session's folder", async () => {
	const { fake, files, pi } = world([CAPS, ME, COMMENTED, CREATED]);
	writeFileSync(join(fake.dir, "note.md"), "From a file\n");
	await pi.call({ action: "comment", ticket: "42", bodyFile: "note.md" }, { ...NO_UI, cwd: fake.dir });
	assert.equal(files[0]!.text, "From a file\n");
	await pi.call({ action: "create", title: "x", bodyFile: join(fake.dir, "note.md") }, { ...NO_UI, cwd: fake.dir });
	assert.ok(fake.work().at(-1)!.includes("--description=From a file\n"));
	await assert.rejects(pi.call({ action: "comment", ticket: "42", bodyFile: "absent.md" }, { ...NO_UI, cwd: fake.dir }), /cannot read .*absent\.md/);
	await assert.rejects(pi.call({ action: "comment", ticket: "42", body: "x", bodyFile: "note.md" }, { ...NO_UI, cwd: fake.dir }), /body or bodyFile, not both/);
});

test("reading and posting comments cannot be mixed up", async () => {
	const { fake, pi } = world([CAPS]);
	await assert.rejects(pi.call({ action: "comment", ticket: "42", commentId: "last" }), /comment posts and needs body or bodyFile; action=comments reads/);
	await assert.rejects(pi.call({ action: "comments", ticket: "42", body: "Done" }), /comments only reads; action=comment posts/);
	assert.deepEqual(fake.work(), []);
});

// ---- what may be posted

const POSTS: Record<string, (text: string) => Record<string, unknown>> = {
	"create title": (t) => ({ action: "create", title: t }),
	"create body": (t) => ({ action: "create", title: "x", body: t }),
	comment: (t) => ({ action: "comment", ticket: "42", body: t }),
	"edit body": (t) => ({ action: "edit", ticket: "42", body: t }),
	"close message": (t) => ({ action: "close", tickets: [{ ticket: "42", message: "fine" }, { ticket: "43", message: t }] }),
};
for (const [name, params] of Object.entries(POSTS)) {
	test(`${name}: a role nickname or a secret is refused before ttt runs, and the secret is not repeated`, async () => {
		const { fake, pi } = world([CAPS], { DEPLOY_TOKEN: "s3cr3t-value-of-deploy" });
		await assert.rejects(pi.call(params("等老闆確認"), NO_UI), /display name/);
		for (const secret of ["s3cr3t-value-of-deploy", `ghp_${"a1B2".repeat(9)}`, `-----BEGIN OPENSSH PRIVATE KEY-----\n${"b3BlbnNz".repeat(8)}`]) {
			await assert.rejects(pi.call(params(`see ${secret} here`), NO_UI), (e: Error) => /looks like a secret/.test(e.message) && !e.message.includes(secret));
		}
		assert.deepEqual(fake.calls(), []);
	});
}

test("a nickname or secret inside a file is refused too", async () => {
	const { fake, pi } = world([CAPS]);
	writeFileSync(join(fake.dir, "key.txt"), "-----BEGIN RSA PRIVATE KEY-----\n" + "MIIEowIB".repeat(8));
	const at = { ...NO_UI, cwd: fake.dir };
	await assert.rejects(pi.call({ action: "comment", ticket: "42", bodyFile: "key.txt" }, at), /looks like a secret/);
	await assert.rejects(pi.call({ action: "close", tickets: [{ ticket: "42", messageFile: "key.txt" }] }, at), /looks like a secret/);
	assert.deepEqual(fake.calls(), []);
});

// ---- whose project

test("a ticket of another repository is refused by name, and nothing is posted", async () => {
	const { fake, pi } = world([CAPS, COMMENTED]);
	for (const ticket of ["https://github.com/other/app/issues/5", "other/app#5"]) {
		await assert.rejects(pi.call({ action: "comment", ticket, body: "x" }, { answer: true }), /other\/app.*this workspace.*wayne930242\/skald/);
	}
	assert.deepEqual(fake.work(), []);
	await pi.call({ action: "comment", ticket: "https://github.com/wayne930242/skald/issues/42", body: "x" }, NO_UI);
	assert.equal(fake.work().length, 1);
});

test("a Trello card outside this workspace's synced data asks first; one inside does not", async () => {
	const outside = [TRELLO, { match: ["show"], stdout: showToon({ id: "abcdEFGH" }) }, COMMENTED];
	const post = { action: "comment", ticket: "abcdEFGH", body: "Hello" };
	const headless = world(outside);
	const { text, details } = await headless.pi.call(post, NO_UI);
	assert.match(text, /nothing was posted/);
	assert.equal(details.posted, false);
	const no = world(outside);
	await no.pi.call(post, { answer: false });
	assert.match(no.pi.confirms[0]!.message, /Hello/);
	assert.ok(![...headless.fake.work(), ...no.fake.work()].some(([c]) => c === "comment"));
	const yes = world(outside);
	await yes.pi.call(post, { answer: true });
	assert.equal(yes.fake.work().at(-1)![0], "comment");
	const own = world([TRELLO, { match: ["show"], stdout: showToon({ id: "abcdEFGH", localStatus: "pending" }) }, COMMENTED]);
	await own.pi.call(post, { answer: false });
	assert.deepEqual(own.pi.confirms, []);
	assert.equal(own.fake.work().at(-1)![0], "comment");
});

test("shared settings this user never set up as their own ask before a write", async () => {
	const { fake, pi } = world([CAPS, ME, CREATED]);
	mkdirSync(join(fake.dir, ".ttt"));
	writeFileSync(join(fake.dir, ".ttt", "project.toon"), encode({ version: 1, source: { type: "github", github: { repo: "wayne930242/skald" } }, team: "skald", teams: { skald: { id: "wayne930242/skald" } } }));
	const { details } = await pi.call({ action: "create", title: "x" }, { cwd: fake.dir, answer: false });
	assert.equal(details.posted, false);
	assert.match(pi.confirms[0]!.message, /project\.toon/);
	assert.ok(!fake.work().some(([c]) => c === "create"));
});

/** A Linear world whose tickets answer by id, as `teams` says. */
function linear(teams: Record<string, boolean | undefined>, ...rules: Rule[]) {
	const shown = Object.entries(teams).map(([id, teamConfigured]): Rule => ({ match: ["show", id], stdout: showToon({ id, title: `Task ${id}`, ...(teamConfigured === undefined ? {} : { teamConfigured }) }) }));
	return world([capsOf(FEATURES, { source: "linear", name: "Linear", capabilities: {} }), ...shown, ...rules]);
}
const wrote = (w: ReturnType<typeof world>) => w.fake.work().filter(([c]) => c !== "show").map(([c]) => c);

test("a Linear ticket of a team the workspace does not configure asks first; one of ours does not", async () => {
	const post = (ticket: string) => ({ action: "comment", ticket, body: "Hello" });
	const headless = linear({ "X-1": false });
	const { text, details } = await headless.pi.call(post("X-1"), NO_UI);
	assert.match(text, /nothing was posted.*\nX-1 \(Task X-1\).*team/);
	assert.equal(details.posted, false);
	const yes = linear({ "X-1": false }, COMMENTED);
	await yes.pi.call(post("X-1"), { answer: true });
	assert.match(yes.pi.confirms[0]!.message, /Hello/);
	const own = linear({ "MP-1": true }, COMMENTED);
	await own.pi.call(post("MP-1"), NO_UI);
	// An older ttt does not say the team, so the ticket may be anybody's.
	const unknown = linear({ "MP-1": undefined });
	assert.match((await unknown.pi.call(post("MP-1"), NO_UI)).text, /does not say.*4\.4\.0/);
	assert.deepEqual([headless, yes, own, unknown].map(wrote), [[], ["comment"], ["comment"], []]);
	for (const params of [{ action: "edit", ticket: "X-1", title: "x" }, { action: "close", tickets: [{ ticket: "X-1", message: "x" }] }]) {
		const w = linear({ "X-1": false });
		assert.equal((await w.pi.call(params, NO_UI)).details.posted, false);
		assert.deepEqual(wrote(w), []);
	}
});

test("a ticket of a list that cannot be read is left out and reported; the others close", async () => {
	const w = linear({ "MP-1": true }, { match: ["show", "MP-404"], code: 7, stderr: "Issue MP-404 not found" }, closed(outcome("MP-1")));
	const { text, details } = await w.pi.call({ action: "close", tickets: [{ ticket: "MP-404", message: "x" }, { ticket: "MP-1", message: "x" }] }, NO_UI);
	assert.deepEqual(JSON.parse(w.files[0]!.text), [{ id: "MP-1", message: "x" }]);
	assert.match(text, /^1 of 2 need attention:\nMP-404: .*not found/);
	assert.match(text, /MP-1 \(Task MP-1\): closed/);
	assert.deepEqual(details.failed, ["MP-404"]);
	const none = linear({}, { match: ["show", "MP-404"], code: 7, stderr: "Issue MP-404 not found" });
	assert.match((await none.pi.call({ action: "close", tickets: [{ ticket: "MP-404", message: "x" }] }, NO_UI)).text, /^1 of 1 need attention/);
	assert.deepEqual(wrote(none), []);
});

// ---- edit

test("edit replaces only the fields given, and an unknown label refuses instead of being dropped", async () => {
	const { fake, pi } = world([CAPS, { match: ["edit"], stdout: ok("edit", { id: "SKALD-42", title: "Fix the dice roller", changed: ["title", "labelIds"] }) }]);
	const { text } = await pi.call({ action: "edit", ticket: "42", title: "--dir=/x", label: "bug,ui", priority: 0 }, NO_UI);
	assert.deepEqual(fake.work(), [["edit", "42", "--title=--dir=/x", "--label=bug,ui", "--strict-labels", "--priority=0", "--no-interactive", "--json"]]);
	assert.match(text, /SKALD-42 \(Fix the dice roller\) updated: title, labels/);
	await assert.rejects(pi.call({ action: "edit", ticket: "42" }, NO_UI), /edit needs title, body, bodyFile, label or priority/);
});

// ---- show, list

test("show prints the whole description and the comment previews, and claims nothing", async () => {
	const description = "x".repeat(4000);
	const { fake, pi } = world([CAPS, { match: ["show"], stdout: showToon({ description }) }]);
	const { text, details } = await pi.call({ action: "show", ticket: "42" }, NO_UI);
	assert.deepEqual(fake.work(), [["show", "42", "--remote", "--toon"]]);
	assert.ok(text.includes(description));
	assert.match(text, /no comments/);
	assert.equal(details.ticket, "SKALD-42");
});

const ROWS = [
	{ id: "SKALD-3", title: "Map\nmarker", status: "Closed", assignee: "octocat", assignees: ["octocat"], labels: ["bug"], priority: 0, url: "u3" },
	{ id: "SKALD-4", title: "Route", status: "Open", labels: [], priority: 2, url: "u4" },
];

test("list searches at the source with every filter and prints a line per ticket", async () => {
	const { fake, pi } = world([CAPS, { match: ["show", "--remote"], stdout: ok("show", { remote: true, tickets: ROWS, count: 2, truncated: true }) }]);
	const { text, details } = await pi.call({ action: "list", query: "map marker", status: "Closed,Open", label: "bug", assignee: "any", priority: 2, limit: 2 }, NO_UI);
	assert.deepEqual(fake.work(), [["show", "--remote", "--any-cycle", "--limit", "2", "--query", "map marker", "--status", "Closed,Open", "--label", "bug", "--user", "any", "--priority", "2", "--json"]]);
	assert.match(text, /^SKALD-3 \| Closed \| octocat \| Map marker \| bug$/m);
	assert.match(text, /^SKALD-4 \| Open \| P2 \| nobody \| Route$/m);
	assert.match(text, /More tickets match/);
	assert.deepEqual((details.tickets as { id: string }[]).map((t) => t.id), ["SKALD-3", "SKALD-4"]);
});

test("list without a status asks for every open status of mine and says so (TWR-F007)", async () => {
	const { fake, pi } = world([CAPS, { match: ["show", "--remote"], stdout: ok("show", { remote: true, tickets: [], count: 0 }) }]);
	const { text } = await pi.call({ action: "list" }, NO_UI);
	assert.deepEqual(fake.work(), [["show", "--remote", "--any-cycle", "--limit", "20", "--open", "--json"]]);
	assert.match(text, /No tickets.*assigned to you.*every open status/);
	for (const more of [{ status: "Closed" }, { query: "map" }]) {
		await pi.call({ action: "list", ...more }, NO_UI);
		assert.ok(!fake.work().at(-1)!.includes("--open"));
	}
	await assert.rejects(pi.call({ action: "list", query: "--dir=/x" }, NO_UI), /query must not start with "-"/);
});

test("a filter the source cannot match is an error with the names there are, never a list (TWR-F002)", async () => {
	const unmatched = ['no status matches "Done"; statuses: Open, Closed'];
	for (const tickets of [[], ROWS]) {
		const { pi } = world([CAPS, { match: ["show", "--remote"], stdout: ok("show", { remote: true, tickets, count: tickets.length, unmatched }) }]);
		await assert.rejects(pi.call({ action: "list", query: "Print", status: "Done,Open" }, NO_UI), /no status matches "Done"; statuses: Open, Closed/);
	}
});

test("list refuses wildcard filters with the valid alternative", async () => {
	const { pi } = world([CAPS, { match: ["show", "--remote"], stdout: ok("show", { tickets: [] }) }]);
	for (const assignee of ["*", "all"]) await assert.rejects(pi.call({ action: "list", assignee }), /assignee.*any.*unassigned/);
	for (const status of ["*", "all", "Open,*"]) await assert.rejects(pi.call({ action: "list", status }), /status.*omit.*Open.*Closed/);
});

// ---- close with several tickets

const outcome = (id: string, more: Record<string, unknown> = {}) => ({ id, outcome: "done", status: "Done", title: `Task ${id}`, ...more });
const closed = (...tickets: Record<string, unknown>[]): Rule => ({ match: ["done", "--list"], stdout: ok("done", { tickets, commit: null, message: null }) });

test("close takes several tickets, each with its own commit, repo and message, in one ttt run", async () => {
	const { fake, files, pi } = world([CAPS, {
		match: ["done", "--list"],
		stdout: ok("done", { tickets: [outcome("MP-1"), outcome("MP-2", { parent: { id: "MP-9", status: "Done" } }), { id: "MP-3", outcome: "already-done", status: "Done" }], commit: null, message: null }),
	}]);
	writeFileSync(join(fake.dir, "note.md"), "From a file");
	const { text, details } = await pi.call({
		action: "close",
		tickets: [{ ticket: "MP-1", commit: "abc1234", repo: "apps/web", message: "One" }, { ticket: "MP-2", commit: "def5678", repo: "~/api", messageFile: "note.md" }, { ticket: "MP-3", message: "Three" }],
	}, { ...NO_UI, cwd: fake.dir });
	assert.deepEqual(fake.work(), [["done", "--list", files[0]!.path, "--json"]]);
	assert.deepEqual(JSON.parse(files[0]!.text), [
		{ id: "MP-1", commit: "abc1234", repo: join(fake.dir, "apps/web"), message: "One" },
		{ id: "MP-2", commit: "def5678", repo: join(fake.env.HOME ?? homedir(), "api"), message: "From a file" },
		{ id: "MP-3", message: "Three" },
	]);
	assert.equal(existsSync(files[0]!.path), false);
	assert.deepEqual(pi.confirms, []);
	assert.match(text, /MP-2 \(Task MP-2\): closed.*parent MP-9 moved to Done/);
	assert.match(text, /MP-3: already Done/);
	assert.equal((details.tickets as unknown[]).length, 3);
});

test("a ticket that fails is named first with its reason, and the closed ones are still reported", async () => {
	const { pi } = world([CAPS, {
		match: ["done", "--list"], code: 3,
		stdout: JSON.stringify({ v: 1, command: "done", ok: false, error: { code: "refused", message: "Failed: MP-2", details: { result: { tickets: [outcome("MP-1"), { id: "MP-2", outcome: "failed", code: "refused", reason: "work order app/x holds MP-2" }] } } } }),
	}]);
	const { text, details } = await pi.call({ action: "close", tickets: [{ ticket: "MP-1", message: "a" }, { ticket: "MP-2", message: "b" }] }, NO_UI);
	assert.match(text, /^1 of 2 need attention/);
	assert.ok(text.indexOf("MP-2: work order app/x holds MP-2") < text.indexOf("MP-1 (Task MP-1): closed"));
	assert.deepEqual(details.failed, ["MP-2"]);
});

test("close refuses a call it cannot carry out whole, before ttt runs", async () => {
	const { fake, pi } = world([CAPS]);
	const close = (params: Record<string, unknown>) => pi.call({ action: "close", ...params }, NO_UI);
	await assert.rejects(close({}), /close needs ticket or tickets/);
	await assert.rejects(close({ ticket: "MP-1", tickets: [{ ticket: "MP-1", message: "x" }] }), /ticket or tickets, not both/);
	await assert.rejects(close({ tickets: [{ ticket: "MP-1" }] }), /MP-1 needs message or messageFile/);
	await assert.rejects(close({ tickets: [{ ticket: "MP-1", message: "x", repo: "." }] }), /MP-1: repo goes with commit/);
	await assert.rejects(close({ mergedSha: "abc", tickets: [{ ticket: "MP-1", message: "x" }] }), /mergedSha.*work order/);
	await assert.rejects(close({ ticket: "MP-1", message: "x", commit: "abc" }), /does not take commit.*inside tickets/);
	assert.deepEqual(fake.work(), []);
});

test("a single close asks on Trello outside the workspace's cards too", async () => {
	const { fake, pi } = world([TRELLO, { match: ["show"], stdout: showToon({ id: "abcdEFGH" }) }, { match: ["order", "list"], stdout: "" }]);
	const { details } = await pi.call({ action: "close", ticket: "abcdEFGH", message: "x" }, NO_UI);
	assert.equal(details.posted, false);
	assert.ok(!fake.work().some(([c]) => c === "done"));
});

test("a ticket whose status moved but whose comment failed is not called NOT closed, and its parent is named (TWR-F004)", async () => {
	const failed = { id: "MP-1", title: "Task MP-1", outcome: "failed", code: "refused", reason: "MP-1 is Done, but the completion comment is missing", parent: { id: "MP-9", status: "Done" } };
	const { pi } = world([CAPS, { match: ["done", "--list"], code: 3, stdout: JSON.stringify({ v: 1, command: "done", ok: false, error: { code: "refused", message: "Failed: MP-1", details: { result: { tickets: [failed] } } } }) }]);
	const { text } = await pi.call({ action: "close", tickets: [{ ticket: "MP-1", message: "x" }] }, NO_UI);
	assert.doesNotMatch(text, /NOT closed/);
	assert.match(text, /^1 of 1 need attention:\nMP-1 \(Task MP-1\): MP-1 is Done, but the completion comment is missing; its parent MP-9 moved to Done/);
});

test("closing says when a comment went on a ticket that was already done (TWR-F006)", async () => {
	const { pi } = world([CAPS, closed(outcome("MP-1", { outcome: "already-done", commented: true }), outcome("MP-2", { outcome: "already-done" }))]);
	const { text } = await pi.call({ action: "close", tickets: [{ ticket: "MP-1", message: "x" }, { ticket: "MP-2", message: "x" }] }, NO_UI);
	assert.match(text, /MP-1 \(Task MP-1\): already Done; the message was posted to it/);
	assert.match(text, /MP-2 \(Task MP-2\): already Done; no new comment/);
});

test("a close recorded only on this machine is not called closed (TWR-F010)", async () => {
	const { pi } = world([CAPS, closed(outcome("MP-1", { status: "In Progress", localOnly: true }))]);
	const { text, details } = await pi.call({ action: "close", tickets: [{ ticket: "MP-1", message: "x" }] }, NO_UI);
	assert.match(text, /^1 of 1 need attention/);
	assert.match(text, /MP-1 .*recorded on this machine only.*message was not posted.*ttt sync --update/);
	assert.doesNotMatch(text, /MP-1.*: closed/);
	assert.deepEqual(details.failed, []);
});

test("a single standalone close goes the same way on a ttt with done-list", async () => {
	const { fake, files, pi } = world([CAPS, { match: ["show"], stdout: showToon() }, { match: ["order", "list"], stdout: "" }, closed(outcome("SKALD-42", { outcome: "already-done", commented: true }))]);
	const { text } = await pi.call({ action: "close", ticket: "42", message: "late words", mergedSha: "9a8b7c6" }, NO_UI);
	assert.deepEqual(JSON.parse(files[0]!.text), [{ id: "SKALD-42", message: "late words", commit: "9a8b7c6" }]);
	assert.deepEqual(fake.work().map(([c]) => c), ["show", "order", "done"]);
	assert.match(text, /SKALD-42 \(Task SKALD-42\): already Done; the message was posted to it/);
});

test("a blank body and a label without a name are refused, and nothing runs (TWR-F009)", async () => {
	const { fake, pi } = world([CAPS]);
	await assert.rejects(pi.call({ action: "comment", ticket: "42", body: "  \n" }, NO_UI), /comment posts and needs body or bodyFile/);
	for (const action of ["edit", "create"]) await assert.rejects(pi.call({ action, ticket: action === "edit" ? "42" : "", title: "x", label: " , " }, NO_UI), /label holds no name/);
	assert.deepEqual(fake.work(), []);
});

test("a field the action would ignore is refused by name", async () => {
	const { fake, pi } = world([CAPS]);
	await assert.rejects(pi.call({ action: "create", title: "x", description: "lost" }, NO_UI), /create does not take description; it takes title, body/);
	await assert.rejects(pi.call({ action: "comment", ticket: "42", body: "x", comment: "c1" }, NO_UI), /does not take comment;/);
	assert.deepEqual(fake.work(), []);
});

/** The fake, but ttt `command` really runs a program that outlives its limit, is killed from outside, or is aborted. */
function cut(command: string, how: "timeout" | "kill" | "abort") {
	const fake = fakeTtt([CAPS, ME, COMMENTED, { match: ["show"], stdout: showToon() }]);
	const stop = new AbortController();
	const runner: Runner = (bin, args, options) => {
		if (args[0] !== command) return spawnRunner(bin, args, options);
		if (how === "abort") setTimeout(() => stop.abort(), 50);
		return spawnRunner(process.execPath, ["-e", how === "kill" ? "process.kill(process.pid, 'SIGKILL')" : "setTimeout(() => {}, 20000)", ...args], { ...options, signal: stop.signal, ...(how === "timeout" ? { timeout: 50 } : {}) });
	};
	return loadPi(fake.env, createTeamWork({ env: fake.env, runner }));
}

for (const how of ["timeout", "kill", "abort"] as const) {
	test(`a write cut short (${how}) says it may have been posted, and does not repeat the text (TWR-F005)`, async () => {
		for (const [command, params, advice] of [
			["create", { action: "create", title: "x", body: "the whole body" }, /may have been (created|posted).*check with (action=)?list.*before/i],
			["comment", { action: "comment", ticket: "42", body: "the whole body" }, /may have been posted.*check with action=comments.*before/i],
			["edit", { action: "edit", ticket: "42", body: "the whole body" }, /may have been (made|changed).*check with action=show.*before/i],
			["done", { action: "close", tickets: [{ ticket: "MP-1", message: "the whole body" }] }, /Some may be closed.*repeat the same call/],
		] as const) {
			await assert.rejects(cut(command, how).call(params, NO_UI), (e: Error) => advice.test(e.message) && !e.message.includes("the whole body"), command);
		}
	});
}

test("a close that ends without a result says that some tickets may be closed and that the same call is safe", async () => {
	const { pi } = world([CAPS, { match: ["done"], code: 1, stderr: "killed" }]);
	await assert.rejects(pi.call({ action: "close", tickets: [{ ticket: "MP-1", message: "x" }] }, NO_UI), /Some may be closed.*repeat the same call/);
});

// ---- an older ttt

for (const [missing, params] of [
	["done-list", { action: "close", tickets: [{ ticket: "MP-1", message: "x" }] }],
	["source-search", { action: "list" }],
	["strict-labels", { action: "edit", ticket: "42", label: "bug" }],
	["comment-file", { action: "comment", ticket: "42", body: "x" }],
	["json", { action: "create", title: "x" }],
] as const) {
	test(`${params.action} on a ttt without ${missing} names the version it needs and runs nothing`, async () => {
		const { fake, pi } = world([capsOf(without(missing))]);
		await assert.rejects(pi.call(params, NO_UI), new RegExp(`${params.action} needs ttt >= \\d+\\.\\d+\\.\\d+ .*${missing}.*npm i -g team-toon-tack`));
		assert.deepEqual(fake.work(), []);
	});
}

test("the everyday temp folder holds nothing afterwards, even when ttt refuses", async () => {
	const { files, pi } = world([CAPS, { match: ["comment"], code: 7, stdout: JSON.stringify({ v: 1, command: "comment", ok: false, error: { code: "not_found", message: "Issue SKALD-404 not found." } }) }]);
	await assert.rejects(pi.call({ action: "comment", ticket: "404", body: "x" }, NO_UI), /SKALD-404 not found/);
	assert.equal(existsSync(files[0]!.path), false);
});

// ---- second review

test("create under a parent of another Linear team asks as for the ticket itself (R2-F004)", async () => {
	const child = (parent: string) => ({ action: "create", title: "child", body: "Hello", parent });
	const headless = linear({ "X-1": false }, ME, CREATED);
	const { text, details } = await headless.pi.call(child("X-1"), NO_UI);
	assert.match(text, /nothing was posted.*\nX-1 \(Task X-1\).*team/);
	assert.equal(details.posted, false);
	const no = linear({ "X-1": false }, ME, CREATED);
	await no.pi.call(child("X-1"), { answer: false });
	assert.match(no.pi.confirms[0]!.message, /X-1[\s\S]*Hello/);
	const yes = linear({ "X-1": false }, ME, CREATED);
	await yes.pi.call(child("X-1"), { answer: true });
	const own = linear({ "MP-1": true }, ME, CREATED);
	await own.pi.call(child("MP-1"), NO_UI);
	assert.deepEqual(own.pi.confirms, []);
	assert.deepEqual([headless, no, yes, own].map((w) => wrote(w).includes("create")), [false, false, true, true]);
});

test("on GitLab a write needs the ttt that refuses quick actions (R2-F005)", async () => {
	const gitlab = { source: "gitlab", name: "GitLab", project: "wayne930242/skald", capabilities: {} };
	const old = world([capsOf(without("quick-action-guard"), gitlab), ME, COMMENTED, CREATED]);
	for (const params of [{ action: "comment", ticket: "42", body: "x" }, { action: "create", title: "x", body: "x" }, { action: "edit", ticket: "42", body: "x" }]) {
		await assert.rejects(old.pi.call(params, NO_UI), new RegExp(`${params.action} needs ttt >= 4\\.4\\.0 .*quick-action-guard`));
	}
	assert.deepEqual(old.fake.work(), []);
	const now = world([capsOf(FEATURES, gitlab), COMMENTED]);
	await now.pi.call({ action: "comment", ticket: "42", body: "x" }, NO_UI);
	const github = world([capsOf(without("quick-action-guard")), COMMENTED]);
	await github.pi.call({ action: "comment", ticket: "42", body: "/close" }, NO_UI);
	assert.deepEqual([now, github].map((w) => w.fake.work().map(([c]) => c)), [["comment"], ["comment"]]);
});

test("on GitLab a single close needs that ttt too, unless a work order closes the ticket (R3-F002)", async () => {
	const gitlab = { source: "gitlab", name: "GitLab", project: "wayne930242/skald", capabilities: {} };
	const old = capsOf(without("quick-action-guard", "done-list"), gitlab);
	const show: Rule = { match: ["show", "--remote"], stdout: showToon() };
	const free: Rule = { match: ["order", "list"], stdout: "" };
	const call = { action: "close", ticket: "42", message: "Done.\n/close" };
	const refused = world([old, show, free]);
	for (let i = 1; i <= 2; i++) {
		await assert.rejects(refused.pi.call(call, NO_UI), /close needs ttt >= 4\.4\.0 \(quick-action-guard\).*Nothing changed/);
		assert.ok(!refused.fake.work().some(([c]) => c === "done"));
		// An upgrade in between is seen: the ability is asked again each time
		assert.equal(refused.fake.calls().filter(({ argv }) => argv[0] === "capabilities").length, i);
	}
	const github = world([capsOf(without("quick-action-guard", "done-list")), show, free, { match: ["done"], stdout: "" }]);
	await github.pi.call(call, NO_UI);
	const held = world([old, show, { match: ["order", "list"], stdout: "demo/2026-11-30-a  sealed  1 in-review  owner me@box\n" }, { match: ["order", "show"], stdout: readFileSync(join(FIXTURES, "order-open.toon"), "utf8") }, { match: ["order", "close"], stdout: "" }]);
	await held.pi.call({ ...call, mergedSha: "9a8b7c6" }, NO_UI);
	assert.deepEqual([github, held].map((w) => w.fake.work().at(-1)!.slice(0, 2)), [["done", "SKALD-42"], ["order", "close"]]);
});

test("a ticket that starts with - is refused by every action, and nothing runs (R2-F007)", async () => {
	const { fake, pi } = world([CAPS]);
	const flag = "--related=1";
	for (const params of [
		{ action: "edit", ticket: flag, title: "x" }, { action: "comment", ticket: ` ${flag}`, body: "x" }, { action: "show", ticket: "-h" }, { action: "create", title: "x", parent: flag },
		{ action: "close", tickets: [{ ticket: "42", message: "x" }, { ticket: flag, message: "x" }] }, { action: "close", ticket: flag, message: "x" },
		{ action: "start", ticket: flag }, { action: "pickup", ticket: flag }, { action: "release", ticket: flag }, { action: "comments", ticket: flag }, { action: "attachments", ticket: flag },
		{ action: "declare", ticket: flag, risk: "x" }, { action: "handoff", ticket: flag, branch: "b", head: "h", next: "n" },
	]) await assert.rejects(pi.call(params, NO_UI), /ticket.*must not start with "-"/, params.action);
	assert.deepEqual(fake.work(), []);
});

test("a Linear issue URL names its ticket in every action (R2-F008)", async () => {
	const url = (id: string, org = "acme") => `https://linear.app/${org}/issue/${id}/fix-the-dice`;
	const show = (id: string): Rule => ({ match: ["show", id], stdout: showToon({ id, title: `Task ${id}`, teamConfigured: true, url: url(id) }) });
	const w = () => world([capsOf(FEATURES, { source: "linear", name: "Linear", capabilities: {} }), show("MP-2"), show("MP-3"), ME, COMMENTED, CREATED, closed(outcome("MP-2"))]);
	const comment = w();
	await comment.pi.call({ action: "comment", ticket: url("mp-2"), body: "x" }, NO_UI);
	assert.deepEqual(comment.fake.work().at(-1)!.slice(0, 2), ["comment", "MP-2"]);
	const create = w();
	await create.pi.call({ action: "create", title: "x", parent: `${url("MP-2")}#comment-1` }, NO_UI);
	assert.ok(create.fake.work().at(-1)!.includes("--parent=MP-2"));
	const close = w();
	await close.pi.call({ action: "close", tickets: [{ ticket: url("MP-2"), message: "x" }] }, NO_UI);
	assert.deepEqual(JSON.parse(close.files[0]!.text), [{ id: "MP-2", message: "x" }]);
	const read = w();
	assert.equal((await read.pi.call({ action: "pickup", ticket: url("MP-2") }, NO_UI)).details.ticket, "MP-2");

	// The same number in somebody else's Linear is another ticket.
	const other = w();
	await assert.rejects(other.pi.call({ action: "comment", ticket: url("MP-2", "other"), body: "x" }, NO_UI), /Linear workspace other.*acme/);
	const list = await other.pi.call({ action: "close", tickets: [{ ticket: url("MP-3", "other"), message: "x" }, { ticket: url("MP-2"), message: "x" }] }, NO_UI);
	assert.match(list.text, /^1 of 2 need attention:\n.*MP-3.*Linear workspace other/);
	assert.deepEqual(JSON.parse(other.files[0]!.text), [{ id: "MP-2", message: "x" }]);
	assert.deepEqual(wrote(other), ["done"]);
});
