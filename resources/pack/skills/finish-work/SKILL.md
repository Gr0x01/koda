---
name: finish-work
description: Close material work after files or a user-visible artifact changed. Use before delivery to choose proportional verification, cleanup, Git closure, and a truthful recap. Skip for pure conversation, read-only inspection, trivial mechanical edits, or when there is nothing inspectable yet.
user-invocable: false
---

# Finish Work

Finish everything the user asked for and prove that it works. Leave the surrounding worktree alone.

1. **Check that everything asked for is there.** Compare the result with the request part by part and finish whatever is missing. Separate task-owned changes from work that was already there. If the turn made no material artifact, stop; this playbook has nothing to do.
2. **Prove it by running it.** Code that looks right is not proof. Run each check that exercises what changed, and skip a check because it is irrelevant, never because it is slow or tedious:
   - **Tests:** the ones that cover the change, and the wider suite when shared code moved.
   - **Build and type-check:** whenever the project has them and code changed.
   - **A page or UI:** open it and use the behavior the user asked for. Load `browser-verify` when that takes clicking, typing, or navigation. Start the dev server through Koda's Preview, never as a long-lived Bash process, and never hand the user a raw localhost URL.
   - **A script, command, or data job:** run it on realistic input and read the output.

   When a check fails, fix the cause and rerun the checks that fix affects. If a failure looks unrelated or flaky, retry it once; if it repeats, report it separately. If something cannot be run here, say so and tell the user exactly what to click or run.
3. **Spend at most one review pass.** When the ambient review route is present, skip fresh review for trivial, mechanical, or low-risk work. For a non-trivial bounded change or an inspectable artifact with a real bar, invoke `review-work` once and choose its one matching lane. A finding may lead to an in-scope repair and targeted verification, never another reviewer or a restarted review stack. Authentication, remote trust, encryption, destructive or data-loss paths, migrations, and concurrency/lifecycle ownership still earn one ordinary internal pass. Deep Review is a separate, explicit user-invoked workflow and is never automatic finishing debt.
4. **Leave only intentional state.** Remove task scratch files, dead alternatives, debug output, and half-finished paths. Name any deliberate gap in one plain line.
5. **Present the primary result.** Show the result the way the user will meet it. When it is visual,
   a page, an app, a game, or a mock, put it in Preview after the last relevant change:
   `mcp__koda_broker__preview` for a project with a dev server, `mcp__koda_broker__preview_file` for an
   HTML page. Otherwise, when a material file is the best inspectable artifact, call
   `mcp__koda_broker__present_file` once. Let Markdown open as a document; name a line and column for
   source when that is the useful landing point. This is the visible handoff, not a substitute for
   verification. In the final reply, link the real local file as well so the route remains in the
   conversation.
6. **Keep the project guide true.** If the work changed something the project's guidance file (`AGENTS.md`/`CLAUDE.md`) asserts — a decision, a constraint, what exists, where things live — update that file now, as part of the close. A guide describing yesterday's reality misleads every later session, and nobody else will notice it drifted. If nothing it asserts changed, move on.
7. **Close versioned work.** If this was code in an existing Git repository, return to `git-work`, commit only task-owned changes, and land them in the user's project, unless the user explicitly stood that down.
8. **Recap truthfully, in a few lines.** What changed, where the user will see it, what the check proved, and anything you changed beyond the ask — a line each at most, and only the lines that are true and not already visible on their screen. Distinguish task closure from aggregate worktree cleanliness. The recap carries what the user cannot see for themselves; it is not a report proving the work happened, and padding it into one is the failure here.

Do not invent a review finding, a passing check, or a clean state. A short honest limitation is better than a false completion claim.
