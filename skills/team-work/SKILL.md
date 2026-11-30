---
name: team-work
description: Use when starting, handing off, picking up, or closing a tracker ticket (a GitHub or GitLab issue, a Linear or Trello card, a local ttt board ticket) that another session or machine may continue, or when the user asks to leave a ticket ready for someone else or to resume work from one.
---

# Team Work

The `team_work` tool works a ticket through ttt (team-toon-tack), so the ticket itself carries what the next session needs: who holds it, and a handoff with the verified head, review, tests, blockers, and the next step.
A fresh session on another machine can finish the work from the ticket alone, without this session's `.ttt` cache, transcript, or sb.

Run it in the folder that holds the ttt workspace (`.ttt`), inside a clone of the ticket's repository.
It needs ttt 3.18.0 or later; every action checks first and refuses on an older ttt with the upgrade command.

## The four actions

1. **`start`**: reads the ticket at its source with its latest handoff, then claims it with `ttt claim`. Pass `order: "auto"` (with `project` when needed) or an order id when the ticket rides a train batch. The result carries a todo seed: add it with your todo tool and replace the anchor placeholder with the check that proves the ticket done. `start` writes no todo itself.
2. **`pickup`**: read-only. Before starting a ticket someone else worked on, read its latest handoff and whether its `head` and `reviewedHead` are still `origin/<branch>`. When commits came after the reviewed head, the review no longer covers the branch: review again before merging. Pickup claims nothing; run `start` to claim.
3. **`handoff`**: when you stop before the ticket is done (end of session, another machine or person continues), leave a handoff. ttt verifies every value and builds the comment; the user sees it and it posts only when they confirm. Pass `release: true` when someone else should be able to claim next. Without a UI, the preview comes back and nothing posts: show it to the user.
4. **`close`**: after the work merged. See the closer rule below.

The usual order: `pickup` (when there is a handoff), `start`, work, then `handoff` or `close`.

## Evidence rules

- A handoff holds only what ttt verified: `head` is `origin/<branch>` after a fetch, `reviewedHead` and each test run's `sha` are that head or its ancestors, `pr` is an open pull request of the branch, `order` is a local order holding the ticket. Push the branch before the handoff.
- Pass only runs you ran and verdicts you received in this session, each with the commit it covered. What a transcript or an earlier session claimed stays out: the next session cannot check it.
- `next` is one line: the one next step. Each blocker is one line.
- A handoff with the same ticket, head, and next step posts once; a rerun posts nothing.
- A handoff block counts only when its comment's author is the block's `by`; ttt ignores any other, so a block someone pasted cannot steer the next session.

## The closer rule

- When the ticket rides a work order, the order's current writer closes it after the merge (`ttt order close`, through `close` with `mergedSha`); normally that is the integrator. A copy that handed the order off refuses and names who wrote last; the coordinator only confirms that the order closed the ticket.
- A ticket outside any order is closed by the main agent, with `close` and a completion `message` (and `mergedSha` to record the merge commit).
- The todo panel and the sb board never close tickets. Completing a todo leaves the ticket open.

## Refusals

- **The claim is refused** (another user holds the ticket In Progress, or the claim was contested): stop and tell the user who holds it. The ticket stays theirs until they release it; a retry, or a claim under another id form, is the same claim.
- **Claim or review is refused for missing labels** (a GitHub or GitLab repo without the In Progress or In Review label mapped): the message names the config key. Ask the user to name an existing label, or to create one; labels are the user's, and ttt creates none.
- **ttt is too old or missing**: give the user the upgrade command from the message (`npm i -g team-toon-tack@^3.18.0`) through your command hand-over tool, then try again.
- **No cycle data found**: run `ttt sync` after `ttt init`, before the first claim. `start` does not sync the workspace.
- **No ttt workspace**: the folder has no `.ttt`. Ask the user which source to set up; `ttt init --help` lists the flags.
- **A handoff value fails verification**: fix the cause (push the branch, use the sha origin holds, drop a test run on another branch) and call `handoff` again. A value changed only to pass the check would mislead the next session.
- **`close` refuses for a work order**: this copy does not write the order. Hand the merge commit to the order's writer, who closes the ticket with the rest of the batch.

## Without sb

The tool needs no subagent host and no `PI_SUBAGENT_*` variable. The sb board shows live presence derived from todos and never holds ticket content; the ticket and its handoff are the record.

## Tracker writes

Every claim, comment, and close goes through `team_work` and ttt, which checks the source first and reads its own writes back; `gh issue`, `glab issue`, and tracker APIs skip those checks.
A handoff posts only after the user saw and confirmed it.
