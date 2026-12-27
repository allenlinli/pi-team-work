/**
 * The everyday steps: create, comment, edit, show, list, and closing several
 * tickets at once. A call is checked whole before ttt runs: its fields, the
 * files it names, and the text it would post.
 */

import { closeList, type CloseItem } from "./actions/close.ts";
import { comment } from "./actions/comment.ts";
import { create } from "./actions/create.ts";
import { edit } from "./actions/edit.ts";
import { list } from "./actions/list.ts";
import { show } from "./actions/show.ts";
import type { ActionResult } from "./actions/types.ts";
import { askUnlessOwn, type Gate, refuseElsewhere, whyOutside } from "./own-project.ts";
import type { TeamWorkParams } from "./params.ts";
import { readText, sessionPath } from "./posting.ts";
import { ticketOf } from "./ticket-ref.ts";
import { compareVersions, TeamWorkRefusal, type Ttt } from "./ttt.ts";

type Field = keyof TeamWorkParams;

/** What each action takes. A field it would ignore is refused, so nothing the caller meant is lost. */
const FIELDS = {
	create: ["title", "body", "bodyFile", "assignee", "label", "priority", "parent", "status", "todo"],
	comment: ["ticket", "body", "bodyFile"],
	edit: ["ticket", "title", "body", "bodyFile", "label", "priority"],
	show: ["ticket"],
	list: ["query", "status", "label", "assignee", "priority", "limit"],
	close: ["ticket", "message", "mergedSha", "tickets"],
} as const satisfies Record<string, readonly Field[]>;
type Everyday = keyof typeof FIELDS;

/** The first ttt that lists each ability. */
const SINCE = { "comment-file": "3.18.0", json: "3.22.0", "source-search": "4.4.0", "done-list": "4.4.0", "strict-labels": "4.4.0", "quick-action-guard": "4.4.0" } as const;

/** Whether the caller meant something by it: some models fill every optional field with an empty value or false. */
const given = (value: unknown) => value !== undefined && value !== null && value !== "" && value !== false && !(Array.isArray(value) && value.length === 0);

/** `close` with one ticket keeps its own route (close.ts), which knows work orders. */
export function isEveryday(params: TeamWorkParams): boolean {
	if (params.action !== "close") return Object.hasOwn(FIELDS, params.action);
	checkFields(params);
	return given(params.tickets) || !given(params.ticket);
}

function checkFields(params: TeamWorkParams): void {
	const takes: readonly string[] = FIELDS[params.action as Everyday];
	const extra = Object.entries(params).filter(([name, value]) => name !== "action" && given(value) && !takes.includes(name)).map(([name]) => name);
	if (!extra.length) return;
	const inside = params.action === "close" ? " (commit, repo and messageFile go inside tickets)" : "";
	throw new TeamWorkRefusal(`${params.action} does not take ${extra.join(", ")}; it takes ${takes.join(", ")}${inside}. Nothing ran.`);
}

function need(params: TeamWorkParams, name: "ticket" | "title"): void {
	if (!params[name]?.trim()) throw new TeamWorkRefusal(`${params.action} needs ${name}.`);
}

function closeItems(params: TeamWorkParams, cwd: string, env: NodeJS.ProcessEnv): CloseItem[] {
	if (given(params.ticket)) throw new TeamWorkRefusal("close takes ticket or tickets, not both.");
	if (!params.tickets?.length) throw new TeamWorkRefusal("close needs ticket or tickets.");
	if (given(params.mergedSha) || given(params.message)) {
		throw new TeamWorkRefusal("close: mergedSha closes one ticket's work order, and message goes with ticket. In tickets give each its own commit and message.");
	}
	return params.tickets.map(({ ticket, commit, repo, message, messageFile }) => {
		const id = ticket?.trim();
		if (!id) throw new TeamWorkRefusal("close: each of tickets needs ticket.");
		if (given(message) && given(messageFile)) throw new TeamWorkRefusal(`close: ${id} takes message or messageFile, not both.`);
		const text = messageFile?.trim() ? readText(messageFile, cwd, env) : message;
		if (!text?.trim()) throw new TeamWorkRefusal(`close: ${id} needs message or messageFile, the completion comment.`);
		if (repo?.trim() && !commit?.trim()) throw new TeamWorkRefusal(`close: ${id}: repo goes with commit.`);
		return { id, ...(commit?.trim() ? { commit: commit.trim() } : {}), ...(repo?.trim() ? { repo: sessionPath(repo, cwd, env) } : {}), message: text };
	});
}

/** One call, checked, with its files read. Nothing ran yet. */
export interface Prepared {
	params: TeamWorkParams;
	items: CloseItem[];
	/** Everything it would post. */
	texts: string[];
}

export function prepare(raw: TeamWorkParams, cwd: string, env: NodeJS.ProcessEnv): Prepared {
	const params = { ...raw };
	const { action } = params;
	if (action === "comment" && !params.body?.trim() && !given(params.bodyFile)) {
		throw new TeamWorkRefusal("comment posts and needs body or bodyFile; action=comments reads.");
	}
	checkFields(params);
	if (action === "close") {
		const items = closeItems(params, cwd, env);
		return { params, items, texts: items.map((item) => item.message) };
	}
	if (action === "create") need(params, "title");
	else if (action !== "list") need(params, "ticket");
	if (params.title !== undefined && !params.title.trim()) delete params.title;
	if (given(params.bodyFile)) {
		if (given(params.body)) throw new TeamWorkRefusal(`${action}: give body or bodyFile, not both.`);
		params.body = readText(params.bodyFile!, cwd, env);
	} else if (!params.body?.trim()) delete params.body;
	if (!params.label?.trim()) delete params.label;
	else if (!/[^\s,]/.test(params.label)) throw new TeamWorkRefusal(`${action}: label holds no name. Nothing ran.`);
	for (const name of ["parent", "status"] as const) if (!params[name]?.trim()) delete params[name];
	return { params, items: [], texts: [params.title, params.body].filter((t) => t !== undefined) };
}

/** Refuses when this ttt lacks an ability the call needs, naming the version that has it. */
export function checkAbilities({ params }: Prepared, caps: Gate["caps"]): void {
	// Without a dialog, a line such as /close must not run as a GitLab command: that ttt refuses it.
	const guard = caps.workspace?.source === "gitlab" && params.body !== undefined ? ["quick-action-guard" as const] : [];
	const needs: Record<Everyday, (keyof typeof SINCE)[]> = {
		create: ["json", ...guard], comment: ["json", "comment-file", ...guard], show: [], list: ["json", "source-search"], close: ["json", "done-list"],
		edit: ["json", ...guard, ...(params.label !== undefined ? ["strict-labels" as const] : [])],
	};
	const missing = needs[params.action as Everyday].filter((feature) => !caps.features.includes(feature));
	if (!missing.length) return;
	const since = missing.map((feature) => SINCE[feature]).sort(compareVersions).at(-1);
	throw new TeamWorkRefusal(`${params.action} needs ttt >= ${since} (${missing.join(", ")}); this is ttt ${caps.ttt}. Nothing ran. Upgrade with \`npm i -g team-toon-tack@^${since}\`.`);
}

export async function runEveryday(ttt: Ttt, { params, items }: Prepared, gate: Gate): Promise<ActionResult> {
	refuseElsewhere(gate.caps, [params.ticket, params.parent, ...items.map((item) => item.id)]);
	const ticket = await ticketOf(ttt, gate.caps, params.ticket ?? "");
	switch (params.action) {
		case "create": {
			const parent = params.parent === undefined ? {} : { parent: await ticketOf(ttt, gate.caps, params.parent) };
			return create(ttt, { ...params, ...parent, title: params.title! }, gate);
		}
		case "comment":
			return comment(ttt, ticket, params.body!, gate);
		case "edit":
			return edit(ttt, { ...params, ticket }, gate);
		case "show":
			return show(ttt, ticket, gate.caps.features.includes("comment-read"));
		case "list":
			return list(ttt, params);
		default: {
			// A ticket that cannot be read is left out, so its failure does not stop the others.
			const readable: CloseItem[] = [];
			const outside: (string | undefined)[] = [];
			const unread: Record<string, unknown>[] = [];
			for (const item of items) {
				try {
					const id = await ticketOf(ttt, gate.caps, item.id);
					outside.push(await whyOutside(ttt, gate.caps, id));
					readable.push({ ...item, id });
				} catch (error) {
					if (!(error instanceof TeamWorkRefusal)) throw error;
					unread.push({ id: item.id, outcome: "failed", reason: error.message });
				}
			}
			const stop = await askUnlessOwn(gate, "close", readable.map((item) => item.id), outside, readable.map((item) => `${item.id}: ${item.message}`).join("\n\n"));
			return stop ?? closeList(ttt, readable, unread);
		}
	}
}
