import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { checkCapabilities, compareVersions, createTtt, spawnRunner, outputOf } from "../src/ttt.ts";
import { parseRemote } from "../src/project.ts";
import { capsToon, fakeTtt, type Rule } from "./helpers.ts";

function check(rules: Rule[], env: NodeJS.ProcessEnv = {}) {
	const fake = fakeTtt(rules, env);
	return { fake, run: () => checkCapabilities(createTtt(spawnRunner, fake.env, tmpdir())) };
}

test("versions compare by number, and a prerelease sorts before its release", () => {
	assert.equal(compareVersions("3.18.0", "3.18.0"), 0);
	assert.equal(compareVersions("3.9.9", "3.18.0"), -1);
	assert.equal(compareVersions("4.0.0", "3.18.0"), 1);
	assert.equal(compareVersions("v3.18.1", "3.18.0"), 1);
	assert.equal(compareVersions("3.18.0-beta.1", "3.18.0"), -1);
});

test("ttt 3.14.1, which has no capabilities command, is refused with the version it needs and the upgrade", async () => {
	const { run } = check([
		{ match: ["capabilities"], stderr: "Unknown command: capabilities\n", code: 1 },
		{ match: ["--version"], stdout: "team-toon-tack v3.14.1\n" },
	]);
	await assert.rejects(run, (error: Error) => {
		assert.match(error.message, /ttt 3\.14\.1 has no `ttt capabilities --toon`/);
		assert.match(error.message, />= 3\.18\.0/);
		assert.match(error.message, /npm i -g team-toon-tack@\^3\.18\.0/);
		return true;
	});
});

test("a ttt that is too old or lacks handoff is refused", async () => {
	await assert.rejects(check([{ match: ["capabilities"], stdout: capsToon({ ttt: "3.17.1" }) }]).run, /ttt 3\.17\.1 is too old.*>= 3\.18\.0/);
	await assert.rejects(
		check([{ match: ["capabilities"], stdout: capsToon({ ttt: "3.19.0", features: ["capabilities", "show-toon"] }) }]).run,
		/lacks handoff/,
	);
});

test("outside a ttt workspace, or with a source this ttt does not know, the check refuses", async () => {
	await assert.rejects(check([{ match: ["capabilities"], stdout: capsToon({ workspace: null }) }]).run, /No ttt workspace.*ttt init/);
	await assert.rejects(
		check([{ match: ["capabilities"], stdout: capsToon({ workspace: { source: "jira", capabilities: {} } }) }]).run,
		/source jira is not one ttt 3\.18\.0 supports/,
	);
});

test("a missing ttt binary says how to install it", async () => {
	const { run } = check([], { TTT_BIN: "/nonexistent/ttt" });
	await assert.rejects(run, /ttt was not found \(\/nonexistent\/ttt\).*npm i -g team-toon-tack@\^3\.18\.0/);
});

test("3.18.0 in a github workspace passes and reports the workspace", async () => {
	const caps = await check([{ match: ["capabilities"], stdout: capsToon() }]).run();
	assert.equal(caps.ttt, "3.18.0");
	assert.equal(caps.workspace?.source, "github");
	assert.equal(caps.workspace?.capabilities.claims, true);
});

test("neither a failed git command nor a parsed remote shows the credential of a remote's URL (R2-F001)", () => {
	const stderr = "fatal: could not read Password for 'https://FAKE-TOKEN@gitlab.com': terminal prompts disabled\nssh://git:p@FAKE-TOKEN@host/x";
	assert.equal(outputOf({ code: 128, stdout: "", stderr }), "fatal: could not read Password for 'https://gitlab.com': terminal prompts disabled\nssh://host/x");
	const mail = "assign bob@example.com, see https://example.com/@bob";
	assert.equal(outputOf({ code: 1, stdout: "", stderr: mail }), mail);
	for (const url of [
		"https://oauth2:FAKE-TOKEN%40gitlab.com/o/r.git", "https://u:a/FAKE-TOKEN@gitlab.com/o/r.git", "https://u:1/FAKE-TOKEN@gitlab.com/o/r.git", "https://FAKE-TOKEN/@gitlab.com/o/r.git",
		"https://u:pa'FAKE-TOKEN@gitlab.com/o/r.git", 'https://u:pa"FAKE-TOKEN@gitlab.com/o/r.git',
		"https://gitlab.com/o/r.git?private_token=FAKE-TOKEN", "https://u:p@FAKE-TOKEN%40gitlab.com/o/r.git?private_token=FAKE-TOKEN",
	]) {
		for (const quote of ["'", '"', ""]) {
			const shown = outputOf({ code: 128, stdout: "", stderr: `fatal: unable to access ${quote}${url}${quote} : ask me@example.com` });
			assert.equal(shown, `fatal: unable to access ${quote}https://gitlab.com/o/r.git${quote} : ask me@example.com`);
		}
	}
	for (const url of ["https://wei:p@FAKE-TOKEN@github.com/acme/app.git", "https://FAKE-TOKEN@github.com/acme/app", "ssh://git:FAKE-TOKEN@github.com:22/acme/app.git"]) {
		assert.deepEqual(parseRemote(url), { host: "github.com", path: "acme/app" }, url);
	}
	assert.equal(parseRemote("https://wei:12/FAKE-TOKEN@github.com/acme/app.git"), undefined);
});
