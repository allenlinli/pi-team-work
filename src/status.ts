/**
 * The one-line ttt status the prompt carries, read only from local files:
 * `.ttt/config.toon`, `local.toon`, `cycle.toon`, and the decision record.
 * No network and no ttt run; decoded files are cached by mtime and size.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@toon-format/toon";
import { type Decision, readDecision } from "./decisions.ts";
import { type Project, workspaceDir } from "./project.ts";
import { capLine, knownSource, safeDate, safeId, safePath } from "./sanitize.ts";

export interface WorkspaceStatus {
	/** The `.ttt` directory. */
	dir: string;
	source: string;
	/** The repo, project, team key, or board the workspace takes tickets from. */
	target?: string;
	user?: string;
	inProgress: string[];
	/** Forge label roles not mapped in config; undefined for other sources. */
	missingLabels?: string[];
}

export type ProjectState =
	| { kind: "workspace"; workspace: WorkspaceStatus }
	| { kind: "unreadable"; dir: string }
	| { kind: "recorded"; decision: Decision & { state: "configured" } }
	| { kind: "declined"; at: string }
	| { kind: "undecided" };

type Doc = Record<string, unknown>;

const isRecord = (value: unknown): value is Doc => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : undefined);

const cache = new Map<string, { stamp: string; doc: Doc | undefined }>();

/** Decodes a toon file, reusing the last decode while its mtime and size are unchanged. */
function readToon(path: string): Doc | undefined {
	let stamp: string;
	try {
		const s = statSync(path);
		stamp = `${s.mtimeMs}:${s.size}`;
	} catch {
		cache.delete(path);
		return undefined;
	}
	const hit = cache.get(path);
	if (hit?.stamp === stamp) return hit.doc;
	let doc: Doc | undefined;
	try {
		const value = decode(readFileSync(path, "utf8"));
		doc = isRecord(value) ? value : undefined;
	} catch {
		doc = undefined;
	}
	cache.set(path, { stamp, doc });
	return doc;
}

function firstTeamKey(config: Doc): string | undefined {
	const teams = config.teams;
	if (!isRecord(teams)) return undefined;
	const first = Object.values(teams).find(isRecord);
	return first ? (str(first.id) ?? str(first.name)) : undefined;
}

/** Reads the `.ttt` directory `dir`; undefined when config.toon is missing or not a ttt config. */
export function readWorkspace(dir: string): WorkspaceStatus | undefined {
	const config = readToon(join(dir, "config.toon"));
	if (!config || !(isRecord(config.source) || isRecord(config.teams))) return undefined;
	const local = readToon(join(dir, "local.toon")) ?? {};
	const cycle = readToon(join(dir, "cycle.toon")) ?? {};
	const sourceDoc = isRecord(config.source) ? config.source : {};
	// ttt reads a config without source.type as Linear.
	const source = str(sourceDoc.type) ?? "linear";

	let target: string | undefined;
	let missingLabels: string[] | undefined;
	if (source === "github" || source === "gitlab") {
		const forge = isRecord(sourceDoc[source]) ? (sourceDoc[source] as Doc) : {};
		target = str(source === "github" ? forge.repo : forge.project);
		const labels = isRecord(forge.labels) ? forge.labels : {};
		missingLabels = (["in_progress", "in_review"] as const).filter((role) => !str(labels[role])).map((role) => role.replace("_", "-"));
	} else {
		const team = str(local.team);
		const entry = team && isRecord(config.teams) ? config.teams[team] : undefined;
		target = isRecord(entry) ? (str(entry.id) ?? team) : (team ?? firstTeamKey(config));
	}

	const current = Array.isArray(local.current_user) ? local.current_user.map(String) : str(local.current_user) ? [String(local.current_user)] : [];
	const users = isRecord(config.users) ? config.users : {};
	const names = new Set<string>();
	let user: string | undefined;
	for (const key of current) {
		names.add(key);
		const entry = users[key];
		if (isRecord(entry)) {
			for (const field of ["id", "email", "displayName"]) {
				const value = str(entry[field]);
				if (value) names.add(value);
			}
			user ??= str(entry.id) ?? key;
		} else user ??= key;
	}

	const tasks = Array.isArray(cycle.tasks) ? cycle.tasks.filter(isRecord) : [];
	const inProgress = tasks
		.filter((t) => t.localStatus === "in-progress")
		.filter((t) => {
			const assignee = str(t.assignee);
			return !assignee || names.size === 0 || names.has(assignee);
		})
		.map((t) => String(t.id));

	return { dir, source, ...(target ? { target } : {}), ...(user ? { user } : {}), inProgress, ...(missingLabels ? { missingLabels } : {}) };
}

/** A workspace visible from `cwd` wins; else the project's recorded decision; else undecided. */
export function projectState(env: NodeJS.ProcessEnv, cwd: string, project: Project): ProjectState {
	const found = workspaceDir(env, cwd, true);
	if (found && existsSync(found.dir)) {
		const workspace = readWorkspace(found.dir);
		return workspace ? { kind: "workspace", workspace } : { kind: "unreadable", dir: found.dir };
	}
	const decision = readDecision(env, project.key);
	if (decision?.state === "declined") return { kind: "declined", at: decision.at };
	if (decision?.state === "configured") return { kind: "recorded", decision };
	return { kind: "undecided" };
}

function sourceLabel(source: string): string {
	switch (knownSource(source)) {
		case "local":
			return "local board";
		case "linear":
			return "linear team";
		case "trello":
			return "trello board";
		case "github":
			return "github";
		case "gitlab":
			return "gitlab";
		default:
			return "unknown source";
	}
}

/** Every value from .ttt or the record is encoded here (sanitize.ts), so none can read as an instruction. */
export function statusLine(state: ProjectState): string {
	return capLine(render(state));
}

function render(state: ProjectState): string {
	switch (state.kind) {
		case "undecided":
			return "ttt: undecided";
		case "declined":
			return `ttt: not set up (declined ${safeDate(state.at) ?? "on an unknown date"})`;
		case "unreadable":
			return `ttt: ${safePath(state.dir)} has no readable config.toon`;
		case "recorded": {
			const { source, target, at } = state.decision;
			return `ttt: set up (${[sourceLabel(source), safeId(target)].filter(Boolean).join(" ")}, ${safeDate(at) ?? "unknown date"}) · no .ttt workspace in this folder`;
		}
		case "workspace": {
			const w = state.workspace;
			const parts = [`ttt: ${[sourceLabel(w.source), safeId(w.target)].filter(Boolean).join(" ")}`];
			const user = safeId(w.user);
			if (user) parts.push(`you: ${user}`);
			const ids = w.inProgress;
			const shown = ids.slice(0, 3).map((id) => safeId(id) ?? "?");
			parts.push(ids.length === 0 ? "in progress: none" : `in progress: ${ids.length} (${[...shown, ...(ids.length > 3 ? ["…"] : [])].join(", ")})`);
			if (w.missingLabels && knownSource(w.source) && (w.source === "github" || w.source === "gitlab")) {
				parts.push(w.missingLabels.length === 0 ? "labels ok" : `labels missing: ${w.missingLabels.join(", ")} (team_work action=labels)`);
			}
			return parts.join(" · ");
		}
	}
}
