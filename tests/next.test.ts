import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { createTeamWork } from "../src/index.ts";
import { legacyPaths } from "../src/paths.ts";
import type { Runner } from "../src/ttt.ts";
import { ago, FEATURES, main, userClaim } from "./claims-world.ts";
import { capsToon, loadPi } from "./helpers.ts";

const ticket = (n: number, fields: Record<string, unknown> = {}) => ({ id: `MP-${n}`, status: "Todo", title: `Page ${n}`, priority: 2, createdAt: ago(n), children: [], blockers: [], ...fields });
const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
const down = { code: 1, stdout: "", stderr: "unavailable" };
const json = (command: string, data: unknown) => ok(JSON.stringify({ v: 1, command, ok: true, data }));

function board(options: { noSb?: boolean; old?: boolean; badGit?: boolean; truncated?: boolean; badList?: boolean; modules?: boolean } = {}) {
	const root = mkdtempSync(join(tmpdir(), "next-")), cwd = join(root, "repo"), other = join(root, "other");
	const cli = join(root, "pi-straw-boss", "dist", "server", "cli.mjs");
	mkdirSync(join(root, "pi-straw-boss", "dist", "server"), { recursive: true });
	writeFileSync(join(root, "pi-straw-boss", "package.json"), JSON.stringify({ name: "pi-straw-boss" }));
	writeFileSync(cli, "");
	for (const dir of [cwd, other]) {
		mkdirSync(join(dir, ".ttt"), { recursive: true });
		const paths = legacyPaths(join(dir, ".ttt"));
		writeFileSync(paths.local, encode({ current_user: "me" }));
		writeFileSync(paths.config, encode({ users: { me: { email: "me@example.org" } } }));
	}
	if (options.modules) writeFileSync(join(cwd, ".gitmodules"), "");
	const shows: string[][] = [], owners: string[][] = [], git: string[][] = [], unexpected: string[][] = [];
	const lists = new Map<string, ReturnType<typeof ticket>[]>(), held = new Map<string, unknown>();
	let active = 0, peak = 0, overlap = false, reading = false;
	const runner: Runner = async (bin, args, run) => {
		if (bin === "git") {
			git.push(args);
			if (args.includes("config")) return ok(args.includes("-f") ? "submodule.app.path\napp\0submodule.app.url\nhttps://git.example.org/o/app.git\0" : "remote.origin.url\nhttps://git.example.org/o/repo.git\0");
			if (args.includes("ls-remote") && args.includes("--heads")) {
				overlap ||= active > 0;
				reading = true;
				await new Promise<void>(resolve => setImmediate(resolve));
				reading = false;
				const branch = args.includes("https://git.example.org/o/app.git") ? "fix/mp-90" : "ci/mp-12-page";
				return options.badGit ? down : ok(`${"a".repeat(40)}\trefs/heads/${branch}\n`);
			}
		} else if (args[0] === cli && args[1] === "owner") {
			owners.push(args.slice(1));
			overlap ||= reading;
			peak = Math.max(peak, ++active);
			await new Promise<void>(resolve => setImmediate(resolve));
			overlap ||= reading;
			active--;
			const row = held.get(args[2]!);
			return row === "down" ? down : ok(JSON.stringify(row ?? { owners: [] }));
		} else if (args[0] === "capabilities") return ok(capsToon({ ttt: "4.2.3", workspace: { source: "linear" }, features: options.old ? FEATURES : [...FEATURES, "list-fields"] }));
		else if (args[0] === "--version") return ok("4.2.3");
		else if (args[0] === "config" && args[1] === "paths") return ok(JSON.stringify(legacyPaths(join(run.cwd, ".ttt"))));
		else if (args[0] === "config" && args[1] === "show") return json("config show", { currentUser: "me", statusTransitions: { todo: ["Todo", "Ready"] } });
		else if (args[0] === "show") {
			shows.push(args);
			const tickets = lists.get(`${run.cwd}:${args[args.indexOf("--priority") + 1]}`) ?? [];
			return options.badList ? down : json("show", { remote: true, tickets, count: tickets.length, truncated: !!options.truncated });
		}
		unexpected.push(args);
		return down;
	};
	const env = { TTT_BIN: "ttt", HOME: root };
	const pi = loadPi(env, createTeamWork({ env, runner }), options.noSb ? [] : [{ name: "pool", path: cli }]);
	return { cwd, other, held, shows, owners, git, unexpected, peak: () => peak, overlap: () => overlap,
		list: (tickets: ReturnType<typeof ticket>[], priorities = "urgent,high", dir = cwd) => lists.set(`${dir}:${priorities}`, tickets),
		call: (limit = 10, repos?: string[]) => pi.call({ action: "next", limit, repos }, { cwd }),
	};
}

const offered = (text: string) => [...text.matchAll(/^(MP-\d+) (?:urgent|high|medium|low|none) /gm)].map(m => m[1]);

test("next sorts the whole tier across a 100-row page border before limiting, overlapping git with up to six owner reads", async () => {
	const w = board();
	w.list([...Array.from({ length: 100 }, (_, i) => ticket(i + 1)), ticket(101, { dueDate: "2026-12-04" }), ticket(102, { priority: 1 }), ticket(103, { dueDate: "2027-01-19" })]);
	const { text } = await w.call(5);
	assert.deepEqual(offered(text), ["MP-102", "MP-101", "MP-103", "MP-100", "MP-99"]);
	assert.match(text, /MP-101 high due 12-04/);
	assert.deepEqual(w.shows, [["show", "--remote", "--any-cycle", "--user", "any", "--status", "Todo", "--priority", "urgent,high", "--json"]]);
	assert.equal(w.peak(), 6);
	assert.ok(w.overlap());
	assert.ok(w.owners.every(([, , here, json]) => here === "--here" && json === "--json"));
	assert.deepEqual(w.unexpected, []);
	assert.match(text, /Boxes: not asked/);
});

test("next accepts a timestamp deadline (Trello), missing optional fields and a priority tie on age", async () => {
	const w = board();
	w.list([ticket(1, { dueDate: "2027-02-01T00:00:00.000Z", children: undefined, blockers: undefined }), ticket(2, { createdAt: undefined }), ticket(3, { dueDate: "2027-02-01T00:00:00.000Z" })]);
	const { text } = await w.call(3);
	assert.deepEqual(offered(text), ["MP-3", "MP-1", "MP-2"]);
});

test("next leaves out a main's list, a claim, branches, open children and blockers; only counts other people's work", async () => {
	const w = board({ modules: true });
	w.list([ticket(1, { assignee: "ME@example.org" }), ticket(2, { assignees: ["me@example.org", "someone"] }),
		ticket(3, { children: [{ id: "X-1", statusType: "started" }] }), ticket(4, { blockers: ["X-2"] }),
		ticket(5, { children: [{ statusType: "completed" }, { statusType: "canceled" }] }), ticket(6), ticket(7),
		ticket(8, { priority: 1, assignee: "other" }), ticket(9, { priority: 1, assignee: "other" }), ticket(10, { status: "Not Todo" }), ticket(12), ticket(90)]);
	w.held.set("MP-6", { owners: [main({ relation: "next" })] });
	w.held.set("MP-7", { owners: [main({ kind: "pool", relation: "claimed" })] });
	w.held.set("MP-1", { owners: [userClaim()] });
	const { text } = await w.call();
	assert.deepEqual(offered(text), ["MP-5", "MP-2", "MP-1"]);
	for (const line of [/MP-3 .*sub-ticket/, /MP-4 .*X-2/, /MP-6 .*next/, /MP-7 .*claimed/, /MP-12 branch ci\/mp-12-page/, /MP-90 branch fix\/mp-90/, /assigned to others: other 2 urgent/]) assert.match(text, line);
	assert.doesNotMatch(text, /MP-(8|9|10)\b/);
	assert.equal(w.git.filter(a => a.includes("ls-remote")).length, 2);
	assert.deepEqual(w.unexpected, []);
});

test("next widens by priority only as needed, once across repos; an absent sb is explicit", async () => {
	const w = board({ noSb: true });
	w.list([ticket(1)]);
	w.list([ticket(2, { priority: 1 })], "urgent,high", w.other);
	w.list([ticket(3, { priority: 3 })], "medium");
	w.list([ticket(4, { priority: 0 }), ticket(5, { priority: 4 })], "low,none");
	const { text } = await w.call(5, [".", w.other, w.cwd]);
	assert.deepEqual(offered(text), ["MP-2", "MP-1", "MP-3", "MP-5", "MP-4"]);
	assert.match(text, /MP-2 .*other/);
	assert.match(text, /Holders not known: no sb here/);
	assert.equal(w.shows.length, 6);
	assert.equal(w.git.filter(a => a.includes("ls-remote")).length, 2);
	assert.deepEqual(w.owners, []);
});

for (const [name, options, reason] of [["git", { badGit: true }, /git.*origin/i], ["ttt", { badList: true }, /ttt.*show/i], ["cut page", { truncated: true }, /ttt.*truncated/i]] as const) {
	test(`next never offers an unchecked ticket: ${name}`, async () => {
		const w = board(options);
		w.list([ticket(1)]);
		const { text } = await w.call(1);
		assert.deepEqual(offered(text), []);
		assert.match(text, reason);
		assert.equal(w.shows.length, 1);
		assert.doesNotMatch(text, /0 free of 0 Todo/, "a failed source is not an empty list");
	});
}

test("next refuses malformed ownership and dependency lists rather than assuming no other assignees or blockers", async () => {
	for (const invalid of [{ assignees: null }, { blockers: null }, { children: null }]) {
		const w = board();
		w.list([ticket(11, invalid)]);
		const { text } = await w.call(1);
		assert.match(text, /ttt show.*invalid/);
		assert.deepEqual(offered(text), []);
	}
});

test("next reports a broken sb only once for an entire tier and does not keep asking it for lower priorities", async () => {
	const w = board();
	w.list([ticket(12), ticket(11)]);
	w.held.set("MP-12", "down");
	w.held.set("MP-11", "down");
	const { text } = await w.call();
	assert.deepEqual(offered(text), []);
	assert.match(text, /sb owner failed/);
	assert.equal(w.shows.length, 1);
});

test("next distinguishes a failed and partial sb from an absent sb", async () => {
	const w = board();
	w.list([ticket(1), ticket(2), ticket(3)]);
	w.held.set("MP-2", "down");
	w.held.set("MP-3", { owners: [], partial: ["todos"] });
	const { text } = await w.call(1);
	assert.deepEqual(offered(text), ["MP-1"]);
	assert.match(text, /MP-2 .*sb/);
	assert.match(text, /MP-3 .*sb.*todos/);
});

test("next refuses ttt without list-fields before listing or asking git or sb", async () => {
	const w = board({ old: true });
	await assert.rejects(w.call(), /list-fields.*npm i -g team-toon-tack@latest/);
	assert.deepEqual([...w.shows, ...w.owners, ...w.git], []);
});
