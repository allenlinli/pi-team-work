/**
 * handoff: ttt builds and verifies the comment (`--dry-run --toon`), the
 * user reads it in a confirm dialog, and only a yes posts it, with the
 * preview's digest and time so ttt posts exactly what was shown. Without a
 * UI the preview comes back and nothing posts. This is the only action that
 * path shared by both comment actions.
 */

import { decode } from "@toon-format/toon";
import { TeamWorkRefusal, type Ttt } from "../ttt.ts";
import { type ActionResult, tail } from "./types.ts";

export interface HandoffTestRun {
	command: string;
	sha: string;
	result: "pass" | "fail";
}

export interface HandoffParams {
	ticket: string;
	branch: string;
	head: string;
	next: string;
	reviewedHead?: string;
	review?: string;
	risk?: string;
	tests?: HandoffTestRun[];
	blockers?: string[];
	pr?: number;
	order?: string;
	release?: boolean;
}

export interface Confirmer {
	hasUI: boolean;
	confirm(title: string, message: string, options?: { signal?: AbortSignal }): Promise<boolean>;
}

export interface Preview {
	digest: string;
	at: string;
	body: string;
}

export function handoffArgs(p: HandoffParams): string[] {
	return [
		"handoff",
		p.ticket,
		"--branch",
		p.branch,
		"--head",
		p.head,
		"--next",
		p.next,
		...(p.reviewedHead !== undefined ? ["--reviewed-head", p.reviewedHead] : []),
		...(p.review !== undefined ? ["--review", p.review] : []),
		...(p.risk !== undefined ? ["--risk", p.risk] : []),
		...(p.tests ?? []).flatMap((t) => ["--tests", `${t.command} @ ${t.sha} = ${t.result}`]),
		...(p.blockers ?? []).flatMap((b) => ["--blocker", b]),
		...(p.pr !== undefined ? ["--pr", String(p.pr)] : []),
		...(p.order !== undefined ? ["--order", p.order] : []),
		...(p.release ? ["--release"] : []),
	];
}

export function parsePreview(raw: string): Preview | undefined {
	let doc: unknown;
	try {
		doc = decode(raw);
	} catch {
		return undefined;
	}
	if (typeof doc !== "object" || doc === null) return undefined;
	const { digest, at, comment } = doc as Record<string, unknown>;
	const body = Array.isArray(comment) ? (comment[0] as Record<string, unknown> | undefined)?.body : undefined;
	if (typeof digest !== "string" || typeof at !== "string" || typeof body !== "string" || !digest || !at) return undefined;
	return { digest, at, body };
}

export async function handoff(ttt: Ttt, params: HandoffParams, ui: Confirmer, signal?: AbortSignal): Promise<ActionResult> {
	return confirmPost(ttt, "handoff", params.ticket, handoffArgs(params), ui, params.release, signal);
}

export function declare(ttt: Ttt, ticket: string, risk: string, ui: Confirmer, signal?: AbortSignal): Promise<ActionResult> {
	return confirmPost(ttt, "declare", ticket, ["declare", ticket, "--risk", risk], ui, false, signal);
}

async function confirmPost(ttt: Ttt, action: "handoff" | "declare", ticket: string, args: string[], ui: Confirmer, release?: boolean, signal?: AbortSignal): Promise<ActionResult> {
	const what = `ttt ${action} ${ticket}`;
	const noun = action === "handoff" ? "handoff" : "risk declaration";
	const dry = await ttt.ok([...args, "--dry-run", "--toon"], what);
	const preview = parsePreview(dry.stdout);
	if (!preview) throw new TeamWorkRefusal(`ttt ${action} --dry-run --toon printed no preview this package can read; nothing posted.`);
	const base = { action, ticket, digest: preview.digest, at: preview.at, body: preview.body };

	if (!ui.hasUI) {
		return {
			text: `No UI to confirm in, so nothing was posted. Show this preview to the user; it posts only from a session where they can confirm it.\n\n${preview.body}`,
			details: { ...base, posted: false, reason: "no-ui" },
		};
	}
	const releaseNote = release ? "\n\nPosting first releases your claim on the ticket (your assignment, and its label when nobody else is assigned)." : "";
	const yes = await ui.confirm(`Post this ${noun} to ${ticket}?`, `${preview.body}${releaseNote}`, { signal });
	if (!yes) {
		return { text: `The user declined the ${noun}: nothing was posted.`, details: { ...base, posted: false, reason: "declined" } };
	}
	const post = await ttt.ok([...args, "--digest", preview.digest, "--at", preview.at], what);
	const said = [post.stderr, post.stdout].filter((s) => s.trim()).join("\n");
	const already = /posted already/i.test(said);
	return {
		text: already ? `The same ${noun} is on ${ticket} already; nothing new was posted.\n${tail(said)}` : `${action === "handoff" ? "Handoff" : "Risk declaration"} posted to ${ticket}.\n${tail(said)}`,
		details: { ...base, posted: !already, ...(already ? { reason: "already-posted" } : {}) },
	};
}
