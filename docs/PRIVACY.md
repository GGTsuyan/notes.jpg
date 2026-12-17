# Privacy

Checked on **2026-12-16** against Google's current terms (https://aistudio.google.com/docs/terms, the page
https://ai.google.dev/gemini-api/terms redirects there). Terms change; re-read them before relying on this.

## What notes.jpg does with your files
- The photos/PDFs you upload to "Read my notes" are sent by the server to Google's Gemini API to be read.
  Nothing else (no analytics, no third-party scripts) is sent anywhere by the app.
- **Backup reader:** if every Gemini model fails (or Google's daily quota is used up), photos are sent to
  **Cloudflare Workers AI** (an open model, by default Mistral Small 3.1). Cloudflare's Workers AI data-usage
  page (checked 2026-12-17, https://developers.cloudflare.com/workers-ai/platform/data-usage/) says Cloudflare
  "does not use Customer Content processed by Workers AI to train AI models" and processes it only as long as
  needed. PDFs are never sent to Cloudflare. If Cloudflare can't answer either, notes are read on the
  notes.jpg server itself without any AI service (OCR + PDF text).
- notes.jpg itself does **not store** uploads or results. They are processed in memory and discarded. Your
  editable draft is kept in **your browser's** local storage only (clear it any time).
- Making PDF/Word/ZIP/notes.jpg files and reopening a notes.jpg use **no AI** and send nothing to Google.
- The place that runs the server (for example Hugging Face or Render) has its own infrastructure and may keep
  ordinary access/application logs. notes.jpg does not log file contents or the API key, but the host is outside
  this project's control. Read that host's own privacy policy.

## What Google's terms say (as found on the date above)
- **Unpaid services** (the free Gemini API quota): Google may use submitted content and the generated responses to
  "provide, improve, and develop Google products and services" and machine-learning technologies. Human
  reviewers may read and annotate inputs and outputs; Google says it disconnects them from the Google Account,
  API key and Cloud project first. The terms advise: "Do not submit sensitive, confidential, or personal
  information to the Unpaid Services."
- **Paid services**: Google states it does not use prompts or responses to improve its products; they are logged
  for a limited time for abuse prevention, safety/security and legal disclosure.
- **EEA, Switzerland, UK**: per the terms, API clients available to end users there must use Paid Services.
  If you serve people in those regions, a free-tier key is not an acceptable setup under these terms.

## What this means for you
- The free deployment described in this repo uses the free tier. **Do not upload sensitive documents** (IDs,
  forms with personal data, medical, financial, other people's private information, exam papers you must keep
  confidential).
- If you operate your own copy, you are responsible for telling your users the same, and for the key you use.
- Nothing here is legal advice and nothing is promised beyond what the linked terms say.
