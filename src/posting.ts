/**
 * Text the everyday actions post: read from `body` or a file, checked for
 * secrets, and handed to ttt in a private file that is removed afterwards.
 * These posts have no confirmation, so the check runs before ttt does.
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

/** Shapes only a credential has. */
const SECRET_SHAPES = [
	/-----BEGIN [A-Z ]*PRIVATE KEY-----/,
	/\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{40,}|glpat-[\w-]{20,}|npm_[A-Za-z0-9]{36})/,
	/\b(?:lin_(?:api|oauth)_[A-Za-z0-9]{32,}|sk-(?:ant|proj)-[\w-]{20,}|[sr]k_live_[A-Za-z0-9]{20,}|xox[abprs]-[\w-]{10,})/,
	/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[\w-]{35}/,
	/\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
];
const SECRET_NAME = /(?:^|_)(?:TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|KEY|APIKEY)(?:_|$)/i;
/** A name such as SSH_KEY_PATH holds a place, not a secret. */
const PLACE_NAME = /_(?:PATH|FILE|DIR|NAME|ID|URL|ENV)$/i;

/** Refuses text that holds a credential, naming what it looks like and never quoting it. */
export function refuseSecrets(texts: readonly (string | undefined)[], env: NodeJS.ProcessEnv): void {
	const values = Object.entries(env).filter(([name, value]) => value && value.length >= 12 && !value.startsWith("/") && SECRET_NAME.test(name) && !PLACE_NAME.test(name));
	for (const text of texts) {
		if (!text) continue;
		const held = values.find(([, value]) => text.includes(value!));
		if (held || SECRET_SHAPES.some((shape) => shape.test(text))) {
			throw new TeamWorkRefusal(`The text ${held ? `holds the value of ${held[0]}, which ` : ""}looks like a secret; nothing posted. Take it out, and replace the credential if it was shown elsewhere.`);
		}
	}
}
