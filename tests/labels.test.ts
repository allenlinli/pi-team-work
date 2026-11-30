import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeTtt, loadPi, type Rule } from "./helpers.ts";

const LABEL_HELP: Rule = { match: ["label", "--help"], stdout: "ttt label list|create|edit|bind\n  bind <in-progress|in-review|canceled> <name>\n" };
const LIST: Rule = {
	match: ["label", "list"],
	stdout: JSON.stringify([
		{ name: "type: bug", color: "d73a4a", description: "Something is broken" },
		{ name: "status: in progress", color: "fbca04", description: "" },
	]),
};

const labelCalls = (work: string[][]) => work.filter((argv) => argv[0] === "label" && argv[1] !== "--help");

test("labels list reads `ttt label list --json` and asks nothing", async () => {
	const fake = fakeTtt([LABEL_HELP, LIST]);
	const pi = loadPi(fake.env);
	const { text, details } = await pi.call({ action: "labels", op: "list" });
	assert.deepEqual(labelCalls(fake.work()), [["label", "list", "--json"]]);
	assert.match(text, /type: bug/);
	assert.match(text, /#d73a4a/);
	assert.equal((details.labels as unknown[]).length, 2);
	assert.equal(pi.confirms.length, 0);
});

test("labels create, edit, and bind build ttt label argv and run only after confirmation", async () => {
	const fake = fakeTtt([LABEL_HELP, { match: ["label"], stdout: "done\n" }]);
	const pi = loadPi(fake.env);
	await pi.call({ action: "labels", op: "create", name: "status: in review", color: "1D76DB", description: "Waiting for review" }, { answer: true });
	await pi.call({ action: "labels", op: "edit", name: "status: in review", newName: "status: review", color: "#0e8a16" }, { answer: true });
	await pi.call({ action: "labels", op: "bind", role: "in-review", name: "status: review" }, { answer: true });
	assert.deepEqual(labelCalls(fake.work()), [
		["label", "create", "status: in review", "--color", "1d76db", "--description", "Waiting for review"],
		["label", "edit", "status: in review", "--name", "status: review", "--color", "0e8a16"],
		["label", "bind", "in-review", "status: review"],
	]);
	assert.equal(pi.confirms.length, 3);
	assert.match(pi.confirms[2]?.message ?? "", /ttt label bind in-review "status: review"/);
});

test("a label write the user declines, or one without a UI, runs nothing", async () => {
	const fake = fakeTtt([LABEL_HELP, { match: ["label"], stdout: "done\n" }]);
	const pi = loadPi(fake.env);
	const no = await pi.call({ action: "labels", op: "create", name: "wip" }, { answer: false });
	assert.match(no.text, /did not confirm/);
	const headless = await pi.call({ action: "labels", op: "create", name: "wip" }, { hasUI: false });
	assert.match(headless.text, /nothing ran/);
	assert.deepEqual(labelCalls(fake.work()), []);
});

test("labels refuses bad arguments before running anything", async () => {
	const fake = fakeTtt([LABEL_HELP]);
	const pi = loadPi(fake.env);
	await assert.rejects(pi.call({ action: "labels", op: "create" }), /labels create needs name/);
	await assert.rejects(pi.call({ action: "labels", op: "edit", name: "wip" }), /needs newName, color, or description/);
	await assert.rejects(pi.call({ action: "labels", op: "bind", name: "wip" }), /needs role/);
	await assert.rejects(pi.call({ action: "labels", op: "create", name: "wip", color: "red" }), /color must be six hex digits/);
	await assert.rejects(pi.call({ action: "labels", op: "create", name: "--force" }), /must not start with "-"/);
	assert.deepEqual(labelCalls(fake.work()), []);
});

test("labels on a ttt without `ttt label` refuses naming 3.20.0", async () => {
	const fake = fakeTtt([{ match: ["label", "--help"], stdout: "Unknown command: label\nRun 'ttt help' for usage.\n" }]);
	await assert.rejects(loadPi(fake.env).call({ action: "labels", op: "list" }), /needs ttt ≥3\.20\.0/);
});
