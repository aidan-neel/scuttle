---
name: hill
description: Improve something round after round until it reaches a target, keeping only verified wins. The target can be a council score (every seat at 9/10), a measured number (p95 latency, memory, bundle size), both, or a set number of rounds. Takes a baseline, uses feedback from every council seat, delegates fixes, checks and re-scores each round, and reverts anything that doesn't help. Trigger only when the user runs /hill, $hill, or @hill (such as "/hill until council gets 9/10") or says "hillclimb". A request that says "council" without one of these starts the council skill.
---

# Hill

> This skill names tools generically. Map them with [the harness references](../go/references/harnesses/README.md).

Turn `/hill <spec>` into a mode, a focus, a stop predicate, and a round cap, then run [the Hillclimb playbook](../go/playbooks/hillclimb.md). It owns the loop, the decision log, and the keep, revert, and stop rules. [The Council playbook](../go/playbooks/council.md) owns how seats are picked, briefed, and verified.

## Parse the spec

| Spec | Mode | Focus | Stop predicate | Cap |
|---|---|---|---|---|
| `until council gets 9/10` | council-scored | overall quality | all 3 seats at 9 or more | 10 |
| `until UX gets 9/10 from council` | council-scored | UX | all 3 seats at 9 or more on UX | 10 |
| `until performance gets 9/10 from council` | hybrid | performance | all 3 seats at 9 or more on performance, judged from frozen benchmark results | 10 |
| `until p95 < 50ms` | metric-driven | p95 latency | p95 under 50 ms on the frozen harness | 10 |
| `p95 < 50ms and council 9/10, 6 rounds` | hybrid | p95 latency | both targets hold | 6 |
| `8 rounds` | from the conversation | from the conversation | 8 rounds run | 8 |

- **Mode.** A council score alone is `council-scored`. A number a command can measure is `metric-driven`. Both, or a council score on something measurable such as performance, memory, or bundle size, is `hybrid`.
- **Focus.** Score the dimension the user names (performance, design, architecture, or any other). With none named, score overall quality. Take the scope from the conversation: the current branch, PR, page, or feature.
- **Council target.** Three verified seats on three vendors each score the target or more. Never average scores. An unverified, substituted, or missing seat never counts, so an incomplete pass can't meet the target. A council goal with no number means 9/10. `council agrees` or `council is happy` is a council goal.
- **Metric target.** Name the metric, its direction, and the threshold. With a metric but no threshold, improve it until the cap or the playbook's stall rule.
- **Rounds.** A count beside a target is the cap. `At least N rounds` is a floor, which the playbook's stop rules honor. A bare count is both the floor and the cap. A bare count is `metric-driven` when the focus has a number worth measuring, otherwise `council-scored`.
- **Cap.** The user's count, otherwise **10 rounds**. `Don't stop` or `run until done` lifts the cap but not the stall rule. The baseline isn't a round, and a reverted round is. This replaces the Council playbook's 3-round cap. Each council-scored or hybrid round runs one fresh three-vendor pass.

State the parsed mode, focus, predicate, and cap in one line, then start. Ask the user only when neither the spec nor the conversation says what to improve.
