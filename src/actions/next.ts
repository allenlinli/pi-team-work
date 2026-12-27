/** A live shortlist, not a claim. ttt owns pagination; a cut tier cannot establish the order. */
import { basename } from "node:path";
import { branchNames, each, fold, isAbort, oneLine, record, text } from "../around.ts";
import { remoteBranches } from "../branches.ts";
import { describeRow, holds, type Sb } from "../sb.ts";
import { isPriority } from "../ticket.ts";
import { dataOf, TeamWorkRefusal, type Ttt } from "../ttt.ts";
import { statusNames } from "./claims.ts";
import type { ActionResult } from "./types.ts";

const PRIORITIES = ["none", "urgent", "high", "medium", "low"];
const TIERS = ["urgent,high", "medium", "low,none"];

export interface NextWorkspace {
	ttt: Ttt;
	top: string;
	sb?: Sb;
	names: string[];
}
interface Board extends NextWorkspace {
	todo: string;
	branches?: string[];
	failed?: boolean;
}
interface Candidate {
	board: Board;
	id: string;
	title: string;
	priority: number;
	due?: string;
	created: number;
	other?: string;
	reason?: string;
	unknown?: string;
}

/** The same rule as the pool: unassigned or one of the current user's identities. */
function assignedElsewhere(t: Record<string, unknown>, names: string[]): string | undefined {
	const { assignees: all = [] } = t;
	if (!Array.isArray(all) || all.some(a => !text(a)) || (t.assignee !== undefined && !text(t.assignee))) throw new Error("invalid assignee");
	const assigned: string[] = t.assignee ? [String(t.assignee), ...all] : all;
	return assigned.some(a => names.includes(fold(a))) ? undefined : assigned[0];
}

async function tier(board: Board, priorities: string): Promise<Candidate[]> {
	const data = await dataOf(board.ttt, ["show", "--remote", "--any-cycle", "--user", "any", "--status", board.todo, "--priority", priorities], "show");
	if (data.truncated === true) throw new Error(`truncated ${priorities} list; order or dependencies incomplete`);
	if (data.truncated !== false || !Array.isArray(data.tickets) || data.count !== data.tickets.length || data.remote === false) throw new Error("incomplete list");
	const found: Candidate[] = [], wanted = priorities.split(",");
	for (const value of data.tickets) {
		const t = record(value), id = text(t.id), priority = t.priority;
		if (!id || /^-|[\s\p{Cc}\p{Cf}]/u.test(id) || !text(t.status) || !isPriority(priority)) throw new Error("invalid ticket");
		// ttt's --status can match a substring. Do not pick up another workflow state.
		if (t.status !== board.todo || !wanted.includes(PRIORITIES[priority]!)) continue;
		const { children = [], blockers = [] } = t;
		if (!Array.isArray(children) || !Array.isArray(blockers)) throw new Error(`invalid dependencies for ${id}`);
		const parent = children.some(c => !["completed", "canceled"].includes(String(record(c).statusType)));
		const created = Date.parse(String(t.createdAt)), due = text(t.dueDate);
		if (due && (!/^\d{4}-\d{2}-\d{2}(?:T\S+)?$/.test(due) || !Number.isFinite(Date.parse(due)))) throw new Error(`invalid due date for ${id}`);
		found.push({
			board, id, priority, title: oneLine(t.title, 44), due, created: Number.isFinite(created) ? created : Infinity,
			other: assignedElsewhere(t, board.names),
			reason: parent ? "has open sub-tickets" : blockers.length ? `blocked by ${oneLine(blockers.join(", "), 80)}` : undefined,
		});
	}
	return found;
}

function compare(a: Candidate, b: Candidate): number {
	const due = (t: Candidate) => t.due ? Date.parse(t.due) : Infinity;
	return (a.priority || 5) - (b.priority || 5) || due(a) - due(b) || a.created - b.created || a.id.localeCompare(b.id);
}

async function checkHolders(candidates: Candidate[], now: () => number): Promise<void> {
	await each(candidates, 6, async t => {
		if (!t.board.sb) return;
		const owners = await t.board.sb.here(t.id);
		if (!owners) t.unknown = "sb owner failed";
		else if (owners.gaps.length) t.unknown = `sb could not read ${owners.gaps.join(", ")}`;
		else {
			const holder = owners.rows.find(row => holds(row, now()));
			if (holder) t.reason = describeRow(holder);
		}
	});
}

export async function next(workspaces: NextWorkspace[], limit: number, now: () => number): Promise<ActionResult> {
	const problems: string[] = [], boards: Board[] = [], free: Candidate[] = [], left: string[] = [], searched: string[] = [];
	const urgent = new Map<string, number>(), others = new Map<string, number>(), unknown: string[] = [];
	const repo = (b: NextWorkspace) => oneLine(basename(b.ttt.cwd), 64);
	const label = (t: Candidate) => workspaces.length > 1 ? ` (${repo(t.board)})` : "";
	function failed(b: NextWorkspace, source: string, error: unknown) {
		if (isAbort(error)) throw error;
		problems.push(`${repo(b)}: ${source}: ${oneLine(error instanceof Error ? error.message : "failed", 160)}`);
	}
	for (const workspace of workspaces) {
		try {
			const config = await dataOf(workspace.ttt, ["config", "show"], "config show");
			const { todo } = statusNames(config);
			if (!todo) throw new TeamWorkRefusal("no Todo status configured");
			boards.push({ ...workspace, todo });
		} catch (error) { failed(workspace, "ttt config show", error); }
	}
	let count = 0;
	for (const priorities of TIERS) {
		const active = boards.filter(b => !b.failed);
		if (!active.length || free.length >= limit) break;
		searched.push(...priorities.split(","));
		const pages = await each(active, 4, async b => {
			try { return await tier(b, priorities); }
			catch (error) { b.failed = true; failed(b, "ttt show", error); return []; }
		});
		const rows = pages.flat().sort(compare);
		count += rows.length;
		const eligible = rows.filter(t => !t.other);
		for (const t of rows) {
			if (!t.other) continue;
			// Keep the urgent breakdown; the other priorities can have hundreds of assignees.
			const counts = t.priority === 1 ? urgent : others;
			const key = t.priority === 1 ? t.other : PRIORITIES[t.priority]!;
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
		const candidates = eligible.filter(t => !t.reason);
		const needed = [...new Set(candidates.map(t => t.board))].filter(b => !b.branches);
		await Promise.all([
			checkHolders(candidates, now),
			each(needed, 4, async b => {
				try { b.branches = await remoteBranches(b.ttt, b.top); }
				catch (error) { b.failed = true; failed(b, "git", error); }
			}),
		]);
		// If sb gave no usable answer at all, do not fan out another tier of requests.
		if (candidates.length && candidates.every(t => t.unknown === "sb owner failed")) {
			problems.push(`sb owner failed for all ${candidates.length} candidates in ${priorities}.`);
			break;
		}
		for (const t of eligible) {
			if (t.unknown) {
				unknown.push(`${t.id}${label(t)} ${t.unknown}`);
				continue;
			}
			if (t.board.failed || free.length >= limit) continue;
			const branch = t.board.branches?.find(name => branchNames(name, t.id));
			const reason = t.reason ?? (branch ? `branch ${oneLine(branch, 100)}` : undefined);
			if (reason) left.push(`${t.id}${label(t)} ${reason}`);
			else free.push(t);
		}
	}
	if (unknown.length) problems.push(...unknown.slice(0, 3), ...(unknown.length > 3 ? [`sb: ${unknown.length - 3} more unknown`] : []));
	const assigned = [
		...[...urgent].map(([person, n]) => `${oneLine(person.split("@")[0], 40)} ${n} urgent`),
		...[...others].map(([priority, n]) => `${n} ${priority}`),
	];
	const total = problems.length ? "(incomplete)" : `of ${count}`;
	const lines = [
		`${free.length} free ${total} Todo${searched.length ? `, ${searched.join(", ")}` : ""}, any cycle (${workspaces.map(repo).join(", ")})`,
		...problems,
		...(workspaces.some(w => !w.sb) ? ["Holders not known: no sb here"] : []),
		...free.map(t => `${t.id} ${PRIORITIES[t.priority]} ${t.due ? `due ${t.due.slice(5, 10)}` : "-"} ${t.title}${label(t)}`),
		...(assigned.length || left.length ? ["Left out:"] : []),
		...(assigned.length ? [`assigned to others: ${assigned.join(", ")}`] : []),
		...left.slice(0, limit),
		...(left.length > limit ? [`${left.length - limit} more left out.`] : []),
		"Boxes: not asked; a give asks them.",
	];
	return { text: lines.join("\n"), details: { action: "next", tickets: free.map(t => ({ id: t.id, repo: t.board.ttt.cwd, priority: t.priority, dueDate: t.due, title: t.title })), left, assigned, problems } };
}
