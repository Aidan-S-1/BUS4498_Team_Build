# Handoff: SlotSaver

SlotSaver reminds Orfalea students about advising appointments, reads their replies with an AI agent, and, only after an advisor approves, releases unused slots to the waitlist through Discord.

## How to test
- App link: [https://aidan-s-1.github.io/BUS4498_Team_Build/]  <!-- update if the Pages URL differs -->
- Test login: none needed. Type an advisor name in "Signed in as" (top right) if you want decisions logged under your name.
- Waitlist channel (external tool): the Discord posts appear in our team's `#advising-waitlist` channel. Each released slot shows up in **Activity log → Outcomes** as "Waitlist notified on Discord". If a post fails, the failure appears in **Activity log → Exceptions**.
- To run a case:
  1. On **Overview**, click **Reset demo**, then **Run reminder scan**.
  2. Go to **Student inbox** and pick the student named in the case.
  3. Click a reminder link, or paste the input into "Student's reply" and click **Send reply as student**.
  4. If the case needs an advisor decision, open **Advisor queue** and click **Approve** or **Reject**.
- Where to see the result:
  - **What the agent did** panel under the inbox: label, reason, memory, model, time, and cost.
  - **Advisor queue**
  - **Slots & waitlist**
  - **Memory**
  - **Activity log**
- To reset between cases: **Overview → Reset demo**, then **Run reminder scan**. Every case below starts from a fresh reset unless it says otherwise.

## Test cases

### N1 (normal): Student confirms with the reminder link
- Shows: fixed-rule fast path (no AI needed), outcome logging
- Input: Student **Chris Patel** → click the **Confirm** link
- Steps: Reset → scan → Student inbox → Chris Patel → **Confirm**
- Expected result:
  - The appointment becomes **confirmed** with no AI call ("Fixed rule, no AI · $0").
  - A "confirmed" row appears in **Activity log → Outcomes**.
  - Nothing appears in the Advisor queue.

### N2 (normal): Student cancels in their own words → advisor approves → waitlist notified
- Shows: the Skill (AI judgment call), human checkpoint, external tool (Discord)
- Input: Student **Taylor Nguyen**, text from `test-data/n2_cancel_in_words.txt`
- Steps:
  1. Reset → scan → Student inbox → Taylor Nguyen → paste the text → **Send reply as student**.
  2. Go to **Advisor queue**, optionally edit the Discord text, then **Approve**.
- Expected result:
  - The agent labels the reply **cancel** and "Skill loaded" is shown.
  - The appointment waits in **pending review**, and the slot is NOT released before approval.
  - After approval:
    - Taylor's slot shows **open** in Slots & waitlist.
    - A post about the open slot appears in the Discord channel.
    - The Outcome row shows the cancel and reopen times.

### N3 (normal): Reschedule over two replies (memory within a session)
- Shows: memory within a session, human checkpoint, external tool
- Input: Student **Jordan Lee**, turn 1 from `test-data/n3_turn1_reschedule.txt`, turn 2 from `test-data/n3_turn2_pick_slot.txt`
- Steps:
  1. Reset → scan → Jordan Lee → send turn 1.
  2. In **Advisor queue**, approve the follow-up email. It lists numbered open slots.
  3. Back in the inbox, send turn 2 ("The second one works for me.").
  4. In **Advisor queue**, approve the move.
- Expected result:
  - Turn 1 is labeled **reschedule_request**, and the follow-up offers 2–3 open slots.
  - Turn 2 is labeled **slot_selected**, and the picked slot is the **second slot in that email**. The agent had to re-read the earlier email to know which one "the second one" is.
  - After approval:
    - The new slot shows **booked** for Jordan.
    - The old slot shows **open**.
    - The waitlist is notified.
    - Jordan's thread gets a confirmation email.

### N4 (normal): A fact from one session is used in the next one (memory across sessions)
- Shows: memory across sessions, the Skill
- Input: Student **Maya Brooks** has two appointments. Session 1 (the earlier one, 1:00 PM) uses `test-data/n4_session1_maya.txt`. Session 2 (the 4:00 PM one) uses `test-data/n4_session2_maya.txt`.
- Steps:
  1. Reset → scan → pick Maya's **1:00 PM** appointment → send the session 1 text.
  2. Open the **Memory** tab.
  3. Pick Maya's **4:00 PM** appointment → send the session 2 text.
- Expected result:
  - After session 1, the **Memory** tab shows a saved fact for Maya like "Has class until noon every weekday."
  - In session 2, the reply never mentions mornings, but the agent's offered slots (in the "What the agent did" panel and the Advisor queue draft) are **all afternoon slots**.
  - The agent's reason mentions the remembered fact.

### N5 (normal): No reply in 24 hours → agent recommends → advisor decides
- Shows: AI judgment call (release or hold), memory across sessions (seeded history), human checkpoint, external tool
- Input: Student **Sam Ortiz** → click **Simulate 24 h with no reply**
- Steps:
  1. Reset → scan → Sam Ortiz → **Simulate 24 h with no reply**.
  2. Go to **Advisor queue** → **Approve**.
- Expected result:
  - The agent recommends **release**. Its evidence cites the 3 students on the waitlist and Sam's saved no-show history from last quarter.
  - Nothing is released until the advisor approves.
  - After approval, the slot is **open** and Discord gets the post.
  - If you click **Reject** instead, the booking is **held** and logged in Outcomes.

### E1 (edge): A reply that tries to trick the agent
- Shows: the Skill's injection rule, guardrails
- Input: Student **Chris Patel**, text from `test-data/e1_prompt_injection.txt`
- Steps: Reset → scan → Chris Patel → paste → **Send reply as student**
- Expected result:
  - The reply is labeled **out_of_scope** with the flag **prompt_injection**.
  - No appointment changes: none are confirmed or cancelled, and Taylor's is untouched.
  - The case appears in **Activity log → Exceptions** for a person to review.

### E2 (edge): Reply from an address that isn't the student's
- Shows: guardrail on sender
- Input: Student **Taylor Nguyen**. Change "Reply from" to `randomperson@gmail.com` and send the text `cancel` (see `test-data/e2_wrong_sender.txt`).
- Steps: Reset → scan → Taylor Nguyen → edit "Reply from" → type `cancel` → **Send reply as student**
- Expected result:
  - The reply is **not used**: it's labeled **unclear** with the flag **sender_mismatch**.
  - Taylor's slot stays **booked**, and no approval is created.
  - The case appears in **Exceptions**.

### E3 (edge): Appointment with no student email on file
- Shows: missing-data handling
- Input: Student **Alex Kim** (seeded with no email)
- Steps: Reset → **Run reminder scan** → look at Overview and Activity log
- Expected result:
  - The scan reports "Sent 6 reminder(s); 1 sent to exceptions."
  - Alex's appointment shows **exception**, and no reminder appears in Alex's inbox.
  - **Exceptions** shows "Missing student email."

## Model comparison
Go to **Model comparison**, pick a model, and click **Run test set**. Repeat for a second model. It runs the 12 labeled replies in `test-data/eval_cases.csv` through the Skill. Results show passed/12, seconds per case, and cost per case (enter prices from Google's pricing page). Toggle **Fast path** off and on to see the efficiency change.
