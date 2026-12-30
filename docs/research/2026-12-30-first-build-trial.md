# First trial: a coding agent with Nate, and one with plain Eve

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** Can a coding agent that has never seen Nate deliver two assistants with it, and how does that compare with building directly on Eve?

## Scope and method

Two fresh agents of the same model received the same written brief: a fictional bakery, a stock checker that can change prices, then a maintenance helper, with 12 access and recovery rules. One had only Nate's command, its help and the skill. The other had Eve 1.29.0 and its full documentation. Both used a fake shop system and a scripted model, and ran their result in Docker.

## Evidence

| | Nate | Plain Eve |
|---|---|---|
| First assistant running and checked | about 10 minutes, after removing a 1-minute wait | about 13 minutes |
| Second assistant | about 1 minute | about 2 minutes |
| Lines written by hand, first assistant | 53, plus edits to a 45-line generated file | 876 (609 of them the assistant itself) |
| Lines written by hand, second assistant | 41 | 550, mostly copied from the first |
| Late and missing counts | Left to the model's instructions, so not tested | **Worked out by code, and shown** |
| Lost reply is not sent again | Not shown by this agent; covered by Nate's own tests | Shown |
| Old conversation closed after access changes | Not shown by this agent; covered by Nate's own tests | Shown |

The agent using Nate reported 20 points of confusion. The important ones: it could not keep `cost` out of what can be sent, did not know how a website should call the assistant, could not read receipts from a deployed assistant, and `nate status` said "ok" when another program held the port.

### Second trial, after fixes

A third fresh agent repeated the job with the corrected tool and the new website guide. The first assistant took about 11.5 minutes, including an unmeasured wait while a defect it found was fixed. The second took about 1.5 minutes. This time it did show, against running containers, that a lost reply is not sent again (also after a restart), that an old conversation closes when access changes, and that revoking stops a waiting change. "Late", "missing is not zero" and "most urgent" were still untested, because Nate leaves them to the model.

It found two more defects, both fixed: a deployed assistant could not reach a system on the same machine, and packaging again cut a running container off from its access file. That second one refused everyone rather than letting anyone in.

## Limits

One plain Eve run and two Nate runs, so the times show direction and nothing more. The two runs shared a machine and collided once over a port. An earlier Nate run was stopped because of a bug in Nate and restarted; its time is not counted. Some times come from file dates. No real model, business system, customer or human engineer was involved. The Eve result was not reviewed for security. Both agents graded their own work.

## Conclusions

1. **Nate removes code, more than it removes time.** The clearest difference is what someone must read, review and maintain: tens of lines of plain files against hundreds of lines of access and recovery code per assistant.
2. **Plain Eve is a serious alternative.** A capable agent built all the safety rules in about 13 minutes. Nate's case rests on those rules being the same, tested and maintained in every project.
3. **Plain Eve did better on business rules.** Its agent worked out "late" and "not counted" in code. Nate leaves that to the model, which can get it wrong. This is the most important gap found.
4. The confusions were mostly missing documentation and were cheap to fix. Repeat the trial after the fixes, with a different coding agent and then with a person.

## Open decisions

Owner: should Nate let an engineer or expert state simple business rules, such as a cutoff time or a list of expected sites, that code applies before the model sees the data? Recommend yes, as the next feature.

## Status of this document

Trial record. It supports continuing the build. It does not support a claim that Nate is faster.
