/** edit: replaces the fields it is given and leaves the others. */

import { askUnlessOwn, type Gate, whyOutside } from "../own-project.ts";
import { named } from "../ticket.ts";
import { dataOf, TeamWorkRefusal, type Ttt, writing } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

export interface EditParams {
	ticket: string;
	title?: string;
	body?: string;
	label?: string;
	priority?: number;
}

/** ttt's field names, where the parameter has another. */
const FIELD: Record<string, string> = { labelIds: "labels", description: "body" };

export async function edit(ttt: Ttt, p: EditParams, gate: Gate): Promise<ActionResult> {
	const args = [
		...(p.title !== undefined ? [`--title=${p.title}`] : []),
		...(p.body !== undefined ? [`--description=${p.body}`] : []),
		...(p.label !== undefined ? [`--label=${p.label}`, "--strict-labels"] : []),
		...(p.priority !== undefined ? [`--priority=${p.priority}`] : []),
	];
	if (!args.length) throw new TeamWorkRefusal("edit needs title, body, bodyFile, label or priority.");
	const stop = await askUnlessOwn(gate, "edit", [p.ticket], [await whyOutside(ttt, gate.caps, p.ticket)], args.join("\n"));
	if (stop) return stop;
	const data = await writing(
		dataOf(ttt, ["edit", p.ticket, ...args, "--no-interactive"], "edit"),
		"The change may have been made: check with action=show before you repeat it.",
	);
	const id = typeof data.id === "string" ? data.id : p.ticket;
	const changed = (Array.isArray(data.changed) ? data.changed : []).map((name) => FIELD[String(name)] ?? String(name));
	return { text: `${named(id, data.title)} updated: ${changed.join(", ")}.`, details: { action: "edit", ticket: id, changed } };
}
