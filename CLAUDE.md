# Project instructions

## Git worktrees

- Create every git worktree under `.worktrees/` in this repo (already git-ignored): `git worktree add .worktrees/<task> -b <branch> <base>`.
- Never create worktrees under `.claude/worktrees/` or outside the repo.
- For subagents, create the worktree yourself in `.worktrees/<task>` and dispatch the Agent without `isolation: "worktree"` (that option writes to `.claude/worktrees/`). Tell the subagent to work only in that path.
- Right after creating a worktree, run `npm ci` inside it (also runs `wxt prepare`). Never symlink or reuse the main checkout's `node_modules`: Vite/WXT resolve the symlink's real path, land outside the worktree root and break. Copy `.env.local` in too if the task needs it. Brief subagents to do the same.
- Remove the worktree and its branch after merging: `git worktree remove .worktrees/<task> && git branch -D <branch>`.

## Docs

- `docs/` holds only `branding.md` and three folders: `prds/` (what the product does), `hlds/` (how it is built), `llds/` (what to know before changing the code). Read the HLD or LLD before editing code. One is optional: HLD or LLD. Depending on the size of the feature, it can be multiple HLDs or none, multiple LLDs or none, but at least one document where technical decisions are described and reviewed before implementation.
- Each folder starts with `2026-12-16-initial.md`. A new feature adds its own file, `YYYY-MM-DD-<feature>.md`, to the folders it affects; it does not rewrite the initial one.
- Docs describe the current state only: no history, no changelog, no migration notes, no "was/used to".
- No plans, specs or task reports are kept in the repo. Working files of that kind are removed before the branch is merged.
- Code comments cite `HLD §n` of the initial HLD; keep its section numbers stable.
