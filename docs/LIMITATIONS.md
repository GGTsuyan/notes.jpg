# Limitations (what to expect)

- **Free hosting sleeps.** Free hosts stop an idle app. The first visit afterwards can take about a minute
  (Render's free web service: spins down after 15 minutes idle, about one minute to start again; checked
  2026-12-16 at https://render.com/docs/free). Hugging Face free Spaces also "go to sleep" after a period of
  inactivity (the duration is not stated in the docs). Anything in memory (rate-limit counters, the daily
  quota counter) resets when it restarts. Nothing you uploaded is kept.
- **Keeping it awake.** `.github/workflows/keepalive.yml` calls `/api/health` every 10 minutes so Render's 15-minute idle
  stop is rarely reached (one always-on free service uses 744 of Render's 750 free hours in a 31-day month). GitHub can
  delay or skip scheduled runs and pauses them after 60 days without repo activity (push or run it by hand to restart).
  For something steadier, add a free monitor (UptimeRobot, cron-job.org) on the same URL. Whether pings fully prevent the
  sleep is unverified. If the server is still asleep, the app says so ("Waking up the free server…"), asks `/api/health`
  until it answers, and retries uploads and exports for about 90 seconds before showing an error.
- **Daily quota.** Reading notes uses the Gemini free tier, so there are daily/per-minute limits (ours and
  Google's). You get a clear message; try again later. The Gemini API sometimes answers "busy" (503); the server
  retries twice and then asks you to try again in a minute.
- **Page limits.** Default: 10 files per upload, 10 MB per file, 50 MB per upload, up to 40 MB for a file you
  reopen. Owners can change these.
- **Handwriting accuracy.** The AI reads photos; it can misread messy handwriting, skip text or mark parts as
  [unclear]. Always check the text before studying. Cut-off page edges lose information (a real test with
  numbers clipped at the left edge came back with the wrong item numbers).
- **The built-in reader** takes over when the outside readers are unavailable. It follows rules and is not a language
  model: it reads text, formulas and the arrows between labels, but does not understand a topic, a picture or a
  graph, and very messy handwriting still comes out mostly wrong. On the free server a page takes it about 45 seconds,
  and it reads one upload at a time; everybody else sees their place in line.
- **Busy times.** Everybody waits in one line. With about 100 people at once the last one waits around three minutes.
- **Chat apps destroy the extra layers.** WhatsApp, Messenger, Telegram "photo" mode, Instagram and many email
  clients recompress images. That removes the hidden study layers inside a notes.jpg. Send it as a **file /
  document**, or put it in a cloud drive.
- **Renaming.** The same notes.jpg opens as a study page when renamed `.html`, as a PDF when renamed `.pdf`
  and as a ZIP when renamed `.zip`. In Windows Explorer turn on View > Show > File name extensions first,
  otherwise you rename `x.jpg` to `x.jpg.html`. Some programs refuse to open a renamed file.
- **CJK and emoji in the PDF.** The PDF font (Inter) lacks Chinese/Japanese/Korean characters and emoji: they
  show as `?` or are dropped, with a note on page 1. HTML, Word, CSV and JSON keep them.
- **Which readers were verified** (on Windows 10 only): Chromium, Firefox and WebKit (Playwright builds),
  pdf.js, pdf-lib, Microsoft Word 16, Python zipfile, .NET ZipFile, tar.exe, Windows Explorer ZIP.
  **Not verified:** Adobe Acrobat/Reader, macOS (Preview, Archive Utility, Safari), iOS, Android, LibreOffice,
  Google Docs, Pages, importing the CSV into Anki or Excel by hand.
- **Not for sensitive documents** on the free tier; see PRIVACY.md.
