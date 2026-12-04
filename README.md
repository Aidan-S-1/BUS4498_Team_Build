# About the Agentic System

**BUS 4498 Team Build**

> **Problem to be solved**: Orfalea College of Business advising appointments go unused at a high rate during the registration window. Students book a slot weeks in advance, forget about it, and never cancel. The advisor sits idle while other students are told nothing is open for two weeks. Our rough baseline is a 25% no-show rate on advising appointments in the month surrounding registration, and almost none of those abandoned slots get released back to the booking queue.

## Team Charter

### Team Name

Team Orfalea Advising

### Team Members

- Aidan Sheehan
- Tyler Marini

### System Name

SlotSaver

### System Goal

- **Beneficiary**: Orfalea undergraduates who need an advising appointment before their registration date, and the advisors whose booked hours currently go unused.
- **Outcome**: Booked advising slots are either attended or released early enough that another student can claim them.
- **Measure**: Raise the attend-to-booking rate from a baseline of 75% to a target of 90%. Reopen at least 80% of cancelled slots to public booking within one hour of cancellation.
- **Boundary**: Covers undergraduate Orfalea advising appointments booked through the existing scheduling system during the four weeks around each registration period. The agent sends reminders, processes confirmations and cancellations, and reopens slots. It does not reschedule a student without their confirmation, and it does not advise on course selection.

### Who Is Better Off When This Works?

Orfalea students who currently cannot find an advising appointment before registration opens are better off, because abandoned slots get reopened fast enough for someone else to claim them.

---

# The App

**Live app:** https://aidan-s-1.github.io/BUS4498_Team_Build/ · **How to test:** [HANDOFF.md](HANDOFF.md) · **Deploy:** [DEPLOY.md](DEPLOY.md)

| Piece | Where |
|---|---|
| Frontend (single page) | `index.html`, `config.js` (GitHub Pages) |
| Agent backend | `supabase/functions/agent/index.ts` (Supabase Edge Function) |
| Database + demo data | `supabase/migrations/001_slotsaver.sql` (Supabase Postgres) |
| Skill (used on every reply) | `agent/skills/handle-student-reply/SKILL.md` |
| External tool | Discord webhook → the waitlist channel |
| Test inputs | `test-data/` |
| Original design (Milestone 1) | `our_team_agent/agent/` (workflow + T1–T10 specs) |

**How the design maps to the code**
- **T1–T3:** the reminder scan is a fixed rule. It finds bookings in the next 48 hours and emails a reminder. A missing email goes to T10.
- **T4–T5:** the agent loads the Skill, re-reads the whole email thread (memory within a session), and reads the facts it saved about the student before (memory across sessions). It returns one label, a reason, and a proposed next step. Link clicks and one-word answers skip the AI (fast path).
- **T9:** the advisor queue is the human checkpoint. Anything that contacts a student, releases a slot, or moves a booking waits for an advisor to approve, edit, or reject it. If nobody decides, the booking is held.
- **T6–T7:** an approved release reopens the slot and posts to the waitlist's Discord channel.
- **T8:** every result is written to Outcomes, with cancel and reopen times.
- **T10:** tool failures, missing data, injection attempts, and wrong-sender replies go to Exceptions.

Secrets (Claude API key, Discord webhook) are stored in Supabase Edge Function Secrets, never in this repo. Every table has Row Level Security on, so the browser can only reach data through the agent function.
