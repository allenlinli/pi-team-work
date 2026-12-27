/** comment: posts one comment. Reading them is `comments`. */

import { askUnlessOwn, type Gate } from "../own-project.ts";
import { withFile } from "../posting.ts";
import { dataOf, type Ttt } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

export async function comment(ttt: Ttt, ticket: string, body: string, gate: Gate): Promise<ActionResult> {
	const stop = await askUnlessOwn(ttt, gate, "comment", [ticket], body);
	if (stop) return stop;
	const data = await withFile(body, (path) => dataOf(ttt, ["comment", ticket, "--file", path], "comment"));
	const id = typeof data.id === "string" ? data.id : ticket;
	return { text: `Comment posted to ${id}.`, details: { action: "comment", ticket: id, posted: true } };
}
