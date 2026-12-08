# Hosting plan

Written in plain words with the BUS 4498 Agent Builder Kit. Our AI assistant turns it into a GitHub Pages website and a Supabase backend, following `runtime/hosting-rules.md`. Where this plan and our task specifications disagree, this plan wins.

## Our project

- GitHub repository: https://github.com/Aidan-S-1/BUS4498_Team_Build
- Our agent’s folder: `our_team_agent` (our plans are in `our_team_agent/runtime/`)
- Supabase project: https://auwmstypesxgmzlssfna.supabase.co
- Owner of the repository and the Supabase project: Aidan Sheehan
- Teammate: Tyler Marini, a collaborator on GitHub and a Developer in the Supabase organization
- We say “I’m working on it” and “pushed” in: Our group text. One of us works at a time.

## What our agent does

SlotSaver reminds Orfalea students about upcoming advising appointments, reads their replies, and sorts each one into confirm, cancel, or reschedule. When a slot should be released, it waits for an advisor to approve, then reopens the slot and tells the waitlist on Discord.

## Our tasks

Use the tasks in our task specifications: `our_team_agent/agent/workflow-of-tasks.md` and `our_team_agent/agent/task-specs/`.

## Who can see or change what

Students see only their own appointment and the reminder sent to them, and can confirm, cancel, or ask to reschedule it. Advisors sign in to see the appointments assigned to them, the advisor queue, and the agent’s evidence, and only an advisor approves a follow-up, a slot release, or a booking move. The advising office coordinator signs in to see and resolve exceptions. Visitors who aren’t signed in see nothing from the database.

## External tools and applications

| # | Tool or application | What the agent uses it for | What it does with it | Most sensitive data it touches | How it connects |
|---|---|---|---|---|---|
| 1 | Discord (webhook to the #advising-waitlist channel) | Tells waitlisted students that a slot just opened | Sends a message | Internal (slot date, time, and advisor; never a student’s name) | A webhook URL kept in Supabase Secrets |
| 2 | Email to students (reminders and follow-ups) | Sends the 48-hour reminder and one follow-up | Sends a message | Confidential (one student’s appointment details) | Shown in the app’s student inbox for the demo; a real email service later, with its key in Secrets |

## Files people upload

None.
