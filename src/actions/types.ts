/** What an action returns: text for the agent, details for the session record. */
export interface ActionResult {
	text: string;
	details: Record<string, unknown>;
}

/** The last lines of a ttt run's output, for the agent to read. */
export function tail(output: string, lines = 15): string {
	const all = output.trim().split("\n");
	return (all.length > lines ? ["…", ...all.slice(-lines)] : all).join("\n");
}
