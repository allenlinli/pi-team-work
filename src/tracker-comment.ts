import type { TeamWorkParams } from "./params.ts";
import { refuseSecrets } from "./posting.ts";
import { TeamWorkRefusal } from "./ttt.ts";

/** Check the agent's text, not historical comments or ttt-generated metadata. `texts` is what an everyday action would post. */
export async function checkTrackerComment(params: TeamWorkParams, env: NodeJS.ProcessEnv, currentName: () => Promise<string | undefined>, texts?: string[]): Promise<void> {
	const fields = texts ?? (params.action === "handoff"
		? [params.next, params.review, params.risk, ...(params.blockers ?? []), ...(params.tests ?? []).map(test => test.command)]
		: params.action === "declare" ? [params.risk] : params.action === "close" ? [params.message] : []);
	refuseSecrets(fields, env);
	if (!fields.some(value => value && /老闆|\bthe\s+boss\b/i.test(value))) return;
	const name = await currentName();
	throw new TeamWorkRefusal(`Use the person's tracker display name${name ? ` (current user: ${JSON.stringify(name)})` : ""} instead of a role nickname; nothing posted.`);
}
