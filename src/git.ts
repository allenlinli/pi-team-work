/**
 * Read-only git checks for pickup: fetch one branch from origin and say
 * where a recorded commit stands against origin/<branch>. The fetch updates
 * only the remote-tracking ref; no branch, index, or file changes.
 */

import { outputOf, TeamWorkRefusal, type Ttt } from "./ttt.ts";

export type CommitStanding =
	/** The commit is origin/<branch>. */
	| { kind: "current"; sha: string }
	/** The commit is in origin/<branch>, with `after` commits on top. */
	| { kind: "behind"; sha: string; after: number }
	/** The commit is in this checkout but not in origin/<branch>: the branch was rewritten. */
	| { kind: "not-on-branch"; sha: string }
	/** This checkout does not have the commit at all. */
	| { kind: "missing"; sha: string };

export type BranchState = { kind: "fetched"; branch: string; tip: string } | { kind: "gone"; branch: string };

async function git(ttt: Ttt, args: string[]) {
	return ttt.exec("git", args);
}

/** Fetches origin/<branch>; a branch origin no longer has (merged and deleted) is `gone`. */
export async function fetchBranch(ttt: Ttt, branch: string): Promise<BranchState> {
	if (branch.startsWith("-") || (await git(ttt, ["check-ref-format", "--branch", branch])).code !== 0) {
		throw new TeamWorkRefusal(`The handoff's branch ${JSON.stringify(branch)} is not a valid branch name.`);
	}
	const fetched = await git(ttt, ["fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
	if (fetched.code !== 0) {
		if (/couldn't find remote ref|could not find remote ref/i.test(fetched.stderr)) return { kind: "gone", branch };
		throw new TeamWorkRefusal(`git fetch origin ${branch} failed in ${ttt.cwd}: ${outputOf(fetched)}. Run pickup from a clone of the ticket's repository.`);
	}
	const tip = await git(ttt, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}^{commit}`]);
	if (tip.code !== 0) throw new TeamWorkRefusal(`origin/${branch} has no commit after the fetch.`);
	return { kind: "fetched", branch, tip: tip.stdout.trim() };
}

export async function standing(ttt: Ttt, sha: string, tip: string): Promise<CommitStanding> {
	const full = await git(ttt, ["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]);
	if (full.code !== 0) return { kind: "missing", sha };
	const commit = full.stdout.trim();
	if (commit === tip) return { kind: "current", sha: commit };
	const ancestor = await git(ttt, ["merge-base", "--is-ancestor", commit, tip]);
	if (ancestor.code === 1) return { kind: "not-on-branch", sha: commit };
	if (ancestor.code !== 0) throw new TeamWorkRefusal(`git merge-base failed: ${outputOf(ancestor)}`);
	const count = await git(ttt, ["rev-list", "--count", `${commit}..${tip}`]);
	if (count.code !== 0) throw new TeamWorkRefusal(`git rev-list failed: ${outputOf(count)}`);
	return { kind: "behind", sha: commit, after: Number.parseInt(count.stdout.trim(), 10) };
}

export function describeStanding(label: string, s: CommitStanding, branch: string): string {
	const short = s.sha.slice(0, 12);
	switch (s.kind) {
		case "current":
			return `${label} ${short} is still origin/${branch}.`;
		case "behind":
			return `${label} ${short} is in origin/${branch} with ${s.after} commit${s.after === 1 ? "" : "s"} after it.`;
		case "not-on-branch":
			return `${label} ${short} is not in origin/${branch}: the branch was rewritten after the handoff.`;
		case "missing":
			return `${label} ${short} is not in this checkout, even after the fetch.`;
	}
}
