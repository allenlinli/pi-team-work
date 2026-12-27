/**
 * Which writes need no confirmation: those to the project the workspace is
 * configured for, by a user who set that workspace up. A forge workspace
 * reaches one repository only, so a ticket of another is refused. A Trello key
 * reaches every board of its user: a card this workspace never synced is
 * asked about, and so is any write in shared settings the user never confirmed
 * as their own.
 */

import type { Confirmer } from "./actions/handoff.ts";
import type { ActionResult } from "./actions/types.ts";
import { type Capabilities, TeamWorkRefusal, type Ttt } from "./ttt.ts";
import { readTicket } from "./ticket.ts";

export interface Gate {
	caps: Capabilities;
	ui: Confirmer;
	signal?: AbortSignal;
	/** The workspace has a shared project.toon and no personal config. */
	personalMissing(): Promise<boolean>;
}

/** The repository an issue URL or `owner/repo#42` names. */
function repoOf(ticket: string): string | undefined {
	const text = ticket.trim();
	return /^https?:\/\/[^/]+\/(.+?)(?:\/-)?\/issues\//i.exec(text)?.[1] ?? /^([\w.-]+(?:\/[\w.-]+)+)#\d+$/.exec(text)?.[1];
}

/** Refuses a ticket of a repository this workspace is not for. */
export function refuseElsewhere(caps: Capabilities, tickets: readonly (string | undefined)[]): void {
	const project = caps.workspace?.project;
	if (!project) return;
	for (const ticket of tickets) {
		const repo = ticket === undefined ? undefined : repoOf(ticket);
		if (repo && repo.toLowerCase() !== project.toLowerCase()) {
			throw new TeamWorkRefusal(`${ticket} is in ${repo}, and this workspace is for ${project}. Nothing posted. Work on it from a checkout of ${repo}, or use gh/glab.`);
		}
	}
}

/**
 * undefined when the write may go ahead: it stays in the user's own project,
 * or the user said yes. Otherwise the reply that says nothing was posted.
 */
export async function askUnlessOwn(ttt: Ttt, gate: Gate, action: string, tickets: readonly string[], preview: string): Promise<ActionResult | undefined> {
	const why: string[] = [];
	if (await gate.personalMissing()) why.push("This project's settings come from the shared .ttt/project.toon, and you have not set up your own account here.");
	if (gate.caps.workspace?.source === "trello") {
		for (const ticket of tickets) {
			const { ticket: card } = await readTicket(ttt, ticket);
			if (!card.localStatus) why.push(`${card.id} (${card.title}) is not in this workspace's synced cards, so it may be on another board: ${card.url}`);
		}
	}
	if (!why.length) return undefined;
	const details = { action, posted: false, ...(tickets.length ? { tickets } : {}) };
	if (!gate.ui.hasUI) {
		return { text: `This needs the user's confirmation and there is no UI, so nothing was posted.\n${why.join("\n")}`, details: { ...details, reason: "no-ui" } };
	}
	const yes = await gate.ui.confirm(`${action} outside your configured project?`, `${why.join("\n")}\n\n${preview}`, { signal: gate.signal });
	return yes ? undefined : { text: "The user declined: nothing was posted.", details: { ...details, reason: "declined" } };
}
