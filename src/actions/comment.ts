/** comment: posts one comment. Reading them is `comments`. */

import { askUnlessOwn, type Gate, whyOutside } from "../own-project.ts";
import { withFile } from "../posting.ts";
import { named } from "../ticket.ts";
import { dataOf, type Ttt, writing } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

export async function comment(ttt: Ttt, ticket: string, body: string, gate: Gate): Promise<ActionResult> {
	const stop = await askUnlessOwn(gate, "comment", [ticket], [await whyOutside(ttt, gate.caps, ticket)], body);
	if (stop) return stop;
	const data = await withFile(body, (path) => writing(
		dataOf(ttt, ["comment", ticket, "--file", path], "comment"),
		"It may have been posted: check with action=comments before you post it again.",
	));
	const id = typeof data.id === "string" ? data.id : ticket;
	return { text: `Comment posted to ${named(id, data.title)}.`, details: { action: "comment", ticket: id, posted: true } };
}
