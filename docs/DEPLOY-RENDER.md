# Deploy on Render (free web service, Docker)  - image tested locally at Render's limits; never deployed

Why this exists: Docker Spaces on Hugging Face need a paid plan (see DEPLOY-HUGGINGFACE.md). Render's free web
service is the closest no-cost option found. **Never deployed by the author; needs your account.**

Facts from https://render.com/docs/free (read 2026-12-16): 0.1 CPU and 512 MB RAM; spins down after 15 minutes without
traffic, about one minute to start again; 750 free instance hours per month; no persistent disk; local files lost on
restart; Render says free instances are not for production. The page does not say whether a payment method is
required to create one: check at sign-up, and **stop if it asks for a card** (the project must stay at $0).

512 MB and 0.1 CPU are small: building a maximum-size notes.jpg may be slow or run out of memory. Use low limits.

1. Put the project on GitHub (public or private repo, without any `.env*` file; they are git-ignored).
2. https://render.com > New > *Web Service* > connect the repo > Language **Docker** > Instance type **Free**.
3. Environment variables: `GEMINI_API_KEY` (mark it secret), `TRUST_PROXY=1`, `MAX_UPLOAD_MB=50`, `MAX_FILE_MB=20`,
   `MAX_FILES=5`, `EXPORT_QUEUE=20`, `DAILY_QUOTA=400`, `AI_PER_IP_PER_DAY=60`, `RATE_LIMIT_PER_MIN=40`.
   After changing `render.yaml`, check that the values in the Render dashboard match it. Render sets `PORT` itself; the server reads it.
4. Health check path: `/api/health`. Deploy. Open the `.onrender.com` URL.
5. Update: push to GitHub; Render redeploys. See PRIVACY.md and LIMITATIONS.md.

## Optional: the Microsoft backup reader (D98)
Off until both values below are set. **Before turning it on, update the privacy text** (the About page and
PRIVACY.md do not name Microsoft yet, and say nothing else is sent out after Cloudflare).

1. Create an Azure account at https://azure.microsoft.com/free (needs a non-prepaid card), or at
   https://azure.microsoft.com/free/students (school email, no card).
2. In https://portal.azure.com choose *Create a resource*, search for **Document Intelligence**, *Create*. Pick any
   region and name, and pricing tier **Free F0** (never S0, which costs money).
3. Open the new resource > *Keys and Endpoint*. Copy **KEY 1** and the **Endpoint**
   (`https://<name>.cognitiveservices.azure.com/`).
4. In Render: your service > *Environment* > add `AZURE_DOCUMENT_ENDPOINT` and `AZURE_DOCUMENT_KEY` > *Save*.
   Never put the key in the repo. `AZURE_DOCUMENT_DAILY_PAGES` is optional (default 15).
5. After the restart the log line shows `ai=…+microsoft`. To turn it off, delete the key.

## Tested locally (2026-12-16)
The Dockerfile image was run with `--memory=512m --cpus=0.1` (Render's free limits): health OK, a real notes.jpg export
(243 KB) returned 200 in 16.7 s, peak about 125 MB, no out-of-memory kill. A maximum-size build was NOT retested at these
limits. The same Docker image has never run on Render itself.

Larger photos (2026-12-16): three 14 MB, 21-megapixel JPEGs (43 MB in one request) were processed at the same limits in 33 s, peak memory about 215 MB, no OOM kill. Uploads are downscaled before the AI sees them, so file size only costs memory.

Many people at once (2026-12-24, `server/scripts/load-test.mjs`, a real 512 MB limit, simulated Google): see D108 for
the numbers. The image is about 85 MB larger than before because of the formula model and word lists.

## Render-side facts (render.com/docs/free, /pricing, /docs/web-services, read 2026-12-16)
- A payment method is NOT stated as required to create a free service, but without one Render suspends free services once
  the month's bandwidth is used and disables new builds once build minutes are used (Hobby: 5 GB, 500 build minutes).
- Render may suspend a free service that makes "an uncommonly high volume" of outbound traffic (external API calls are
  listed as an example; no number is given). Gemini calls are small, and the app caps daily AI use.
- `render.yaml` in the repo root is a Blueprint for this service; `GEMINI_API_KEY` is asked for at creation, never stored.
