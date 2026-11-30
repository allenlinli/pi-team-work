/**
 * labels: list, create, edit, or bind the workspace's forge labels through
 * `ttt label` (ttt 3.20.0). list only reads. Every write shows the exact
 * command in a confirm dialog and runs only on yes; without a UI the
 * preview comes back and nothing runs.
 */

import { normalizeColor, parseLabelList } from "../labels.ts";
import type { TeamWorkParams } from "../params.ts";
import { TeamWorkRefusal, type Ttt } from "../ttt.ts";
import type { Confirmer } from "./handoff.ts";
import { LABELS_TTT, shellLine, UPGRADE_320 } from "./setup.ts";
import { type ActionResult, tail } from "./types.ts";

function nonEmpty(value: string | undefined): value is string {
	return typeof value === "string" && value.trim() !== "";
}

function plain(name: string, value: string): string {
	if (value.startsWith("-")) throw new TeamWorkRefusal(`labels: ${name} must not start with "-"; got ${JSON.stringify(value)}.`);
	return value;
}

/** The `ttt label` argv for a write; refuses missing or malformed arguments before anything runs. */
export function labelWriteArgv(params: TeamWorkParams): string[] {
	const op = params.op;
	// One `--flag=value` argument each, so a description such as "-y" or "--help" stays a value.
	const style = [...(params.color !== undefined ? [`--color=${normalizeColor(params.color)}`] : []), ...(nonEmpty(params.description) ? [`--description=${params.description}`] : [])];
	switch (op) {
		case "create":
			if (!nonEmpty(params.name)) throw new TeamWorkRefusal("labels create needs name.");
			return ["label", "create", plain("name", params.name.trim()), ...style];
		case "edit": {
			if (!nonEmpty(params.name)) throw new TeamWorkRefusal("labels edit needs name.");
			const rename = nonEmpty(params.newName) ? [`--name=${plain("newName", params.newName.trim())}`] : [];
			if (rename.length === 0 && style.length === 0) throw new TeamWorkRefusal("labels edit needs newName, color, or description.");
			return ["label", "edit", plain("name", params.name.trim()), ...rename, ...style];
		}
		case "bind":
			if (!params.role) throw new TeamWorkRefusal("labels bind needs role: in-progress, in-review, or canceled.");
			if (!nonEmpty(params.name)) throw new TeamWorkRefusal("labels bind needs name.");
			return ["label", "bind", params.role, plain("name", params.name.trim())];
		default:
			throw new TeamWorkRefusal(`labels needs op: list, create, edit, or bind; got ${String(op)}.`);
	}
}

async function requireLabelCommand(ttt: Ttt): Promise<void> {
	const help = await ttt.run(["label", "--help"]);
	if (!/\bbind\b/.test(help.stdout + help.stderr)) {
		throw new TeamWorkRefusal(`team_work action=labels needs ttt ≥${LABELS_TTT} (\`ttt label\`). Upgrade with \`${UPGRADE_320}\`; nothing ran.`);
	}
}

export async function labels(ttt: Ttt, params: TeamWorkParams, ui: Confirmer): Promise<ActionResult> {
	const op = params.op ?? "list";
	// Validate before touching ttt, so a bad call runs nothing at all.
	const argv = op === "list" ? ["label", "list", "--json"] : labelWriteArgv({ ...params, op });
	await requireLabelCommand(ttt);

	if (op === "list") {
		const run = await ttt.ok(argv, "ttt label list");
		const list = parseLabelList(run.stdout);
		if (!list) throw new TeamWorkRefusal("ttt label list --json printed no JSON list this package can read.");
		const text = list.length === 0 ? "The repo has no labels." : list.map((l) => `- ${l.name}${l.color ? ` (#${l.color})` : ""}${l.description ? `: ${l.description}` : ""}`).join("\n");
		return { text: `Labels (${list.length}):\n${text}`, details: { action: "labels", op, labels: list } };
	}

	const command = `ttt ${shellLine(argv)}`;
	const base = { action: "labels", op, argv };
	if (!ui.hasUI) return { text: `No UI to confirm in: nothing ran. The command would be:\n${command}`, details: { ...base, ran: false } };
	if (!(await ui.confirm(`Run ttt label ${op}?`, `This changes the tracker's labels:\n\n${command}`))) {
		return { text: `The user did not confirm; nothing ran.\n${command}`, details: { ...base, ran: false } };
	}
	const run = await ttt.ok(argv, `ttt label ${op}`);
	return { text: `${command}\n\nttt label said:\n${tail(run.stdout || run.stderr || "done")}`, details: { ...base, ran: true } };
}
