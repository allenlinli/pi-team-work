# pi-team-work

[繁體中文](README.zh-TW.md)

Pick up a ticket on another machine where the last session left it.
pi-team-work gives your [pi](https://pi.dev) agent one tool, `team_work`, that starts, hands off, picks up, and closes tracker tickets through [ttt (team-toon-tack)](https://github.com/wayne930242/team-toon-tack).
The ticket keeps the record: who holds it, and a handoff comment with the pushed head, the review, the test runs, the blockers, and the next step.
A fresh session needs only the ticket and a clone, not the first session's `.ttt` cache, transcript, or subagent board.

```bash
npm i -g team-toon-tack@^3.18.0   # ttt 3.18.0 or later
pi install npm:pi-team-work
```

It works with every source ttt supports: GitHub and GitLab issues, Linear, Trello, and ttt's local board.
Run pi in a folder that holds a ttt workspace (`ttt init`), inside a clone of the ticket's repository. Run `ttt sync` after `ttt init` so the workspace has cycle data before the first claim.

## Actions

| Action | What it does | What it never does |
| --- | --- | --- |
| `start` | Reads the ticket at its source with its latest handoff, then claims it with `ttt claim` (optionally into a work order). Returns a todo seed for the agent to add. | Writes a todo, or retries a refused claim. |
| `handoff` | Has ttt build and verify the handoff comment, shows it to you, and posts it when you confirm. | Posts without your yes. Without a UI it returns the preview and posts nothing. |
| `pickup` | Reads the latest handoff, fetches its branch, and says whether the handoff's head and reviewed head are still `origin/<branch>`, or how many commits came after. | Claims, comments, or writes to the tracker. |
| `close` | A ticket in a local work order closes with `ttt order close --merged <sha>`, only from the copy that writes the order. A standalone ticket closes with `ttt done -m <message>`. | Closes an order's ticket from a copy that handed the order off. |

When creating a todo from `start`, pass the seed’s `metadata` unchanged to `todo create`. `metadata.ticket` marks a ticket-bound todo and holds the exact ID returned by ttt. If ttt identifies the tracker, `metadata.ticketSource` names it. The subject is for display; its format is not a contract.

## The handoff

When the agent stops before a ticket is done, it calls `handoff` with what it verified this session:

~~~text
 Post this handoff to SKALD-42?

 Handoff of SKALD-42 by wayne930242 (feat/skald-42 @ 2b3c4d5e6f70)

 Next: Merge once the pull request is approved
 Blockers: none

 ```toon ttt-handoff
 ticket: SKALD-42
 by: wayne930242
 branch: feat/skald-42
 head: 2b3c4d5e...
 reviewed_head: 2b3c4d5e...
 review: P0/P1=0
 tests[1]{command,sha,result}:
   bun test tests/unit/lib,2b3c4d5e...,pass
 next: Merge once the pull request is approved
 ```
~~~

ttt checks every value before you see it: the head is `origin/<branch>` after a fetch, the reviewed head and each test run are on that head or before it, the pull request is open on that branch, and the work order holds the ticket.
A value that fails is refused, not posted as "reported".
What posts is exactly what you saw: ttt refuses a post whose comment differs from the preview.
The same ticket, head, and next step post once.
With `release: true`, your assignment and the In Progress label come off before the post, so someone else can claim.

The next session trusts a handoff block only when its comment's author is the block's `by`, so a block someone pasted into a comment is ignored.

## Who closes a ticket

- A ticket in a work order (a train batch) is closed by the order's current writer after the merge, normally the integrator.
- A standalone ticket is closed by the main agent.
- The todo panel and the subagent board never close tickets.

## Safety by construction

- The package registers one tool and no event handler, so a todo replay, a compaction, or a session event cannot post anything.
- `handoff` is the only action that writes a comment, and only after `ctx.ui.confirm` returned yes in the same call.
- Every tracker read and write goes through ttt; the package calls no GitHub, GitLab, Linear, or Trello API. Its only other command is `git fetch` of one branch in `pickup`.
- It needs neither the sb subagent host nor any `PI_SUBAGENT_*` variable.
- Each session checks `ttt capabilities --toon` once per workspace and refuses an older ttt, naming the version it needs and the upgrade command.

## Settings

- `TTT_BIN`: the ttt binary to run; default `ttt` on `PATH`.

The `team-work` skill that ships with the package tells the agent when to use each action, what evidence a handoff may hold, and what to do on each refusal.

## License

MIT
