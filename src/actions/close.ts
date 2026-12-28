/**
 * close: who closes depends on where the ticket rides. A ticket a local work
 * order holds is the order's: only the copy that writes the order closes it,
 * with `ttt order close --merged`, after the train merged; a copy that
 * handed the order off refuses and says who writes it. A standalone ticket
 * is closed by the main agent with `ttt done`. Several standalone tickets
 * close in one `ttt done --list`, each with its own commit and message; ttt
 * refuses the ones an order holds. A ttt that has the list closes a single
 * ticket through it too, because its result says what was posted.
 */

import { decode } from "@toon-format/toon";
import { oneLine, record } from "../around.ts";
import { askUnlessOwn, type Gate, whyOutside } from "../own-project.ts";
import { withFile } from "../posting.ts";
import { named, readTicket } from "../ticket.ts";
import { isRecord, type RunResult, requireAbilities, resultData, TeamWorkRefusal, type Ttt, writing } from "../ttt.ts";
import { type ActionResult, tail } from "./types.ts";

const UNKNOWN = "Some may be closed. ttt skips a ticket that is already done, so it is safe to repeat the same call.";

export interface CloseParams {
	ticket: string;
	message?: string;
	mergedSha?: string;
}

export interface OrderTicket {
	id: string;
	state: string;
}

export interface LocalOrder {
	id: string;
	owner: string;
	stage: string;
	handedOff?: { by: string; at: string };
	tickets: OrderTicket[];
}

const LISTED = /^(\S+\/\S+)\s+(open|sealed|merged)\b/;
/** Ticket states that no longer hold a ticket in the order. */
const LEFT = new Set(["dropped", "returned"]);

/** The ids `ttt order list` prints; it lists orders that are not closed. */
export function listedOrders(output: string): string[] {
	return output
		.split("\n")
		.map((line) => LISTED.exec(line.trim())?.[1])
		.filter((id): id is string => id !== undefined);
}

export function parseOrder(raw: string): LocalOrder | undefined {
	let doc: unknown;
	try {
		doc = decode(raw);
	} catch {
		return undefined;
	}
	if (typeof doc !== "object" || doc === null) return undefined;
	const o = doc as Record<string, unknown>;
	if (typeof o.id !== "string" || typeof o.stage !== "string") return undefined;
	const handed = o.handed_off as Record<string, unknown> | undefined;
	const tickets = Array.isArray(o.tickets)
		? o.tickets
				.filter((t): t is Record<string, unknown> => typeof t === "object" && t !== null)
				.map((t) => ({ id: String(t.id ?? ""), state: String(t.state ?? "") }))
		: [];
	return {
		id: o.id,
		owner: typeof o.owner === "string" ? o.owner : "",
		stage: o.stage,
		...(handed && typeof handed === "object" ? { handedOff: { by: String(handed.by ?? "?"), at: String(handed.at ?? "?") } } : {}),
		tickets,
	};
}

/** The local order that holds the ticket: not closed, and the ticket neither dropped nor returned. */
export async function holdingOrder(ttt: Ttt, ticket: string): Promise<LocalOrder | undefined> {
	const listed = await ttt.ok(["order", "list"], "ttt order list");
	for (const id of listedOrders(listed.stdout)) {
		const shown = await ttt.ok(["order", "show", id, "--toon"], `ttt order show ${id}`);
		const order = parseOrder(shown.stdout);
		if (!order) throw new TeamWorkRefusal(`ttt order show ${id} --toon printed no order this package can read.`);
		if (order.stage === "closed") continue;
		if (order.tickets.some((t) => t.id === ticket && !LEFT.has(t.state))) return order;
	}
	return undefined;
}

export async function close(ttt: Ttt, params: CloseParams, gate: Gate): Promise<ActionResult> {
	const doc = await readTicket(ttt, params.ticket);
	const id = doc.ticket.id;
	const order = await holdingOrder(ttt, id);

	if (order) {
		if (order.handedOff) {
			throw new TeamWorkRefusal(
				`Work order ${order.id} holds ${id}, and this copy of it is read-only: ${order.handedOff.by} handed it off at ${order.handedOff.at}. The order's writer is the copy that imported that handoff; close ${id} from that copy with \`ttt order close ${order.id} --merged <sha>\`.`,
			);
		}
		if (!params.mergedSha) {
			throw new TeamWorkRefusal(`Work order ${order.id} holds ${id}: it closes with the train's merge commit. Pass mergedSha once the train merged.`);
		}
		const run = await writing(ttt.run(["order", "close", order.id, "--merged", params.mergedSha]), "Some tickets may be closed: `ttt order show` tells, and the same call closes the rest.");
		const said = [run.stdout, run.stderr].filter((s) => s.trim()).join("\n");
		if (run.code !== 0) throw new TeamWorkRefusal(`ttt order close ${order.id} refused (exit ${run.code}):\n${tail(said, 25)}`);
		const note = params.message ? "\nThe order's close writes its own comment (MR, merge commit, version, order id); the message was not posted." : "";
		return {
			text: `Closed through work order ${order.id} (this copy writes it).\n${tail(said, 25)}${note}`,
			details: { action: "close", ticket: id, via: "order", order: order.id, mergedSha: params.mergedSha },
		};
	}

	// ttt done completes from local data only a ticket this workspace claimed; any other comes from the source
	if (!params.message?.trim()) throw new TeamWorkRefusal(`${id} is standalone: closing it needs a message, the completion comment ttt done posts.`);
	// As for a comment: only that ttt refuses a line GitLab would run, such as /reopen.
	if (gate.caps.workspace?.source === "gitlab") requireAbilities(gate.caps, "close", ["quick-action-guard"], "Nothing changed.");
	const stop = await askUnlessOwn(gate, "close", [id], [await whyOutside(ttt, gate.caps, id)], params.message);
	if (stop) return stop;
	if (gate.caps.features.includes("done-list")) return closeList(ttt, [{ id, message: params.message, ...(params.mergedSha ? { commit: params.mergedSha } : {}) }]);
	const args = ["done", id, "-m", params.message, ...(params.mergedSha ? ["--commit", params.mergedSha] : []), ...(doc.ticket.localStatus === "in-progress" ? [] : ["--from-remote"])];
	const run = await writing(ttt.run(args), UNKNOWN);
	const said = [run.stdout, run.stderr].filter((s) => s.trim()).join("\n");
	if (run.code !== 0) throw new TeamWorkRefusal(`ttt done ${id} refused (exit ${run.code}):\n${tail(said, 25)}`);
	const ticket = named(id, doc.ticket.title);
	if (/\balready Done \(skipped\)/i.test(said)) return {
		text: `${ticket} was already done; ${/已新增完成留言/.test(said) ? "ttt posted the message to it" : "ttt reported no new comment"}.`,
		details: { action: "close", ticket: id, via: "done", skipped: true },
	};
	return {
		text: `Closed ${ticket} (standalone, ttt done).\n${tail(said)}`,
		details: { action: "close", ticket: id, via: "done", ...(params.mergedSha ? { mergedSha: params.mergedSha } : {}) },
	};
}

/** One ticket of a list close, its file already read and its path absolute. */
export interface CloseItem {
	id: string;
	commit?: string;
	repo?: string;
	message: string;
}


/** ttt's result per ticket, from a run where all closed or one where some failed. */
function outcomes(run: RunResult): Record<string, unknown>[] {
	let data: unknown;
	try {
		const doc = record(JSON.parse(run.stdout));
		data = doc.ok === true ? doc.data : record(record(doc.error).details).result;
	} catch { /* No envelope. */ }
	const tickets = record(data).tickets;
	if (Array.isArray(tickets) && tickets.length) return tickets.filter(isRecord);
	// A refusal of the whole list: nothing closed, and ttt says why.
	if (/^\s*\{/.test(run.stdout)) resultData(run, "done");
	throw new TeamWorkRefusal(`ttt done --list ended without a result (exit ${run.code}). ${UNKNOWN}`);
}

/** Refused, or closed on this machine only (`status_source: local`): the tracker still has it open. */
const isOpen = (t: Record<string, unknown>) => t.localOnly === true || isFailed(t);
const isFailed = (t: Record<string, unknown>) => t.outcome !== "done" && t.outcome !== "already-done";

function describeOutcome(t: Record<string, unknown>): string {
	const id = named(String(t.id), t.title);
	const parent = record(t.parent);
	const moved = parent.id ? `; its parent ${parent.id} moved to ${parent.status}` : "";
	if (t.localOnly && !isFailed(t)) return `${id}: recorded on this machine only; the tracker did not change and the message was not posted. ttt sync --update pushes the status`;
	if (t.outcome === "done") return `${id}: closed (${t.status})${moved}`;
	if (t.outcome === "already-done") return `${id}: already ${t.status}; ${t.commented ? "the message was posted to it" : "no new comment"}${moved}`;
	const reason = oneLine(t.reason, 500) || String(t.code ?? "failed");
	return `${id}: ${moved ? reason.replace(/\.$/, "") : reason}${moved}`;
}

/** Closes `items`; `unread` are the ones left out, as failed results. */
export async function closeList(ttt: Ttt, items: CloseItem[], unread: Record<string, unknown>[] = []): Promise<ActionResult> {
	const run = items.length ? await withFile(JSON.stringify(items), (path) =>
		writing(ttt.run(["done", "--list", path, "--json"], { timeout: Math.max(180_000, items.length * 60_000) }), UNKNOWN)) : undefined;
	const tickets = [...unread, ...(run ? outcomes(run) : [])];
	const open = tickets.filter(isOpen);
	const closed = tickets.filter((t) => !isOpen(t));
	return {
		text: [
			open.length ? `${open.length} of ${tickets.length} need attention:` : `${tickets.length} of ${tickets.length} closed:`,
			...open.map(describeOutcome),
			...(open.length && closed.length ? ["The others:"] : []),
			...closed.map(describeOutcome),
		].join("\n"),
		details: { action: "close", via: "done-list", tickets, failed: tickets.filter(isFailed).map((t) => String(t.id)) },
	};
}
