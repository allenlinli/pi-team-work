/** create: one new ticket, and what keeps it linked to a todo. It claims nothing. */

import { text as nonempty } from "../around.ts";
import { askUnlessOwn, type Gate, whyOutside } from "../own-project.ts";
import { dataOf, isRecord, TeamWorkRefusal, type Ttt, writing } from "../ttt.ts";
import { todoSeed } from "./start.ts";
import type { ActionResult } from "./types.ts";

export interface CreateParams {
	title: string;
	body?: string;
	assignee?: string;
	label?: string;
	priority?: number;
	parent?: string;
	status?: string;
	/** The caller's todo the ticket belongs to. */
	todo?: number;
}

/** The one current user's key; undefined when several or none are configured. */
async function currentUser(ttt: Ttt): Promise<string | undefined> {
	const { currentUser: user } = await dataOf(ttt, ["config", "show"], "config show");
	return nonempty(Array.isArray(user) ? (user.length === 1 ? user[0] : undefined) : user);
}

export async function create(ttt: Ttt, p: CreateParams, gate: Gate): Promise<ActionResult> {
	// A child also changes its parent, so another team's parent asks as the ticket itself would.
	const outside = p.parent === undefined ? [] : [await whyOutside(ttt, gate.caps, p.parent)];
	const stop = await askUnlessOwn(gate, "create", [], outside, [p.title, p.body].filter(Boolean).join("\n\n"));
	if (stop) return stop;
	const named = p.assignee?.trim();
	const assignee = named === "none" ? undefined : (named || (await currentUser(ttt)));
	const flags = { title: p.title, description: p.body, assignee, label: p.label, priority: p.priority, parent: p.parent, status: p.status };
	const args = Object.entries(flags).flatMap(([name, value]) => (value === undefined ? [] : [`--${name}=${value}`]));
	const { ticket } = await writing(
		dataOf(ttt, ["create", "--no-interactive", ...args], "create"),
		"The ticket may have been created: check with action=list (query: its title) before you create it again.",
	);
	if (!isRecord(ticket) || !nonempty(ticket.id)) throw new TeamWorkRefusal("ttt create returned no ticket id. Check the tracker before retrying.");
	const id = String(ticket.id);
	const url = nonempty(ticket.url) ?? "";
	const status = nonempty(ticket.status) ?? "";
	const seed = todoSeed({ id, title: p.title, status, state: "", labels: [], assignees: [], url, description: p.body ?? "" }, undefined, gate.caps.workspace?.source);
	const link = p.todo === undefined ? undefined : `todo ${JSON.stringify({ action: "update", id: p.todo, metadata: seed.metadata })}`;
	return {
		text: [
			`Created ${id}${status ? ` (${status})` : ""}, not claimed.`,
			...(url ? [url] : []),
			...(assignee ? [`Assigned: ${assignee}`] : [named === "none" ? "Unassigned." : "Unassigned: the workspace has no single current user; pass assignee to name one."]),
			...(link ? ["Link your todo to it now, with this call:", link] : ["Todo seed (keep metadata unchanged; replace the anchor):", JSON.stringify(seed, null, 2)]),
		].join("\n"),
		details: { action: "create", ticket: id, ...(url ? { url } : {}), todoSeed: seed, ...(p.todo === undefined ? {} : { todo: p.todo }) },
	};
}
