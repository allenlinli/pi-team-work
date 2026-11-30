/**
 * Where a ttt workspace's files are. ttt 3.21 keeps personal files in the
 * user config dir (`~/.config/ttt/projects/<hash>/`) and only `project.toon`,
 * `cache.toon`, and `cycle.toon` in the repo's `.ttt`; `ttt config paths
 * --json` (offline, read-only) prints all six. An older ttt, or a workspace
 * still in the legacy layout, keeps everything in `.ttt`.
 */

import { createHash } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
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

/**
 * Which ttt would run: the resolved file behind `TTT_BIN` or `ttt` on PATH,
 * with its mtime and size, so another binary or an upgrade in place is
 * noticed. A few stats, no spawn.
 */
export function binaryIdentity(vars: NodeJS.ProcessEnv): string {
	const bin = vars.TTT_BIN?.trim() || "ttt";
	const candidates = bin.includes("/") ? [bin] : (vars.PATH ?? "").split(delimiter).filter(Boolean).map((folder) => join(folder, bin));
	for (const candidate of candidates) {
		try {
			const file = realpathSync(candidate);
			const stat = statSync(file);
			if (stat.isFile()) return `${file}:${stat.mtimeMs}:${stat.size}`;
		} catch {
			// Not here.
		}
	}
	return `missing:${bin}`;
}

/** ttt's config home (personal-paths.ts configHome): TTT_CONFIG_HOME, else APPDATA or XDG_CONFIG_HOME (default ~/.config), plus `ttt`. */
function configHome(vars: NodeJS.ProcessEnv, cwd: string): string {
	if (vars.TTT_CONFIG_HOME) return resolve(cwd, vars.TTT_CONFIG_HOME);
	const home = vars.HOME?.trim() || homedir();
	if (process.platform === "win32") return join(vars.APPDATA || join(home, "AppData", "Roaming"), "ttt");
	return join(vars.XDG_CONFIG_HOME || join(home, ".config"), "ttt");
}

const real = (path: string) => {
	try {
		return realpathSync(path);
	} catch {
		return resolve(path);
	}
};

export interface CacheProject {
	/** The physical checkout. */
	checkout: string;
	/** The decision key: the main checkout of a verified worktree, else the checkout. */
	key: string;
}

/**
 * Where ttt 3.21 would keep this workspace's personal files, worked out as
 * its personal-paths.ts does (the main checkout of a verified worktree, else
 * the folder holding the workspace). Used only to notice a layout change
 * while ttt reports the legacy layout, which does not name that folder.
 */
function expectedPersonalDir(vars: NodeJS.ProcessEnv, cwd: string, dir: string, project: CacheProject): string {
	const root = real(dirname(dir));
	const key = root === project.checkout ? project.key : root;
	return join(configHome(vars, cwd), "projects", createHash("sha256").update(key).digest("hex"));
}

/** Which layout-deciding files exist: in `.ttt` and in each personal folder. */
function layoutStamp(dir: string, personal: string[]): string {
	const files = [
		...["project.toon", "config.toon", "local.toon", ".env"].map((name) => join(dir, name)),
		...personal.flatMap((folder) => ["config.toon", "local.toon", ".env"].map((name) => join(folder, name))),
	];
	return files.map((file) => (existsSync(file) ? "1" : "0")).join("");
}

export interface PathsCache {
	lookup(vars: NodeJS.ProcessEnv, cwd: string, project: CacheProject, dir: string): Promise<TttPaths>;
	/** Forget every lookup, as after a setup that ran. */
	clear(): void;
}

/**
 * The paths for the `.ttt` directory `dir` seen from `cwd`, looked up through
 * ttt at most once per folder and layout: again only when the workspace, the
 * checkout, the ttt binary, the variables that move the files (TOON_DIR,
 * TTT_CONFIG_HOME, XDG_CONFIG_HOME, APPDATA, HOME), or the layout-deciding
 * files in `.ttt` or the personal folder change, or after clear(). A failed
 * lookup is kept too, so ttt is not run every turn; the legacy layout is read
 * then.
 */
export function createPathsCache(runner: Runner): PathsCache {
	interface Result {
		paths: TttPaths | undefined;
		stamp: string;
	}
	const entries = new Map<string, { key: string; result: Promise<Result> }>();
	return {
		clear: () => entries.clear(),
		async lookup(vars, cwd, project, dir) {
			const key = JSON.stringify([dir, project.checkout, project.key, binaryIdentity(vars), vars.TOON_DIR, vars.TTT_CONFIG_HOME, vars.XDG_CONFIG_HOME, vars.APPDATA, vars.HOME]);
			const expected = expectedPersonalDir(vars, cwd, dir, project);
			const personal = (paths: TttPaths | undefined) => [...new Set([expected, ...(paths && dirname(paths.config) !== dir ? [dirname(paths.config)] : [])])];
			const entry = entries.get(cwd);
			if (entry?.key === key) {
				const kept = await entry.result;
				if (layoutStamp(dir, personal(kept.paths)) === kept.stamp) return kept.paths ?? legacyPaths(dir);
			}
			const result = lookupPaths(runner, vars, cwd).then((paths) => ({ paths, stamp: layoutStamp(dir, personal(paths)) }));
			entries.set(cwd, { key, result });
			return (await result).paths ?? legacyPaths(dir);
		},
	};
}
