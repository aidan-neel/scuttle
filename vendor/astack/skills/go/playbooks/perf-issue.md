### Perf issue

**You own the measurement story. Plan, review, verify the numbers.** Tie every fix to a measurement. Don't read source instead of measuring.

1. Settle the checkout before any code change: a branch or a worktree off trunk, with no unrelated changes, per **Opening a PR** step 1.
2. Capture a baseline trace on the matching surface through the **control-ui** or **control-cli** skill. Vet the baseline, and each later number, with the **benchmark-checklist** skill and the **principle-explain-the-number** skill.
3. Trace the code to ground hypotheses. Don't claim a perf ceiling without running it first.
   Try the performance mantras in order, cheapest first:
   1. Don't do it. Stop work whose result nothing uses rather than cheapening it.
   2. Do it, but don't do it again.
   3. Do it less.
   4. Do it later.
   5. Do it when they're not looking.
   6. Do it concurrently.
   7. Do it cheaper.

   When an earlier mantra meets the target, stop.
4. Plan the fix from the trace. If it crosses a function boundary, run the **architect** skill first. Delegate implementation to a `go-worker` subagent on `medium`, or one per disjoint area in the same turn, each owning its own files or worktree. Measure one at a time so runs don't disturb each other. Review each diff. Capture a post-fix trace. Verify each attempt before trying the next, per the **principle-sequence-verifiable-units** skill.
5. Parse and compare the artifacts (JSON to sqlite, diff). "Inconclusive" or wrong-surface is not a pass. Flag it.
6. Cite the measurement in the PR.
7. Run **Opening a PR**.

For sustained improvement against a metric rather than a one-off fix, use the Hillclimb playbook (`playbooks/hillclimb.md`).

**Reply:** baseline number, post-fix number, delta, artifact path.
