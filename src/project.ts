/**
 * Which project a folder belongs to, read from git without writing anything:
 * the key the decision record uses, the checkout ttt init writes `.ttt` into,
 * and origin's host and path. A folder outside git is its own project.
 */

import { execFile } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { projectKey } from "./decisions.ts";

const GIT_TIMEOUT_MS = 3_000;

export interface Remote {
	host: string;
	/** owner/name on GitHub; group/sub/name on GitLab. */
	path: string;
}

export interface Project {
	/** The decision record's key: the main checkout for a verified worktree (see verifiedMain), else this checkout. */
	key: string;
	/** The checkout's top folder (cwd outside git): where `ttt init` writes `.ttt`. */
	checkout: string;
	git: boolean;
	remote?: Remote;
	/** git's --show-toplevel when it is not the physical checkout. */
	mismatch?: string;
}

function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile("git", args, { cwd, signal, timeout: GIT_TIMEOUT_MS, encoding: "utf8" }, (error, stdout) => resolve(error ? undefined : stdout.trim()));
	});
}

/** Parses scp-style, ssh://, and https:// remote URLs. */
export function parseRemote(url: string): Remote | undefined {
	const trimmed = url.trim();
	const scp = trimmed.match(/^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/);
	const full = trimmed.match(/^[a-z+]+:\/\/(?:[^/\s]*@)?([^/:@\s]+)(?::\d+)?\/([^@]+)$/i);
	const match = full ?? scp;
	if (!match?.[1] || !match[2]) return undefined;
	const path = match[2].replace(/\.git$/, "").replace(/\/+$/, "");
	if (!path.includes("/")) return undefined;
	return { host: match[1].toLowerCase(), path };
}

function real(path: string): string | undefined {
	try {
		return realpathSync(path);
	} catch {
		return undefined;
	}
}

/**
 * The main checkout this checkout belongs to, only when git's registration
 * holds both ways: this checkout's `.git` file names `<common>/worktrees/<n>`,
 * and that entry's `gitdir` names this checkout's `.git`. A main checkout
 * is its own `.git` directory being the common dir. Anything else (a forged
 * `.git` file or `commondir`, a submodule, a bare repo) is undefined, and the
 * checkout keys by itself.
 */
export function verifiedMain(top: string, common: string): string | undefined {
	const commonDir = real(common);
	const dotGit = join(top, ".git");
	if (!commonDir || basename(commonDir) !== ".git") return undefined;
	let stat: ReturnType<typeof lstatSync>;
	try {
		stat = lstatSync(dotGit);
	} catch {
		return undefined;
	}
	if (stat.isDirectory()) return real(dotGit) === commonDir ? dirname(commonDir) : undefined;
	if (!stat.isFile()) return undefined;
	try {
		const pointer = readFileSync(dotGit, "utf8").match(/^gitdir:\s*(.+?)\s*$/m)?.[1];
		const entry = pointer ? real(resolve(top, pointer)) : undefined;
		if (!entry || dirname(entry) !== join(commonDir, "worktrees")) return undefined;
		const back = readFileSync(join(entry, "gitdir"), "utf8").trim();
		if (real(resolve(entry, back)) !== real(dotGit)) return undefined;
		return dirname(commonDir);
	} catch {
		return undefined;
	}
}

/** The nearest physical folder, from the real `cwd` up, that holds `.git` (a directory or a worktree's file). */
export function physicalCheckout(cwd: string): string | undefined {
	let dir = real(cwd) ?? resolve(cwd);
	for (;;) {
		if (existsSync(join(dir, ".git"))) return dir;
		const parent = dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
}

/**
 * The checkout is the physical folder holding `.git` above the real `cwd`.
 * git's `--show-toplevel` must agree: `core.worktree` or `GIT_WORK_TREE` can
 * redirect it to another project, so on a mismatch the folder keys by itself
 * and `mismatch` names git's answer (setup refuses then).
 */
export async function resolveProject(cwd: string, signal?: AbortSignal): Promise<Project> {
	const physical = physicalCheckout(cwd);
	if (!physical) return { key: projectKey(cwd), checkout: projectKey(cwd), git: false };
	const top = await git(physical, ["rev-parse", "--show-toplevel"], signal);
	const realTop = top ? real(top) : undefined;
	if (realTop !== physical) {
		return { key: physical, checkout: physical, git: true, mismatch: top ?? "(no top folder)" };
	}
	const common = await git(physical, ["rev-parse", "--path-format=absolute", "--git-common-dir"], signal);
	const main = (common && verifiedMain(physical, common)) ?? physical;
	const url = await git(physical, ["remote", "get-url", "origin"], signal);
	const remote = url ? parseRemote(url) : undefined;
	return { key: projectKey(main), checkout: physical, git: true, ...(remote ? { remote } : {}) };
}

/**
 * The environment for one session folder: a `TOON_DIR` or `LINEAR_TOON_DIR`
 * override resolved against the session's `cwd` (as ttt resolves it from its
 * own cwd) into one absolute `TOON_DIR`, so setup, the status line, and every
 * ttt child see the same workspace wherever they run. Without an override the
 * environment is unchanged.
 */
/** Which variable set the workspace override, for messages. */
export function overrideName(vars: NodeJS.ProcessEnv): "TOON_DIR" | "LINEAR_TOON_DIR" | undefined {
	return vars.TOON_DIR ? "TOON_DIR" : vars.LINEAR_TOON_DIR ? "LINEAR_TOON_DIR" : undefined;
}

export function sessionEnv(env: NodeJS.ProcessEnv, cwd: string): NodeJS.ProcessEnv {
	const name = overrideName(env);
	if (!name) return env;
	// ttt resolves against its process.cwd(), which is the physical folder.
	const pinned: NodeJS.ProcessEnv = { ...env, TOON_DIR: resolve(real(cwd) ?? cwd, env[name] ?? "") };
	delete pinned.LINEAR_TOON_DIR;
	return pinned;
}

export interface WorkspaceDir {
	/** The `.ttt` directory itself. */
	dir: string;
	via: "TOON_DIR" | "LINEAR_TOON_DIR" | "ancestor" | "folder";
}

/**
 * The `.ttt` directory ttt itself uses when run in `cwd`, as ttt's
 * scripts/lib/paths.ts resolves it: `TOON_DIR`, then `LINEAR_TOON_DIR`
 * (relative to `cwd`), then, with `search`, the nearest `.ttt` from `cwd` up
 * to $HOME or the root (undefined when there is none). Without `search`
 * (what `ttt init` does) the fallback is `cwd/.ttt`.
 */
export function workspaceDir(env: NodeJS.ProcessEnv, cwd: string, search: boolean): WorkspaceDir | undefined {
	for (const name of ["TOON_DIR", "LINEAR_TOON_DIR"] as const) {
		const value = env[name];
		if (value) return { dir: resolve(cwd, value), via: name };
	}
	if (!search) return { dir: join(cwd, ".ttt"), via: "folder" };
	const home = env.HOME?.trim() || homedir();
	let dir = cwd;
	for (;;) {
		if (existsSync(join(dir, ".ttt"))) return { dir: join(dir, ".ttt"), via: "ancestor" };
		if (dir === home) return undefined;
		const parent = dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
}
