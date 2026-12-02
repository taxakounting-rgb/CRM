UNIVERSAL CRM (cloud, multi-company)
====================================
How it works
  1. First screen: "Sign up (new company)" or "Sign in (existing company)".
  2. Sign up = company name + company username + company password. Then a short wizard
     (company details, currency, theme) and the first Super Admin (employee) account.
  3. Sign in (company) = company username + password. Then every employee signs in with
     their own username + password. Roles/permissions decide what each one sees.
  4. All data (records, users, uploaded document files) is stored in the cloud database,
     so you can sign in from any computer in the world. Each company's data is private.
  Employees: Super Admin / Admin creates them in Settings > Users.

Deploy on Vercel (one time, ~5 minutes)
  1. Upload this folder to GitHub and import it in Vercel (build settings are in vercel.json).
  2. Vercel project > Storage > Create > Upstash Redis (Marketplace) > connect to the project.
     (adds KV_REST_API_URL and KV_REST_API_TOKEN automatically)
  3. Settings > Environment Variables > add CRM_SECRET = any long random text.
  4. Redeploy. Share your Vercel link: any new company can sign up and use its own CRM.

Notes
  * Uploaded document files: up to 3 MB each. Whole company data: about 3.8 MB of records.
    Upstash free plan may limit request size to ~1 MB; use the pay-as-you-go plan for bigger companies.
  * Company password cannot be recovered (stored only as a one-way hash). Keep it safe.
  * Opened as a local file (not hosted) the app shows "Server not connected".

Develop / test
  node scripts/build.mjs        bundle src/ -> dist/
  node scripts/cloud-test.mjs   API tests with fake database
  node scripts/dev-server.mjs   local server, then: python3 scripts/e2e-cloud.py   (needs playwright)

Messaging module (Email + WhatsApp tasks)  -- add-on, lives in src/modules/messaging/
  What it does: write a task in plain words ("kal 10 baje VIP clients ko payment reminder bhejo"),
  AI makes a draft (who, what, when), you check it and press Schedule. It is sent on time and
  shows Completed. Tabs: Assign (AI chat + Pending/Due), All tasks, Calendar.
  Turn on/off:   Settings > Modules > Turn off / Turn on   (data is kept)
  Its settings:  Settings > Modules > Messaging > Settings   (or the Settings button on the Messaging page)
    * AI: Anthropic key + model (or put ANTHROPIC_API_KEY in Vercel). Without a key a simple rule parser is used.
    * Email: Manual (opens your mail app) or Automatic SMTP. Gmail: "Fill Gmail settings" + a Google App Password.
    * WhatsApp: Manual (opens wa.me) or Automatic via Meta Cloud API, Twilio, UltraMsg, Green-API,
      Evolution API (QR, own server) or a custom HTTP gateway.
    * Connections saved in the earlier messaging screen (api/ax) are brought over automatically once
      (same CRM_SECRET needed). Its reply inbox, read receipts and file attachments are not part of this module.
    * Keys are saved only on the server (never in the CRM data, never shown again).
  Automatic sending on time (when the CRM is closed):
    1. Deploy as above (Upstash + CRM_SECRET). api/messenger.js is deployed with it.
    2. Copy the "Cron URL" from Messaging Settings.
    3. cron-job.org (free) > new cron job > that URL > every 1 minute.
       (Vercel free cron only runs once a day.) While the CRM is open it also sends by itself.
  Optional Vercel env: ANTHROPIC_API_KEY, MESSENGER_AI_MODEL (default claude-opus-5-5), CRON_SECRET.
  Send to many contacts at once:
    * Messaging > "Send to many": pick Email / WhatsApp, search or filter by tag, "Select all", Next,
      write one message ({name} = each person's name), then "Send now" or "Schedule for later".
    * Or on the Clients page tick clients (or the top checkbox) > "Send message" in the blue bar.
    * Up to 500 people per task. Big lists go out in batches (about 40 seconds of sending per run);
      the rest continues on the next run (cron every minute, or every 30 seconds while the CRM is open).
    * Gmail allows about 500 emails a day (Google Workspace about 2,000).
  Remove a module: delete its name from src/modules.json, then node scripts/build.mjs.
  Change/replace a module: edit or swap the folder src/modules/<name>/ (module.js + module.css), rebuild.
