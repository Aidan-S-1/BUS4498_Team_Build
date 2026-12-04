# Deploying SlotSaver (about 30 minutes)

You need: a free Supabase account, a Claude API key (Claude Console → API keys), a Discord server you control, and the GitHub repo.

## 1. Push the code to GitHub
Copy these files into the repo and push. **Each of you should push at least one commit from your own GitHub account** so you both show as contributors.

```
git add .
git commit -m "Add SlotSaver app, agent, Skill, HANDOFF, and test data"
git push
```

The agent reads `agent/skills/handle-student-reply/SKILL.md` from GitHub on every run, so it must be pushed to `main` before testing.

## 2. Database (Supabase)
1. Go to supabase.com and click **New project** (free tier is fine).
2. Open **SQL Editor**, paste all of `supabase/migrations/001_slotsaver.sql`, and click **Run**.
3. Run `select reset_demo();` in the SQL Editor to load the demo data.

## 3. Secrets
In Supabase, go to **Edge Functions → Secrets** and add:

| Name | Value |
|---|---|
| `ANTHROPIC_API_KEY` | Key from https://platform.claude.com/settings/keys (the name `CLAUDE_API_KEY` also works) |
| `CLAUDE_MODEL` | Optional. Your main model, for example `claude-sonnet-5-5`. Use a name from the model dropdown in the app. |
| `DISCORD_WEBHOOK_URL` | In Discord, open your server and the `#advising-waitlist` channel, then go to **Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL** |

Optional: `SKILL_URL`. This is only needed if your repo isn't `Aidan-S-1/BUS4498_Team_Build` on `main`.

Never put these values in the repo.

## 4. The agent (Edge Function)
1. In Supabase, go to **Edge Functions → Deploy a new function → Via Editor**.
2. Name the function exactly `agent`.
3. Delete the sample code, paste all of `supabase/functions/agent/index.ts`, and click **Deploy**.
4. Open the function's **Details** and turn **off** "Enforce JWT verification" (or "Verify JWT"). Save.

If you use the Supabase CLI instead:
```
supabase functions deploy agent --no-verify-jwt
```

## 5. The website (GitHub Pages)
1. Edit `config.js`:
   - `SUPABASE_URL`: from **Project Settings → API → Project URL**.
   - `SUPABASE_ANON_KEY`: the anon / publishable key. This key is meant to be public.
2. Commit and push.
3. The repo owner (Aidan) turns on Pages: **Settings → Pages → Deploy from a branch → `main` / root → Save**.
4. After about a minute the app is live at `https://aidan-s-1.github.io/BUS4498_Team_Build/`.

## 6. Smoke test
1. **Overview**: the status line should say Claude ✓ and Discord ✓.
2. Click **Send test post to Discord**. The message should appear in the channel.
3. Click **Reset demo**, then **Run reminder scan**. You should see "Sent 6 reminder(s); 1 sent to exceptions."
4. Run N2 from HANDOFF.md end to end.

## Troubleshooting
- **"Could not reach the SlotSaver function"**: check `config.js`, that the function is named `agent`, and that JWT verification is off.
- **Claude error 401**: the API key is wrong or expired. Make a new one and update `ANTHROPIC_API_KEY`.
- **Claude error 404**: the model name is wrong. Pick one from the app's model dropdown and update `CLAUDE_MODEL`.
- **Claude error 429**: you hit a rate limit. Wait a minute and try again.
- **"Could not load SKILL.md"**: the Skill isn't pushed to `main` yet, or set `SKILL_URL` to the raw GitHub URL of the file.
