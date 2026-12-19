
## The objection, and why it is wrong

Writing an incident report when nobody else will read it feels like paperwork for its own sake. You know what broke. You fixed it. Why write it down?

Because you do not know what broke, you know what you concluded at two in the morning while you were tired and wanted it to be over. Those are different things, and the distance between them is where the next outage lives.

The second reason is memory. Six months from now the same symptom appears and you will half remember something similar. Half remembering is worse than not remembering, because it sends you down the path that worked last time on a problem that only looks the same. A written record turns half memory into a lookup.

The third reason is that writing forces sequencing. Reconstructing a timeline in order surfaces gaps you did not notice while you were inside it: the twenty minutes you spent on the wrong subsystem, the alert that fired before you noticed, the fix you applied without knowing why it worked.

## Blameless still applies when you are the only name

"Blameless" sounds like a policy for protecting other people's feelings. It is not. It is an epistemics rule.

The moment a writeup identifies a person as the cause, the analysis stops. "I made a mistake" is not a finding, it is a full stop. The useful question is why the mistake was available: why the system let a single command with no confirmation delete production data, why the config with a typo passed validation, why nothing caught it for four hours.

When you are the only operator, blaming yourself is easy and comfortable, and it is exactly as useless as blaming a colleague. The discipline is the same: every time you write "I forgot" or "I should have been more careful", treat it as an unfinished sentence. Finish it with what would have made forgetting harmless.

## The timeline is the artifact

Everything else in a postmortem is opinion. The timeline is evidence, and you write it first, from logs and command history rather than from memory.

```bash
# Reconstruct what you actually ran, with timestamps
HISTTIMEFORMAT="%F %T " history | tail -100

# What the machine thought was happening
journalctl --since "<incident start>" --until "<incident end>" -p warning

# When did monitoring first know
# (pull the alert firing time from your alerting system, not your memory)
```

Two columns: what the system did, and what you did. Absolute timestamps, not relative. Include the boring rows, especially the gaps, because a forty minute gap between the first alert and the first human action is itself a finding about how alerts reach you.

Mark three moments explicitly: when it started, when someone knew, and when it was resolved. Time to detection and time to recovery are the two numbers worth tracking across incidents, and they point at different fixes. Slow detection is a monitoring problem. Slow recovery is a runbook or tooling problem.

## A template

```text
## INC-<date>: <Service> <failed or degraded> for <duration>

**Impact.** Who or what was affected, from when to when, and what kept
working. Data loss, if any.
Detection: how long after onset, and by what (an alert, or a person
noticing).

### Timeline
| Time   | System | You |
| ------ | ------ | --- |
| <time> | What the system did | |
| <time> | | What you noticed or did |
| <time> | | What you tried next |
| <time> | Service restored | The fix you applied |

### What happened
The trigger, the mechanism, and why nothing caught it sooner.

### Contributing factors
- Missing validation or review before the change.
- Missing alerting on the failure mode.
- Single points of failure.
- Change made without a rollback plan.

### What to change
| Action | Type | By |
| ------ | ---- | -- |
| A small, specific action | prevent | <date> |
| A small, specific action | detect | <date> |
| A small, specific action | mitigate | <date> |

### What went right
What worked, such as a clean revert because the config was in version
control.
```

The "what went right" section is not decoration. If you only ever record failures, you stop noticing which of your habits are load bearing, and eventually you drop one.

## Action items are where postmortems die

Almost every postmortem ends with a list of ambitious improvements that never happen. The pattern is predictable: the items are too large, they have no date, and there is no mechanism to revisit them.

Three rules fix most of it.

**Classify each item as prevent, detect, or mitigate.** A list that is all prevention means you believe you can eliminate failure, which you cannot. Detection and mitigation items are usually smaller and pay off across incidents you have not had yet.

**Make each item small enough to do in one sitting.** "Improve monitoring" never happens. "Add an alert on container restart count" happens on Tuesday.

**Give it a date and put it somewhere you will see it.** An action item that lives only in the postmortem document is a wish.

Then reread your old postmortems on a schedule. Quarterly is enough. What you are looking for is repetition: the same contributing factor showing up in three writeups is a much stronger signal than it was in any one of them, and it usually points at something structural you have been routing around instead of fixing.

That is the real payoff of doing this alone. Nobody is going to notice the pattern across your incidents for you. The document is the only thing standing between you and solving the same problem four times.

## References

- https://sre.google/sre-book/postmortem-culture/
- https://csrc.nist.gov/pubs/sp/800/61/r2/final
- https://en.wikipedia.org/wiki/Root_cause_analysis
- https://en.wikipedia.org/wiki/Five_whys
- https://en.wikipedia.org/wiki/Just_culture
- https://man7.org/linux/man-pages/man1/journalctl.1.html
