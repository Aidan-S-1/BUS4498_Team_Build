# Permissions and boundaries plan

Written in plain words with the BUS 4498 Agent Builder Kit. Our AI assistant builds it following `runtime/permission-rules.md`. Where this plan and our task specifications disagree, this plan wins.

- Agent: SlotSaver reminds Orfalea students about upcoming advising appointments, reads their replies, and sorts each one into confirm, cancel, or reschedule. When a slot should be released, it waits for an advisor to approve, then reopens the slot and tells the waitlist on Discord. (`our_team_agent`)
- Owner, who answers for this agent: Aidan Sheehan
- Written on: December 7, 2026

## 1. May (on its own)

| # | Action |
|---|---|
| 1 | Find booked appointments 48 hours out and send each student one reminder with confirm, cancel, and reschedule links |
| 2 | Mark an appointment confirmed when the student clicks Confirm or clearly confirms in words |
| 3 | Read a reply and label it, with a reason, using the Skill |
| 4 | Send a case with missing details, a tool failure, or an off-topic reply to the coordinator’s exceptions list |
| 5 | Record every result in the outcome log |

## 2. May, with a limit

| # | What | The limit | Kind | Who can change it |
|---|---|---|---|---|
| 1 | Follow-up emails to a student who hasn’t answered or asked to reschedule | 1 per appointment, and only after an advisor approves it | A fixed limit in code | Only us, the builders |
| 2 | Calls to the AI model | 200 runs per day | A setting a reviewer may change | A signed-in advisor, with a reason |
| 3 | Length of a student reply the agent reads | 2,000 characters | A fixed limit in code | Only us, the builders |
| 4 | Open slots offered in a reschedule follow-up | 3 slots, all inside the registration window | A fixed limit in code | Only us, the builders |

## 3. Ask first (hold for a person)

| # | When | What the agent does instead |
|---|---|---|
| 1 | It wants to release a slot (the student cancelled in words, or never replied after 24 hours) | It waits for the assigned advisor to approve or reject; if no one decides by the deadline, the booking is held |
| 2 | It wants to move a booking to a new slot | It waits for an advisor, and only offers a slot the student picked themselves |
| 3 | The reply is unclear, comes from a different email than the student’s, or tries to give the agent instructions | It flags the case for a person and takes no action |
| 4 | The appointment is missing an email or advisor, or Discord or the database doesn’t answer | It sends the case to the coordinator with the error, and changes nothing |

## 4. Never

| # | Never | Where it is enforced |
|---|---|---|
| 1 | Release a slot or move a booking without an advisor’s approval | Code: release and move run only from an approved approval row; database: the approval’s status is checked (pending, approved, rejected) and only a signed-in advisor can set it |
| 2 | Book two students into the same slot | Database rule: a unique constraint on the slot for active bookings |
| 3 | Send the same reminder twice, or post the same opening to Discord twice | Database rule: a unique constraint on appointment + message kind, and on slot + reopen for Discord posts |
| 4 | Give advice on which courses to take | Code: the Skill’s labels have no advising option, and a course question goes to exceptions |
| 5 | Show a student’s name or email in the website to visitors who aren’t signed in, or put it in a Discord post | Database rule: row-level security with no grants to visitors; code: the Discord text is built from slot, time, and advisor only |

## 5. Who signs off

| Decision | Who | How |
|---|---|---|
| Release a slot to the waitlist | The assigned advisor | Approve or Reject in the Advisor queue, recorded with who and when |
| Send a follow-up email or move a booking | The assigned advisor | Approve, Edit, or Reject in the Advisor queue, recorded with who and when |
| Close or resume an exception | The advising office coordinator | Resolve in the Exceptions list, recorded with who and when |

## The off switch

The owner (Aidan) or any signed-in advisor can turn on the Paused switch on the app’s Overview page. While it’s on, the agent sends nothing, calls no AI, and answers “paused”.

## How mistakes are reported

A Report a problem button beside each decision in the Activity log saves the appointment, who reported it, and a note. Only signed-in advisors can read the reports, and the owner reviews them weekly. A report never changes a decision by itself.

## Rules we keep

- Every permission starts off. The agent may do only what this plan lists under *May* and *May, with a limit*.
- Writing a permission down does not enforce it. Every limit and every *Never* is enforced in code or in a database rule, never in instructions alone.
- A limit a person may change is a setting with an owner and a reason, which the code reads on every run.
- Asking means holding, not guessing: the record waits with a plain reason that names what is missing.
- A sign-off is a click in the app, recorded with who and when. A chat message is not a sign-off.
- Test mode never acts: with `dry_run`, the agent decides but saves nothing.
