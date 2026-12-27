/** How a caller may name a ticket, checked before it reaches ttt as an argument. */

import { readTicket } from "./ticket.ts";
import { type Capabilities, TeamWorkRefusal, type Ttt } from "./ttt.ts";

/** ttt would read `--related=1` as an option, and then pick a ticket of its own. */
export function refuseFlags(tickets: readonly (string | undefined)[]): void {
	const flag = tickets.find((ticket) => ticket?.trim().startsWith("-"));
	if (flag !== undefined) throw new TeamWorkRefusal(`A ticket must not start with "-" (${JSON.stringify(flag)}). Nothing ran.`);
}

const LINEAR_URL = /^https?:\/\/linear\.app\/([^/]+)\/issue\/([a-z]\w*-\d+)(?=[/?#]|$)/i;

/**
 * The id ttt takes. ttt reads the other trackers' URLs itself, but not
 * Linear's. Two Linear workspaces may use the same id, so the ticket is read
 * and must be in the one the URL names.
 */
export async function ticketOf(ttt: Ttt, caps: Capabilities, given: string): Promise<string> {
	const ticket = given.trim();
	const [, org, id] = (caps.workspace?.source === "linear" && LINEAR_URL.exec(ticket)) || [];
	if (!org || !id) return ticket;
	const key = id.toUpperCase();
	const here = LINEAR_URL.exec((await readTicket(ttt, key)).ticket.url)?.[1];
	if (here && here.toLowerCase() !== org.toLowerCase()) {
		throw new TeamWorkRefusal(`${ticket} is in the Linear workspace ${org}, and ${key} here is another ticket, in ${here}. Nothing ran.`);
	}
	return key;
}
