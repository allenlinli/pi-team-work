/** edit: replaces the fields it is given and leaves the others. */

import { askUnlessOwn, type Gate } from "../own-project.ts";
import { dataOf, TeamWorkRefusal, type Ttt } from "../ttt.ts";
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
	const stop = await askUnlessOwn(ttt, gate, "edit", [p.ticket], args.join("\n"));
	if (stop) return stop;
	const data = await dataOf(ttt, ["edit", p.ticket, ...args, "--no-interactive"], "edit");
	const id = typeof data.id === "string" ? data.id : p.ticket;
	const changed = (Array.isArray(data.changed) ? data.changed : []).map((name) => FIELD[String(name)] ?? String(name));
	return { text: `${id} updated: ${changed.join(", ")}.`, details: { action: "edit", ticket: id, changed } };
}
