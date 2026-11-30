/**
 * pickup: read-only. The ticket's latest trusted handoff, and where its head
 * and reviewed head stand against origin/<branch> after a fetch. It claims
 * nothing and writes nothing to the tracker.
 */

import { type BranchState, type CommitStanding, describeStanding, fetchBranch, standing } from "../git.ts";
import { describeHandoff, describeTicket, readTicket } from "../ticket.ts";
import type { Ttt } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

export interface PickupParams {
	ticket: string;
}

export async function pickup(ttt: Ttt, params: PickupParams): Promise<ActionResult> {
	const doc = await readTicket(ttt, params.ticket);
	const id = doc.ticket.id;
	const latest = doc.handoffs[0];
	if (!latest) {
		return {
			text: `${describeTicket(doc.ticket)}\n\n${id} has no handoff to pick up: start from the ticket itself.`,
			details: { action: "pickup", ticket: id, handoff: null },
		};
	}
	const branch: BranchState = await fetchBranch(ttt, latest.branch);
	let head: CommitStanding | undefined;
	let reviewed: CommitStanding | undefined;
	const lines = [describeTicket(doc.ticket), "", `Latest handoff (${doc.handoffs.length} on the ticket):`, describeHandoff(latest), ""];
	if (branch.kind === "gone") {
		lines.push(`origin has no branch ${latest.branch} any more (merged and deleted, or renamed): check the PR or the ticket before going on.`);
	} else {
		head = await standing(ttt, latest.head, branch.tip);
		lines.push(describeStanding("The handoff's head", head, latest.branch));
		if (latest.reviewed_head) {
			reviewed = await standing(ttt, latest.reviewed_head, branch.tip);
			lines.push(describeStanding("The reviewed head", reviewed, latest.branch));
		}
		lines.push(`origin/${latest.branch} is ${branch.tip.slice(0, 12)}.`);
	}
	lines.push("", `Next step: ${latest.next}`, "Pickup claimed nothing: run team_work start to claim the ticket before working on it.");
	return {
		text: lines.join("\n"),
		details: {
			action: "pickup",
			ticket: id,
			handoff: latest,
			branch: branch.kind === "gone" ? { name: latest.branch, gone: true } : { name: latest.branch, tip: branch.tip },
			...(head ? { head } : {}),
			...(reviewed ? { reviewedHead: reviewed } : {}),
		},
	};
}
