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

Messaging module (scheduled WhatsApp + e-mail)
  Menu > Messaging. Each company links its OWN WhatsApp and e-mail, adds contacts, and creates
  tasks (message + contacts + date/time). At that time the server sends every contact their own
  personalised message, one by one: a formal WhatsApp text and a professional branded e-mail.
  Every task and every contact shows Pending / Sent / Failed / Skipped, and Completed at the end.

  One-time server setup so tasks go out even when nobody has the CRM open:
  1. Vercel > Settings > Environment Variables > add CRON_SECRET = any long random text. Redeploy.
  2. Free account at cron-job.org > new job:  https://<your-app>.vercel.app/api/ax-cron?key=<CRON_SECRET>
     every 5 minutes. (vercel.json also has a once-a-day Vercel Cron as a safety net; the Vercel
     free plan allows only daily cron jobs. On Vercel Pro you can change it to "*/5 * * * *".)
  Without step 2, due tasks are still sent while any CRM window is open (it checks every 15 s).

  WhatsApp options (Messaging > Connections):
    Evolution API (FREE)  : open-source server you run yourself (e.g. Oracle Cloud Always Free).
                            Connect + scan the QR code inside the CRM. Guide: whatsapp-server/FREE_WHATSAPP_SETUP.txt
    UltraMsg or Green-API : link your normal WhatsApp by scanning a QR code; free text to anyone (paid services).
    Meta Cloud API        : official. Free text only to people who messaged you in the last 24 h;
                            for everyone else create an approved Message Template.
    Other gateway         : any HTTP/JSON API.
    Use a gap of 3+ seconds between messages; sending bulk messages to people who did not agree
    to receive them can get a WhatsApp number banned.
  E-mail: any SMTP account. Gmail needs 2-Step Verification + an App Password.

  More (Messaging):
    Attachments  : up to 5 files (3 MB each) per task. E-mail: attached. WhatsApp: sent after the
                   message from a private signed link of your app.
    Repeat       : daily / weekly / monthly / every 3 months / yearly, optional "until" date. The next
                   round is created automatically after each round is sent.
    Inbox        : client replies. WhatsApp: paste the webhook link (Connections > Replies & read
                   receipts) into UltraMsg / Green-API / Meta. E-mail: Connections > Reply inbox (IMAP,
                   e.g. imap.gmail.com with the same app password). Reply from the Inbox.
    Ticks        : WhatsApp Delivered / Read (via the same webhook). E-mail "Opened" (tracking image,
                   can be switched off; some mail apps block or pre-load images).
    Meta 24 hours: choose message type "Auto" and an approved template: free text when allowed,
                   the template automatically when Meta refuses free text.

Develop / test
  node scripts/build.mjs        bundle src/ -> dist/
  node scripts/ax-test.mjs      Messaging API tests (fake database, fake SMTP, fake WhatsApp)
  node scripts/ax-test2.mjs     attachments, repeat, receipts, inbox (webhooks + fake IMAP), replies
  node scripts/ax-test3.mjs     Evolution API (QR connect, webhook setup, send, receipts, replies)
  node scripts/dev-server.mjs   local server with fake database / SMTP / WhatsApp gateway
  node scripts/ax-e2e.mjs [dir] Messaging browser test (needs playwright), optional screenshots
