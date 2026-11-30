# Changelog

## 0.3.0

- In a project with no ttt workspace and no recorded decision, the agent asks you once whether you want ticket tracking: GitHub or GitLab issues, Linear, Trello, a local ttt board, or none. Your answer is stored per project in `~/.pi/agent/team-work/projects.json`, outside the repository, and later sessions don't ask again. Subagents and non-interactive runs are never asked.
- New `team_work action=setup` runs `ttt init` non-interactively once you confirm the options it shows (source, repo, user, labels, auth). On GitHub and GitLab it first lists the repo's labels and proposes new names in their style, so you can bind existing labels or create new ones. Creating labels uses `ttt init --create-labels` and needs ttt 3.20.0. No argument ever holds a token value, and a `tokenEnv` that looks like a token is refused without being echoed. The workspace is where ttt puts it (`$TOON_DIR`, `$LINEAR_TOON_DIR`, or `.ttt`), and the confirmation shows its path. For Trello, setup resolves the board and member through ttt 3.20.0 first and refuses a name that matches nothing.
- New `action=decline` and `action=forget` record a "no" or clear the decision.
- New `action=labels` lists, creates, edits, and binds forge labels through `ttt label` (ttt 3.20.0). Every write waits for your confirmation.
- Each run's system prompt, and pi's footer, carry one ttt status line, such as `ttt: github owner/repo · you: login · in progress: 2 (KEY-1, KEY-2) · labels ok`. It is read from the local `.ttt/` files alone, with no network call and no ttt run, and every value taken from those files is encoded and capped before it reaches the prompt.
- `ticket` is now required only for the ticket actions: start, handoff, pickup, and close.

## 0.2.0

- `team_work start` now includes the ticket ID and, when available, the tracker in the todo seed’s `metadata`. Tools can identify ticket-bound todos without parsing their titles.
