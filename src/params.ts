/** The team_work tool's parameters: the schema pi shows the model, and its TypeScript shape. */

import { type JsonObject, StringEnum, validateToolArguments } from "@earendil-works/pi-ai";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { record } from "./around.ts";
import { TeamWorkRefusal } from "./ttt.ts";

export const TICKET_ACTIONS = ["start", "handoff", "declare", "pickup", "comments", "attachments", "release", "close"] as const;
export const PROJECT_ACTIONS = ["setup", "decline", "forget", "labels", "claims", "next"] as const;
export const SOURCES = ["github", "gitlab", "linear", "trello", "local"] as const;
export const LABEL_OPS = ["list", "create", "edit", "bind"] as const;
export const BIND_ROLES = ["in-progress", "in-review", "canceled"] as const;

const TestRun = Type.Object({
	command: Type.String({ description: "The command as it ran, with its filter." }),
	sha: Type.String({ description: "The commit it ran on: the head or an ancestor." }),
	result: StringEnum(["pass", "fail"] as const),
});

const SetupLabel = Type.Object({
	name: Type.String({ description: "An existing label to bind, or a new one to create (with createLabels)." }),
	color: Type.Optional(Type.String({ description: "A new label's color, six hex digits." })),
	description: Type.Optional(Type.String({ description: "A new label's description." })),
}, { additionalProperties: false });

export const Params = Type.Object({
	action: StringEnum([...TICKET_ACTIONS, ...PROJECT_ACTIONS]),
	options: Type.Optional(Type.Object({}, { additionalProperties: true, description: "setup or labels fields; see the team-work skill. Never pass token values." })),
	repos: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1, description: "next: ttt workspace folders (default: here)." })),
	ticket: Type.Optional(Type.String({ description: "The ticket for a ticket action: KEY-42, 42, owner/repo#42, or its issue URL." })),
	download: Type.Optional(Type.Boolean({ description: "comments full text: download attachments to the local agent directory (default true); false reads only text." })),
	comment: Type.Optional(Type.String({ description: "comments: read the full body by comment id, or last (default) for the newest." })),
	list: Type.Optional(Type.Boolean({ description: "comments: return an index page instead of a full comment." })),
	before: Type.Optional(Type.String({ description: "comments with list: true: start after this comment id, going from newest to oldest." })),
	limit: Type.Optional(Type.Integer({ minimum: 1, description: "next tickets or comments list previews (default 10)." })),
	order: Type.Optional(
		Type.String({ description: "start: `auto` or a work order id to claim into. handoff: a local work order that holds the ticket." }),
	),
	project: Type.Optional(Type.String({ description: "start: the project for order `auto`." })),
	branch: Type.Optional(Type.String({ description: "handoff: the work branch, pushed to origin." })),
	head: Type.Optional(Type.String({ description: "handoff: the sha origin/<branch> holds." })),
	risk: Type.Optional(Type.String({ description: "handoff (optional), declare (required): worker's risk at the final head: <light|medium|heavy> @ <sha40> | scope: <who and what changes, up to 160 characters> | signals: <1–6 items, up to 80 characters each, separated by ; >." })),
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

// Checked on use, not sent to the model on every turn.
const Options = Type.Object({
	source: Type.Optional(Type.Enum(SOURCES, { description: "setup: the tracker the user chose." })),
	repo: Type.Optional(Type.String({ description: "setup: the GitHub owner/name or GitLab group/project; default: origin's." })),
	host: Type.Optional(Type.String({ description: "setup: a GitHub or GitLab host other than github.com or gitlab.com." })),
	user: Type.Optional(Type.String({ description: "setup: the user's login (forges; default the authenticated one), email (Linear), or name (local)." })),
	team: Type.Optional(Type.String({ description: "setup: the local board's key (MP), the Linear team, or the Trello board." })),
	key: Type.Optional(Type.String({ description: "setup: a forge's ticket key (default the repo name upper-cased)." })),
	labels: Type.Optional(
		Type.Object(
			{ inProgress: Type.Optional(SetupLabel), inReview: Type.Optional(SetupLabel), canceled: Type.Optional(SetupLabel) },
			{ additionalProperties: false, description: "setup on GitHub or GitLab: the labels the user chose for In Progress, In Review, and (GitLab) Canceled." },
		),
	),
	createLabels: Type.Optional(Type.Boolean({ description: "setup: create the labels the repo lacks (ttt init --create-labels)." })),
	shareProject: Type.Optional(
		Type.Boolean({ description: "setup: make .ttt/project.toon committable for the team (ttt init --share-project, ttt >= 3.21.0); default false keeps project settings local." }),
	),
	auth: Type.Optional(Type.Enum(["cli", "token"] as const, { description: "setup on a forge: the logged-in gh/glab (cli, default) or a token from tokenEnv." })),
	tokenEnv: Type.Optional(Type.String({ description: "setup with auth token: the NAME of the environment variable holding the token, never the token." })),
	op: Type.Optional(Type.Enum(LABEL_OPS, { description: "labels: list, create, edit, or bind." })),
	name: Type.Optional(Type.String({ description: "labels: the label to create, edit, or bind." })),
	newName: Type.Optional(Type.String({ description: "labels edit: the label's new name." })),
	color: Type.Optional(Type.String({ description: "labels create or edit: six hex digits." })),
	description: Type.Optional(Type.String({ description: "labels create or edit: the label's description." })),
	role: Type.Optional(Type.Enum(BIND_ROLES, { description: "labels bind: the status the label stands for." })),
}, { additionalProperties: false });

export type SetupLabelParam = Static<typeof SetupLabel>;
type ProjectOptions = Static<typeof Options>;

/** Old sessions can finish a flat call. Never combine two sets of choices. */
export function projectParams({ action, options, ...flat }: TeamWorkParams): TeamWorkParams {
	const choices = Object.fromEntries(Object.entries(flat).filter(([key]) => !Object.hasOwn(Params.properties, key)));
	if (options !== undefined && Object.keys(choices).length) throw new TeamWorkRefusal(`${action}: do not mix flat fields and options. Nothing ran.`);
	const fields = (options === undefined ? choices : options) as JsonObject;
	try {
		const parsed: unknown = validateToolArguments({ name: action, description: "", parameters: Options }, {
			type: "toolCall", id: "options", name: action, arguments: { ...fields },
		});
		if (Value.Check(Options, parsed)) return { action, ...parsed };
	} catch (error) {
		// pi's diagnostic also contains the full input. Use the field path only, never the value.
		const path = error instanceof Error ? /^  - ([\w.-]+):/m.exec(error.message)?.[1] : undefined;
		const parts = path?.split(".") ?? [];
		let schema = record(Options);
		for (const segment of parts) {
			const properties = record(schema.properties);
			if (!Object.hasOwn(properties, segment)) break;
			schema = record(properties[segment]);
		}
		const allowed = Array.isArray(schema.enum) ? schema.enum : Object.keys(record(schema.properties ?? Options.properties));
		throw new TeamWorkRefusal(`${action}: invalid options${path ? `.${path}` : ""}. Valid choices: ${allowed.join(", ")}. Nothing ran.`);
	}
	throw new TeamWorkRefusal(`${action}: invalid options. Nothing ran.`);
}

export interface TeamWorkParams extends ProjectOptions {
	action: (typeof TICKET_ACTIONS)[number] | (typeof PROJECT_ACTIONS)[number];
	ticket?: string;
	download?: boolean;
	comment?: string;
	list?: boolean;
	before?: string;
	limit?: number;
	order?: string;
	project?: string;
	branch?: string;
	head?: string;
	risk?: string;
	next?: string;
	reviewedHead?: string;
	review?: string;
	tests?: { command: string; sha: string; result: "pass" | "fail" }[];
	blockers?: string[];
	pr?: number;
	release?: boolean;
	message?: string;
	mergedSha?: string;
	repos?: string[];
	options?: ProjectOptions;
}
