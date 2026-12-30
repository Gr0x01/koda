---
name: git-work
description: Manage repository fit and closure for a task that will change files. Use before the first code write in a Git project, when branching or worktrees matter, when committing task-owned changes, or when merging completed work. Do not use for read-only code discussion or a document-only task unless Git operations are actually needed.
user-invocable: false
---

# Git Work

Keep the task's changes isolated, recoverable, and attributable without sweeping up work that was already there.

A Koda session's working directory identifies the checkout for its files. Project-wide records may
live elsewhere. Use the checkout assigned to the session when inspecting changes or reporting a diff.

## Fit the work before editing

1. Inspect the current branch, status, remotes, and worktrees. Read any project-specific repository map before branch, push, publish, or release work.
2. Continue in the current branch/worktree when it already belongs to this workstream. For materially different work, create a short human-named topic branch from the repository's main branch before the first substantive edit.
3. Use a separate worktree when the current checkout belongs to another topic or may be in use, including when another session is working in it. Make it with `git worktree add` from this repository, never with `git clone` or a copy of the folder: a copy is its own repository, so its branches and saved versions stay out of the project's Versions and off its remote until someone remembers to pull them back, and work stranded there is lost with the folder. If a project note prescribes clones, say so once and follow the note. Unclear ownership is answered by isolating, not by stopping: open the worktree and keep going. Ask once only about the step that still touches shared state, such as a merge or a file both sessions own, and do the isolated work first so the question arrives with the rest of the task already done.
4. Never run destructive Git without explicit approval: no force-push, hard reset, history rewrite, tag deletion, or force-deletion of unmerged work.

## Close only this task

- After proportional verification and review, commit every task-owned change in one or more clear logical commits. An explicit user request not to commit overrides this.
- Never include pre-existing or unrelated changes. Prefer path-scoped commits and inspect the staged diff before committing.
- If the repository is absent, do not initialize one automatically. For work the user would hate to lose, offer a permanent snapshot in their terms.
- **Land finished work in the user's project.** Once the work is complete and its checks pass, merge it into the branch the project folder is on, without asking, and confirm the folder now has it. "Fixed" means the user sees the fix when they open the project. Leave any uncommitted work there exactly as it was.
- **Ask before landing only when the change is big or risky:** a new feature or redesign the user has not seen, anything that deletes or migrates data, sign-in, payments, or security, a check that failed or could not run, a conflict with other work in the folder, or a project guide that requires approval. Ask one plain question and say that the change is not in their project yet, without branch vocabulary.
- The user decides when to push, publish, discard, or spend credentials. Landing work in the project folder is not permission for any of those, though a project guide may grant it.
- If a side branch is merged back, remove its fully merged worktree and safely delete the branch with `git branch -d`. If safe deletion refuses, stop: unmerged work remains. Remove only worktrees and branches this task created; another session's are still in use until that session says otherwise.
- When landing waits on the user's answer, or immediately after a merge completes, return the checkout to the repository's main branch and say plainly where the work is waiting. The branch keeps the work; the resting checkout goes back to where the user expects it. A task that is still mid-work stays where it is. Never let a finished or parked task leave the working checkout resting on a branch it created.
- Re-check status at the end and report the task's state truthfully. "This task is committed" is not the same claim as "the whole worktree is clean."
