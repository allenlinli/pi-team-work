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
Creating labels at setup, setting up Trello, and the `labels` action need ttt 3.20.0 or later; everything else works with 3.18.0.

## Setting up a project

You don't have to run `ttt init` yourself.
In a project with no ttt workspace and no recorded decision, the agent asks you once, with its question tool, whether you want ticket tracking:

- an external tracker: GitHub or GitLab issues of this repo's remote, Linear, or Trello;
- a local ttt board, the suggested minimum even when you work alone: no account, and the tickets stay in `.ttt/local`;
- no.

Your answer is stored, and no later session asks again.
The record is kept per project in `~/.pi/agent/team-work/projects.json` (under `$PI_CODING_AGENT_DIR` when that is set). The file is mode 0600, outside the repository, so a "no" leaves nothing in your repo.
Subfolders of a clone, and worktrees that git registered for it, share the main checkout's decision. The checkout is the folder that physically holds `.git` above the session folder. setup checks the worktree registration both ways, and a checkout it can't verify keeps its own decision. When git reports another top folder (through `core.worktree`, for example), setup refuses.
A folder that already holds a valid `.ttt/` counts as set up, with or without a record. With ttt 3.21 that includes a clone whose `.ttt/` holds only a shared `project.toon`.
To change your mind, run setup again, or call `forget` to clear the decision.

Setup runs `ttt init` non-interactively in the checkout's top folder.
It writes the workspace where ttt would put it: `$TOON_DIR` or `$LINEAR_TOON_DIR` when set, resolved against the session folder, otherwise `.ttt` in the checkout. The confirmation shows this absolute path. The overwrite check, the run, the record, the status line, and every later ttt call all use it.
Before it runs, a dialog shows you every option: source, repo, user, labels, and auth mode.
setup reads what the installed ttt supports from `ttt --version`, which every release answers before it takes a lock, loads `.env`, or prepares Linear OAuth. Before your confirmation, the only other runs are `ttt config paths` (3.21 and later, offline), the forge's label list, and Trello's read-only resolve.
Each value is trimmed, then checked. A value that starts with `-` or holds a control character is refused, and none is echoed. ttt (and gh or glab) get each value as a single `--flag=value` argument, so no value can turn into a flag of its own.
It runs only if you confirm. Without a UI, you get the preview and nothing runs.
With ttt 3.21 or later, the dialog also shows where your personal settings go (the user config folder, such as `~/.config/ttt/projects/<hash>/`) and whether the project settings are shared. Sharing writes `.ttt/project.toon` for the team to commit. It is off unless you ask for it (`shareProject: true`), and setup always passes `--share-project` or `--no-share-project` explicitly. A project that is already shared stays shared: ttt can't unshare it, so setup refuses `shareProject: false` there.

In a clone whose team already shared `.ttt/project.toon`, the agent offers only your personal setup, not the full one: the source, target, and labels are the team's. setup then takes no source or labels and runs ttt's personal init with your user and auth (the same `tokenEnv` checks), plus the shared target so ttt can pin it as confirmed by you. It passes no label, key, or share flag. Before it runs, the dialog shows the shared target and the host your credentials will go to once you confirm it. A `project.toon` that ttt would reject is refused. Trello needs `user`, the member, which ttt matches exactly or refuses. A shared Linear team or Trello board needs ttt 3.21.1 or later, because 3.21.0 doesn't check them against the target you confirmed; a GitHub or GitLab target needs 3.21.0. The same 3.21.1 floor applies when you set `shareProject: true` on a Linear or Trello setup, since a `project.toon` that appears before the run turns it into a personal init. Such a Linear setup also needs `team`, shown in the confirmation, so ttt has a team to check.
setup reads `.ttt/project.toon` once, and that one reading decides between personal-only setup and the share choice. Just before ttt runs, setup reads the file again. If it appeared, changed, or went away while you were confirming, nothing runs and setup asks you to run it again.
No argument ever holds a token: token auth takes the name of the variable, and Linear and Trello keys come from the environment.
The variable name is checked as strictly as ttt checks it, and it must be a variable that is set in pi's environment. Input that equals a credential variable's value is refused. No refusal repeats the input; each lists the token variables already set, by name only.
For Trello you name the board and the member. Before the confirmation, setup resolves both through ttt (`ttt init --resolve`) and shows their ids. A name that matches nothing is refused; setup never falls back to the first board or member. init then runs with the confirmed ids (`--team-id`, `--user-id`), so renaming a board after you confirm can't change which one is set up.
After `ttt init`, setup asks ttt where the files ended up and checks that git ignores every one inside the checkout: personal settings, any `.env`, the cache, and the cycle, plus `.ttt/project.toon` unless the project is shared. A shared `project.toon` may be committed. The record keeps the workspace folder and, with ttt 3.21, the personal folder.

On GitHub and GitLab, claim and review need an In Progress label and an In Review label.
The first setup call runs nothing. It lists the repo's existing labels, and the agent proposes new names, and colors if useful, that match how the repo already names its labels, such as `status: in progress` next to `type: bug`.
For each status, you choose to bind an existing label or create the proposed one, and you can edit its name.
Creating labels goes through `ttt init --create-labels`; the package never creates a label itself.

## The status line

Before each run, the system prompt gets one ttt status line, which also shows in pi's footer:

```text
ttt: github wayne930242/skald · you: wayne930242 · in progress: 2 (SKALD-29, SKALD-30) · labels ok
ttt: local board MP · you: weihung · in progress: none
ttt: not set up (declined 2026-11-30)
ttt: undecided
```

The line is built from local files and the decision record alone, with no network call. With ttt 3.21 the files are split: `.ttt/project.toon` (when shared), `cache.toon`, and `cycle.toon` stay in the repo, and your `config.toon` and `local.toon` live in the user config folder. The package learns where they are from `ttt config paths --json`, which reads only local files, and asks it only when `ttt --version` reports 3.21 or later. It runs the two once per folder, never every turn. It runs them again only when one of these changes: the workspace, the ttt binary (another file, or the same one upgraded), `TOON_DIR`, `TTT_CONFIG_HOME`, or which layout-deciding files exist in `.ttt` or in your personal folder. A setup that ran also clears what it remembered. A folder without `.ttt` never runs ttt for its status. An older ttt, or a workspace still in the legacy layout, is read straight from `.ttt/`.
A shared project read with its personal config missing shows `you: not set up (run ttt init)`. pi updates the prompt only when the line changes.
Subagents get no status line and are never asked. Non-interactive runs get the line but never the question.

## Actions

| Action | What it does | What it never does |
| --- | --- | --- |
| `start` | Reads the ticket at its source with its latest handoff, then claims it with `ttt claim` (optionally into a work order). Returns a todo seed for the agent to add. | Writes a todo, or retries a refused claim. |
| `handoff` | Has ttt build and verify the handoff comment, shows it to you, and posts it when you confirm. | Posts without your yes. Without a UI it returns the preview and posts nothing. |
| `pickup` | Reads the latest handoff, fetches its branch, and says whether the handoff's head and reviewed head are still `origin/<branch>`, or how many commits came after. | Claims, comments, or writes to the tracker. |
| `close` | A ticket in a local work order closes with `ttt order close --merged <sha>`, only from the copy that writes the order. A standalone ticket closes with `ttt done -m <message>`. | Closes an order's ticket from a copy that handed the order off. |
| `setup` | Sets the project up for the source you chose with `ttt init`, after you confirm the options, and records the decision. On a forge, the first call lists the repo's labels for you to bind or create. | Runs without your yes, creates labels itself, or takes a token value. |
| `decline` | Records that this project wants no ticket tracking. | Removes an existing `.ttt`. |
| `forget` | Clears the project's decision, so the next session asks again. | Touches `.ttt`. |
| `labels` | Lists the workspace's forge labels, or creates, edits, or binds one (`ttt label`). | Writes without your yes. |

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

- The package registers one tool and one event handler, `before_agent_start`. The handler reads local files and git, and never runs ttt or writes anything, so a todo replay, a compaction, or a session event cannot post anything.
- `handoff` is the only action that writes a comment, and only after `ctx.ui.confirm` returned yes in the same call. `setup` and the `labels` writes also run only after a yes in the same call.
- Every tracker write goes through ttt; the package calls no GitHub, GitLab, Linear, or Trello API. Its other commands only read: `git fetch` of one branch in `pickup`, and `gh label list` or `glab label list` when setup shows a repo's labels before any workspace exists.
- It needs neither the sb subagent host nor any `PI_SUBAGENT_*` variable.
- Each session checks `ttt capabilities --toon` once per workspace and refuses an older ttt, naming the version it needs and the upgrade command.

## Settings

- `TTT_BIN`: the ttt binary to run; default `ttt` on `PATH`.
- `PI_CODING_AGENT_DIR`: where the decision record lives (`team-work/projects.json`); default `~/.pi/agent`.

The `team-work` skill that ships with the package tells the agent when to use each action, what evidence a handoff may hold, and what to do on each refusal.

## License

MIT
