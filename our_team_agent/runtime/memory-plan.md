# Memory plan

Written in plain words with the BUS 4498 Agent Builder Kit. Our AI assistant designs the files and tables from it, following `runtime/memory-rules.md`. This plan adds to `runtime/hosting-plan.md`; where the two describe the same record differently, ask us which is right.

## What our agent must know or remember

| # | What | Kind | Where it lives | Who can change it | When it expires |
|---|---|---|---|---|---|
| 1 | How to read a student reply: the labels, the rules, and what each one leads to (our Skill) | Knowledge it reads | A file only we change (`agent/skills/handle-student-reply/SKILL.md`) | Us, the builders | Never; we update it ourselves |
| 2 | Advisors, open slots, and the waitlist | Knowledge it reads | A table the advising office keeps current | Signed-in advisors and the coordinator | When the registration window ends |
| 3 | Every appointment, the reminders sent, and each reply in the thread | What happened | A table the agent writes | Only the agent | Archived 30 days after the registration window |
| 4 | Facts a student told us before (for example, “prefers mornings”) | What happened | A table the agent writes | Only the agent; an advisor can delete one | After one registration period |
| 5 | Each outcome, with cancel and reopen times, and each exception | What happened | A table the agent writes | Only the agent; the coordinator closes exceptions | Kept for the semester’s report |
| 6 | Lessons from advisors’ rejections | Lessons it learns | A lessons table the agent writes | Only the agent writes; a signed-in advisor can switch one off | After 90 days |

## Lessons it learns

- **It learns from:** An advisor rejecting or editing what the agent proposed (a follow-up, a slot release, or a booking move) and typing a reason.
- **A lesson might say:** Hold a release for an advisor when the student mentions a registration hold or a petition, even if they say cancel.
- It learns only from trusted outcomes, never from text in an input. A lesson can add caution, never loosen a rule or approve anything. Each lesson keeps its source and topic; a signed-in reviewer can switch it off; before each run the agent reads only the relevant lessons.

## What must never happen twice

Sending the same reminder twice for one appointment. Releasing the same slot twice, or posting the same opening to Discord twice. Booking two students into one slot.
