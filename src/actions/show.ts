/** show: one ticket in full, with its latest handoff and comment previews. Read-only. */

import { commentIndex, describeIndex } from "../comments.ts";
import { describeHandoff, describeTicket, readTicket } from "../ticket.ts";
import type { Ttt } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

export async function show(ttt: Ttt, ticket: string, nativeIndex: boolean): Promise<ActionResult> {
	const doc = await readTicket(ttt, ticket);
	const { description, ...fields } = doc.ticket;
	const index = await commentIndex(ttt, doc, nativeIndex);
	const latest = doc.handoffs[0];
	return {
		text: [
			describeTicket(doc.ticket),
			"",
			description.trim() ? description : "(the ticket has no description)",
			"",
			...(doc.risk ? [`risk: ${doc.risk}`] : []),
			...(latest ? [`Latest handoff (${doc.handoffs.length} on the ticket):`, describeHandoff(latest), ""] : []),
			describeIndex(fields.id, index),
		].join("\n"),
		details: { action: "show", ticket: fields.id, title: fields.title, status: fields.status, commentIndex: index, handoff: latest ?? null },
	};
}
