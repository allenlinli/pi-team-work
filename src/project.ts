/**
 * Which project a folder belongs to, read from git without writing anything:
 * the key the decision record uses, the checkout ttt init writes `.ttt` into,
 * and origin's host and path. A folder outside git is its own project.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { projectKey } from "./decisions.ts";

const GIT_TIMEOUT_MS = 3_000;

export interface Remote {
	host: string;
	/** owner/name on GitHub; group/sub/name on GitLab. */
	path: string;
}

export interface Project {
	/** The decision record's key: the main checkout, so worktrees share one decision. */
	key: string;
	/** The checkout's top folder (cwd outside git): where `ttt init` writes `.ttt`. */
	checkout: string;
	git: boolean;
	remote?: Remote;
}

function git(cwd: string, args: string[]): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile("git", args, { cwd, timeout: GIT_TIMEOUT_MS, encoding: "utf8" }, (error, stdout) => resolve(error ? undefined : stdout.trim()));
	});
}

/** Parses scp-style, ssh://, and https:// remote URLs. */
export function parseRemote(url: string): Remote | undefined {
	const trimmed = url.trim();
	const scp = trimmed.match(/^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/);
	const full = trimmed.match(/^[a-z+]+:\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?\/(.+)$/i);
	const match = full ?? scp;
	if (!match?.[1] || !match[2]) return undefined;
	const path = match[2].replace(/\.git$/, "").replace(/\/+$/, "");
	if (!path.includes("/")) return undefined;
	return { host: match[1].toLowerCase(), path };
}

export async function resolveProject(cwd: string): Promise<Project> {
	const top = await git(cwd, ["rev-parse", "--show-toplevel"]);
	if (!top) return { key: projectKey(cwd), checkout: projectKey(cwd), git: false };
	const common = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
	// A worktree's common dir is the main checkout's .git; a submodule's or bare repo's is not, so they key by their own top.
	const main = common && basename(common) === ".git" ? dirname(common) : top;
	const url = await git(cwd, ["remote", "get-url", "origin"]);
	const remote = url ? parseRemote(url) : undefined;
	return { key: projectKey(main), checkout: projectKey(top), git: true, ...(remote ? { remote } : {}) };
}

/** The nearest folder from `cwd` up to $HOME (or the root) that holds `.ttt`, as ttt itself searches. */
export function findTttDir(cwd: string, env: NodeJS.ProcessEnv): string | undefined {
	const home = env.HOME?.trim() || homedir();
	let dir = cwd;
	for (;;) {
		if (existsSync(join(dir, ".ttt"))) return dir;
		if (dir === home) return undefined;
		const parent = dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
}
