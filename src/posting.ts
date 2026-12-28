/**
 * Text the everyday actions post: read from `body` or a file, and handed to
 * ttt in a private file that is removed afterwards. These posts have no
 * confirmation, so tracker-comment.ts checks the text before ttt runs.
 */

import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { TeamWorkRefusal } from "./ttt.ts";

const MAX_BYTES = 256 * 1024;

/** `path` as the session means it: `~` is home, anything relative starts at `cwd`. */
export function sessionPath(path: string, cwd: string, env: NodeJS.ProcessEnv): string {
	return resolve(cwd, path.trim().replace(/^~(?=\/|$)/, () => env.HOME?.trim() || homedir()));
}

/** The text of a file to post, exactly as it is. */
export function readText(path: string, cwd: string, env: NodeJS.ProcessEnv): string {
	const file = sessionPath(path, cwd, env);
	let text: string;
	try {
		const stat = statSync(file);
		if (!stat.isFile()) throw new Error("it is not a file");
		if (stat.size > MAX_BYTES) throw new Error("it is over 256 KiB");
		text = readFileSync(file, "utf8");
	} catch (error) {
		throw new TeamWorkRefusal(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}. Nothing posted.`);
	}
	if (!text.trim()) throw new TeamWorkRefusal(`${file} is empty; nothing posted.`);
	return text;
}

/** Runs `use` with a private file holding `text`; the file is gone when it returns or throws. */
export async function withFile<T>(text: string, use: (path: string) => Promise<T>): Promise<T> {
	const dir = mkdtempSync(join(tmpdir(), "team-work-"));
	try {
		const path = join(dir, "text");
		writeFileSync(path, text, { mode: 0o600 });
		return await use(path);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
