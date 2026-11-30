#!/usr/bin/env node
// A stand-in for ttt in tests. It appends its argv (and the folder it ran in)
// to $FAKE_TTT_DIR/calls.jsonl and answers with the first rule in
// $FAKE_TTT_DIR/rules.json whose `match` tokens all appear in argv.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.FAKE_TTT_DIR;
if (!dir) {
	process.stderr.write("fake ttt: FAKE_TTT_DIR is not set\n");
	process.exit(97);
}
const argv = process.argv.slice(2);
const sbVars = Object.keys(process.env).filter((k) => k.startsWith("PI_SUBAGENT_") || k.startsWith("SB_"));
const toonDir = process.env.TOON_DIR ?? null;
const linearToonDir = process.env.LINEAR_TOON_DIR ?? null;
appendFileSync(join(dir, "calls.jsonl"), `${JSON.stringify({ argv, cwd: process.cwd(), sbVars, toonDir, linearToonDir })}\n`);
const rules = JSON.parse(readFileSync(join(dir, "rules.json"), "utf8"));
const rule = rules.find((r) => r.match.every((token) => argv.includes(token)));
if (!rule) {
	process.stderr.write(`fake ttt: no rule for ${JSON.stringify(argv)}\n`);
	process.exit(98);
}
if (rule.stdout) process.stdout.write(rule.stdout);
if (rule.stderr) process.stderr.write(rule.stderr);
process.exit(rule.code ?? 0);
