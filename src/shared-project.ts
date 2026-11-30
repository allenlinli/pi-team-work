/**
 * A team's shared `.ttt/project.toon` (ttt >= 3.21): the source and target
 * every member uses. It comes from the repository, so it is validated as
 * strictly as ttt validates it before any of it reaches a confirmation or an
 * argument, and personal setup never changes it.
 */

import { lstatSync, readFileSync } from "node:fs";
import { decode } from "@toon-format/toon";
import { type KnownSource, knownSource } from "./sanitize.ts";
import { TeamWorkRefusal } from "./ttt.ts";

const MAX_BYTES = 128 * 1024;
/** ttt's project-settings.ts rules for a forge host and repo or project path. */
const HOST = /^[a-z\d](?:[a-z\d.-]*[a-z\d])?(?::\d{1,5})?$/;
const FORGE_PATH = /^[\w.-]+(?:\/[\w.-]+)+$/;
/** Team keys and ids: a local key, a Linear UUID, a Trello board id. */
const TEAM_ID = /^[A-Za-z0-9][\w.-]{0,63}$/;

export type SharedProject =
	| { source: "github" | "gitlab"; host: string; target: string }
	| { source: Exclude<KnownSource, "github" | "gitlab">; target: string; teamName?: string };

export const DEFAULT_HOST: Record<"github" | "gitlab", string> = { github: "github.com", gitlab: "gitlab.com" };

/** One line naming the shared target, for confirmations and the prompt. */
export function describeShared(shared: SharedProject): string {
	switch (shared.source) {
		case "github":
		case "gitlab":
			return `${shared.source} ${shared.host}/${shared.target}`;
		case "local":
			return `local board ${shared.target}`;
		case "linear":
			return `linear team ${shared.target}`;
		case "trello":
			return `trello board ${shared.target}`;
	}
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function invalid(file: string, what: string): TeamWorkRefusal {
	return new TeamWorkRefusal(`setup: ${file} is not valid (${what}); ttt refuses it too. Ask whoever shared it to fix it; nothing ran.`);
}

/** Reads and validates `project.toon`; a refusal for anything ttt would not accept either. */
export function readSharedProject(file: string): SharedProject {
	let text: string;
	try {
		const stat = lstatSync(file);
		if (!stat.isFile() || stat.size > MAX_BYTES) throw invalid(file, "not a regular file under 128 KiB");
		text = readFileSync(file, "utf8");
	} catch (error) {
		if (error instanceof TeamWorkRefusal) throw error;
		throw invalid(file, "unreadable");
	}
	let doc: unknown;
	try {
		doc = decode(text);
	} catch {
		throw invalid(file, "not TOON");
	}
	if (!isRecord(doc) || !isRecord(doc.source)) throw invalid(file, "no source");
	const source = knownSource(doc.source.type);
	if (!source) throw invalid(file, "unknown source");
	if (source === "github" || source === "gitlab") {
		const forge = doc.source[source];
		if (!isRecord(forge)) throw invalid(file, `no ${source} settings`);
		const host = typeof forge.host === "string" ? forge.host.toLowerCase() : DEFAULT_HOST[source];
		const target = source === "github" ? forge.repo : forge.project;
		if (!HOST.test(host)) throw invalid(file, "bad host");
		if (typeof target !== "string" || !FORGE_PATH.test(target) || target.split("/").some((p) => p === "." || p === "..") || (source === "github" && target.split("/").length !== 2)) {
			throw invalid(file, source === "github" ? "bad repo" : "bad project");
		}
		return { source, host, target };
	}
	const key = doc.team;
	const team = typeof key === "string" && isRecord(doc.teams) ? doc.teams[key] : undefined;
	if (!isRecord(team) || typeof team.id !== "string" || !TEAM_ID.test(team.id)) throw invalid(file, "bad team");
	return { source, target: team.id, ...(typeof team.name === "string" ? { teamName: team.name } : {}) };
}
