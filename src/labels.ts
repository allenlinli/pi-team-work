/**
 * Labels for setup: read a forge repo's existing labels before a ttt
 * workspace exists (read-only `gh label list` / `glab label list`, the only
 * way before `ttt label` has a workspace to read from), and propose In
 * Progress / In Review / Canceled names in the style the repo already uses.
 * Nothing here creates or edits a label: writes go through ttt.
 */

import { outputOf, TeamWorkRefusal, type Ttt } from "./ttt.ts";

export interface ExistingLabel {
	name: string;
	color?: string;
	description?: string;
}

export type LabelRole = "inProgress" | "inReview" | "canceled";

export const ROLE_TITLES: Record<LabelRole, string> = { inProgress: "In Progress", inReview: "In Review", canceled: "Canceled" };
/** How `ttt label bind` and the status line name each role. */
export const ROLE_IDS: Record<LabelRole, string> = { inProgress: "in-progress", inReview: "in-review", canceled: "canceled" };

export function parseLabelList(text: string): ExistingLabel[] | undefined {
	let doc: unknown;
	try {
		doc = JSON.parse(text);
	} catch {
		return undefined;
	}
	if (!Array.isArray(doc)) return undefined;
	return doc
		.filter((l): l is Record<string, unknown> => typeof l === "object" && l !== null && typeof (l as { name?: unknown }).name === "string")
		.map((l) => ({
			name: String(l.name),
			...(typeof l.color === "string" && l.color ? { color: l.color.replace(/^#/, "").toLowerCase() } : {}),
			...(typeof l.description === "string" && l.description ? { description: l.description } : {}),
		}));
}

/** The repo's labels, or the reason they could not be read; reading never refuses setup. */
export async function readForgeLabels(ttt: Ttt, source: "github" | "gitlab", host: string | undefined, target: string): Promise<{ labels: ExistingLabel[] } | { error: string }> {
	const defaultHost = source === "github" ? "github.com" : "gitlab.com";
	const repo = host && host !== defaultHost ? `${host}/${target}` : target;
	const [bin, args] =
		source === "github"
			? ["gh", ["label", "list", `--repo=${repo}`, "--json", "name,color,description", "--limit", "500"]]
			: ["glab", ["label", "list", `--repo=${repo}`, "--output", "json", "--per-page", "100"]];
	let result: Awaited<ReturnType<Ttt["exec"]>>;
	try {
		result = await ttt.exec(bin, args);
	} catch (error) {
		return { error: error instanceof TeamWorkRefusal ? error.message : String(error) };
	}
	if (result.code !== 0) return { error: `${bin} label list failed: ${outputOf(result)}` };
	const labels = parseLabelList(result.stdout);
	return labels ? { labels } : { error: `${bin} label list printed no JSON list.` };
}

/** Normalizes a color to six lowercase hex digits without `#`; refuses anything else. */
export function normalizeColor(color: string): string {
	const hex = color.trim().replace(/^#/, "");
	if (!/^[0-9a-fA-F]{6}$/.test(hex)) throw new TeamWorkRefusal(`color must be six hex digits, like fbca04 or #fbca04; got ${JSON.stringify(color)}.`);
	return hex.toLowerCase();
}

export function sameLabel(a: string, b: string): boolean {
	return a.trim().toLowerCase() === b.trim().toLowerCase();
}

const PATTERNS: Record<LabelRole, RegExp> = {
	inProgress: /progress|doing|wip|working|started|進行|開發中/i,
	inReview: /review|qa|審|驗收/i,
	canceled: /cancel|won'?t|not planned|invalid|duplicate|取消/i,
};

/** Existing labels whose names suggest each role, for the user to bind. */
export function candidates(existing: ExistingLabel[]): Record<LabelRole, string[]> {
	const pick = (role: LabelRole) => existing.filter((l) => PATTERNS[role].test(l.name)).map((l) => l.name);
	return { inProgress: pick("inProgress"), inReview: pick("inReview"), canceled: pick("canceled") };
}

export interface Proposal {
	name: string;
	color: string;
	description: string;
}

/**
 * New names in the repo's style: a `status` prefix when the repo has one,
 * a `prefix: name` scheme when most labels use one, and lower case when
 * every label is lower case. The agent may adjust them; the user decides.
 */
export function propose(existing: ExistingLabel[]): Record<LabelRole, Proposal> {
	const names = existing.map((l) => l.name);
	const statusPrefix = names.map((n) => n.match(/^(status\s*[:/]\s*)/i)?.[1]).find(Boolean);
	const prefixed = names.filter((n) => /^[^:\s][^:]*:\s/.test(n)).length;
	const prefix = statusPrefix ?? (names.length > 0 && prefixed * 2 >= names.length ? "status: " : "");
	const lower = names.length > 0 && names.every((n) => n === n.toLowerCase());
	const word = (title: string) => (lower || prefix ? title.toLowerCase() : title);
	return {
		inProgress: { name: `${prefix}${word("In Progress")}`, color: "fbca04", description: "Someone is working on it (ttt claim)" },
		inReview: { name: `${prefix}${word("In Review")}`, color: "1d76db", description: "Waiting for review (ttt review)" },
		canceled: { name: `${prefix}${word("Canceled")}`, color: "cfd3d7", description: "Closed without doing it (ttt cancel)" },
	};
}
