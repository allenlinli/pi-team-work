/**
 * Where a ttt workspace's files are. ttt 3.21 keeps personal files in the
 * user config dir (`~/.config/ttt/projects/<hash>/`) and only `project.toon`,
 * `cache.toon`, and `cycle.toon` in the repo's `.ttt`; `ttt config paths
 * --json` (offline, read-only) prints all six. An older ttt, or a workspace
 * still in the legacy layout, keeps everything in `.ttt`.
 */

import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { compareVersions, type Runner } from "./ttt.ts";

export const PATHS_TTT = "3.21.0";
const LOOKUP_TIMEOUT_MS = 3_000;

export const PATH_NAMES = ["project", "config", "local", "env", "cache", "cycle"] as const;
export type TttPaths = Record<(typeof PATH_NAMES)[number], string>;

/** The legacy layout: every file in the `.ttt` directory. */
export function legacyPaths(dir: string): TttPaths {
	return {
		project: join(dir, "project.toon"),
		config: join(dir, "config.toon"),
		local: join(dir, "local.toon"),
		env: join(dir, ".env"),
		cache: join(dir, "cache.toon"),
		cycle: join(dir, "cycle.toon"),
	};
}

/** `ttt config paths --json` output: six absolute paths, or undefined. */
export function parsePaths(stdout: string): TttPaths | undefined {
	let doc: unknown;
	try {
		doc = JSON.parse(stdout.trim());
	} catch {
		return undefined;
	}
	if (typeof doc !== "object" || doc === null) return undefined;
	const record = doc as Record<string, unknown>;
	const paths = {} as TttPaths;
	for (const name of PATH_NAMES) {
		const value = record[name];
		if (typeof value !== "string" || !isAbsolute(value)) return undefined;
		paths[name] = value;
	}
	return paths;
}

/** The version in `ttt --version` output (`team-toon-tack v3.21.0`). */
export function parseVersion(text: string): string | undefined {
	return text.match(/\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/)?.[1];
}

/** Whether `version` (undefined when unknown) is at least `min`. */
export function atLeast(version: string | undefined, min: string): boolean {
	return version !== undefined && compareVersions(version, min) >= 0;
}

/**
 * Asks ttt where the files are; undefined when this ttt has no `config paths`
 * or the answer is unusable. Support is read from `ttt --version` first: on
 * every release that exits before any lease, `.env`, or Linear OAuth, while
 * before 3.21 `config paths` would take a write lease and prepare credentials
 * on its way to "Unknown subcommand".
 */
export async function lookupPaths(runner: Runner, env: NodeJS.ProcessEnv, cwd: string, signal?: AbortSignal): Promise<TttPaths | undefined> {
	const bin = env.TTT_BIN?.trim() || "ttt";
	const options = () => {
		const timeout = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);
		return { cwd, env: { ...env, NO_COLOR: "1" }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout };
	};
	try {
		const probe = await runner(bin, ["--version"], options());
		if (probe.code !== 0 || !atLeast(parseVersion(probe.stdout), PATHS_TTT)) return undefined;
		const result = await runner(bin, ["config", "paths", "--json"], options());
		return result.code === 0 ? parsePaths(result.stdout) : undefined;
	} catch {
		return undefined;
	}
}

/** The files whose presence decides ttt's layout (legacy or personal, shared or not). */
function layoutStamp(dir: string): string {
	return ["project.toon", "config.toon", "local.toon", ".env"].map((name) => (existsSync(join(dir, name)) ? "1" : "0")).join("");
}

/**
 * The paths for the `.ttt` directory `dir` seen from `cwd`, looked up through
 * ttt at most once per folder and layout: again only when the workspace, the
 * checkout, the variables that move it (TOON_DIR, TTT_CONFIG_HOME,
 * XDG_CONFIG_HOME, APPDATA, HOME), or the files in `.ttt` that decide the
 * layout change. A failed lookup is kept too, so ttt is not run every turn;
 * until then the legacy layout is read.
 */
export function createPathsCache(runner: Runner) {
	const entries = new Map<string, { key: string; paths: Promise<TttPaths | undefined> }>();
	return async (env: NodeJS.ProcessEnv, cwd: string, checkout: string, dir: string): Promise<TttPaths> => {
		const key = JSON.stringify([dir, checkout, env.TOON_DIR, env.TTT_CONFIG_HOME, env.XDG_CONFIG_HOME, env.APPDATA, env.HOME, layoutStamp(dir)]);
		let entry = entries.get(cwd);
		if (entry?.key !== key) {
			entry = { key, paths: lookupPaths(runner, env, cwd) };
			entries.set(cwd, entry);
		}
		return (await entry.paths) ?? legacyPaths(dir);
	};
}
