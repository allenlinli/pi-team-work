/**
 * pi-team-work: one tool, `team_work`, that starts, hands off, picks up, and
 * closes tracker tickets through ttt (team-toon-tack). It registers no event
 * handler, so a todo replay, a compaction, or any session event can never
 * post: a comment is written only by the handoff action, after the user
 * confirmed it in the same call. It needs neither sb nor a subagent host.
 */

import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { close } from "./actions/close.ts";
import { handoff } from "./actions/handoff.ts";
import { pickup } from "./actions/pickup.ts";
import { start } from "./actions/start.ts";
import type { ActionResult } from "./actions/types.ts";
import { type Capabilities, checkCapabilities, createTtt, REQUIRED_TTT, type Runner, spawnRunner, TeamWorkRefusal } from "./ttt.ts";

export const TOOL_NAME = "team_work";

export const DESCRIPTION = [
	`Work a tracker ticket (GitHub, GitLab, Linear, Trello, or a local board) through ttt (team-toon-tack >= ${REQUIRED_TTT}), run in the current ttt workspace.`,
	"action=start reads the ticket at its source with its latest handoff, then claims it with `ttt claim` (order and project put the claim in a work order); it returns a todo seed for you to add with your todo tool, passing its metadata unchanged to todo create, and a refused claim is reported, never retried.",
	"action=handoff has ttt build and verify a handoff comment (head = origin/<branch>, reviewed head and test runs on that head or its ancestors, PR, order), shows it to the user, and posts it only when the user confirms; without a UI it returns the preview and posts nothing. Pass only evidence you ran: verified commits, test runs, review verdicts, blockers, and one next step.",
	"action=pickup is read-only: the latest handoff and whether its head and reviewed head are still origin/<branch> after a fetch; it claims nothing.",
	"action=close completes the ticket: one a local work order holds closes only from the copy that writes the order (`ttt order close --merged <mergedSha>`), else it refuses and names who writes it; a standalone ticket closes with `ttt done -m <message>`.",
	"Never close tickets from a todo list or a status board, and never use gh/glab issue commands for these steps.",
].join(" ");

const TestRun = Type.Object({
	command: Type.String({ description: "The command as it ran, with its filter." }),
	sha: Type.String({ description: "The commit it ran on: the head or an ancestor." }),
	result: StringEnum(["pass", "fail"] as const),
});

const Params = Type.Object({
	action: StringEnum(["start", "handoff", "pickup", "close"] as const, { description: "start, handoff, pickup, or close." }),
	ticket: Type.String({ description: "The ticket: KEY-42, 42, owner/repo#42, or its issue URL." }),
	order: Type.Optional(
		Type.String({ description: "start: `auto` or a work order id to claim into. handoff: a local work order that holds the ticket." }),
	),
	project: Type.Optional(Type.String({ description: "start: the project for order `auto`." })),
	branch: Type.Optional(Type.String({ description: "handoff: the work branch, pushed to origin." })),
	head: Type.Optional(Type.String({ description: "handoff: the sha origin/<branch> holds." })),
	next: Type.Optional(Type.String({ description: "handoff: the one next step, on one line." })),
	reviewedHead: Type.Optional(Type.String({ description: "handoff: the head the review saw; goes with review." })),
	review: Type.Optional(Type.String({ description: 'handoff: the review verdict, e.g. "P0/P1=0"; goes with reviewedHead.' })),
	tests: Type.Optional(Type.Array(TestRun, { description: "handoff: test runs you ran on the head or an ancestor." })),
	blockers: Type.Optional(Type.Array(Type.String(), { description: "handoff: one line each." })),
	pr: Type.Optional(Type.Integer({ description: "handoff: an open pull request of the branch in the ticket's repository." })),
	release: Type.Optional(Type.Boolean({ description: "handoff: release your claim (assignment and label) before the post, so another user can claim." })),
	message: Type.Optional(Type.String({ description: "close: the completion comment for a standalone ticket." })),
	mergedSha: Type.Optional(
		Type.String({ description: "close: the merge commit. Required for a ticket in a work order; for a standalone ticket, the commit to record." }),
	),
});

export interface TeamWorkParams {
	action: "start" | "handoff" | "pickup" | "close";
	ticket: string;
	order?: string;
	project?: string;
	branch?: string;
	head?: string;
	next?: string;
	reviewedHead?: string;
	review?: string;
	tests?: { command: string; sha: string; result: "pass" | "fail" }[];
	blockers?: string[];
	pr?: number;
	release?: boolean;
	message?: string;
	mergedSha?: string;
}

function required(params: TeamWorkParams, names: (keyof TeamWorkParams)[]): void {
	const missing = names.filter((name) => {
		const value = params[name];
		return typeof value !== "string" || value.trim() === "";
	});
	if (missing.length > 0) throw new TeamWorkRefusal(`${params.action} needs ${missing.join(", ")}.`);
}

export interface TeamWorkOptions {
	env?: NodeJS.ProcessEnv;
	runner?: Runner;
}

export function createTeamWork(options: TeamWorkOptions = {}) {
	const env = options.env ?? process.env;
	const runner = options.runner ?? spawnRunner;
	// Checked once per workspace folder in this session; a refusal is not kept, so an upgrade takes effect at once.
	const checked = new Map<string, Capabilities>();

	return (pi: ExtensionAPI) => {
		pi.registerTool({
			name: TOOL_NAME,
			label: "Team Work",
			description: DESCRIPTION,
			promptSnippet: "Start, hand off, pick up, or close a tracker ticket through ttt",
			parameters: Params,
			async execute(_toolCallId, raw, signal, _onUpdate, ctx) {
				const params = raw as TeamWorkParams;
				required(params, ["ticket"]);
				const ttt = createTtt(runner, env, ctx.cwd, signal);
				if (!checked.has(ctx.cwd)) checked.set(ctx.cwd, await checkCapabilities(ttt));

				let result: ActionResult;
				switch (params.action) {
					case "start":
						result = await start(ttt, params, checked.get(ctx.cwd)?.workspace?.source);
						break;
					case "handoff":
						required(params, ["branch", "head", "next"]);
						result = await handoff(ttt, { ...params, branch: params.branch ?? "", head: params.head ?? "", next: params.next ?? "" }, { hasUI: ctx.hasUI, confirm: (t, m, o) => ctx.ui.confirm(t, m, o) }, signal);
						break;
					case "pickup":
						result = await pickup(ttt, params);
						break;
					case "close":
						result = await close(ttt, params);
						break;
					default:
						throw new TeamWorkRefusal(`Unknown action ${String((params as { action: unknown }).action)}: use start, handoff, pickup, or close.`);
				}
				return { content: [{ type: "text", text: result.text }], details: result.details };
			},
		});
	};
}

export default createTeamWork();
