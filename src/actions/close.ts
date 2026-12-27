/**
 * close: who closes depends on where the ticket rides. A ticket a local work
 * order holds is the order's: only the copy that writes the order closes it,
 * with `ttt order close --merged`, after the train merged; a copy that
 * handed the order off refuses and says who writes it. A standalone ticket
 * is closed by the main agent with `ttt done -m`. Several standalone tickets
 * close in one `ttt done --list`, each with its own commit and message; ttt
 * refuses the ones an order holds.
 */

import { decode } from "@toon-format/toon";
import { oneLine, record } from "../around.ts";
import { askUnlessOwn, type Gate } from "../own-project.ts";
import { withFile } from "../posting.ts";
import { readTicket } from "../ticket.ts";
import { isRecord, type RunResult, resultData, TeamWorkRefusal, type Ttt } from "../ttt.ts";
import { type ActionResult, tail } from "./types.ts";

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
		const run = await ttt.run(["order", "close", order.id, "--merged", params.mergedSha]);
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
	const stop = await askUnlessOwn(ttt, gate, "close", [id], params.message);
	if (stop) return stop;
	const args = ["done", id, "-m", params.message, ...(params.mergedSha ? ["--commit", params.mergedSha] : []), ...(doc.ticket.localStatus === "in-progress" ? [] : ["--from-remote"])];
	const run = await ttt.run(args);
	const said = [run.stdout, run.stderr].filter((s) => s.trim()).join("\n");
	if (run.code !== 0) throw new TeamWorkRefusal(`ttt done ${id} refused (exit ${run.code}):\n${tail(said, 25)}`);
	if (/\balready Done \(skipped\)/i.test(said)) return {
		text: `${id} is already done; nothing posted.`,
		details: { action: "close", ticket: id, via: "done", skipped: true },
	};
	return {
		text: `Closed ${id} (standalone, ttt done).\n${tail(said)}`,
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

const UNKNOWN = "Some may be closed. ttt skips a ticket that is already done, so it is safe to repeat the same call.";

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

function describeOutcome(t: Record<string, unknown>): string {
	const id = String(t.id);
	const parent = record(t.parent);
	const moved = parent.id ? `; its parent ${parent.id} moved to ${parent.status}` : "";
	if (t.outcome === "done") return `${id}: closed (${t.status})${moved}`;
	if (t.outcome === "already-done") return `${id}: already ${t.status}${moved}`;
	return `${id}: ${oneLine(t.reason, 500) || String(t.code ?? "failed")}`;
}

export async function closeList(ttt: Ttt, items: CloseItem[]): Promise<ActionResult> {
	const run = await withFile(JSON.stringify(items), async (path) => {
		try {
			return await ttt.run(["done", "--list", path, "--json"], { timeout: Math.max(180_000, items.length * 60_000) });
		} catch (error) {
			if (error instanceof TeamWorkRefusal && /did not finish/.test(error.message)) throw new TeamWorkRefusal(`${error.message} ${UNKNOWN}`);
			throw error;
		}
	});
	const tickets = outcomes(run);
	const failed = tickets.filter((t) => t.outcome !== "done" && t.outcome !== "already-done");
	const closed = tickets.filter((t) => !failed.includes(t));
	return {
		text: [
			failed.length ? `${failed.length} of ${tickets.length} NOT closed:` : `${tickets.length} of ${tickets.length} closed:`,
			...failed.map(describeOutcome),
			...(failed.length && closed.length ? ["The others:"] : []),
			...closed.map(describeOutcome),
		].join("\n"),
		details: { action: "close", via: "done-list", tickets, failed: failed.map((t) => String(t.id)) },
	};
}
