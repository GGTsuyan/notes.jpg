# Deploy on Hugging Face Spaces (Docker)

> **READ THIS FIRST: this may not be free.** On **2026-12-16** the official docs
> (https://huggingface.co/docs/hub/spaces-overview) say: "Gradio and Docker Spaces run on compute and require a
> paid plan to create: PRO for personal accounts" (PRO is listed at $9 per month on https://huggingface.co/pricing).
> Only *Static* Spaces are free for everyone, and notes.jpg needs a server, so a static Space cannot run it.
> The "CPU Basic" hardware itself is free of hourly cost, but **creating a Docker Space needs a paid plan**.
> If you must spend $0, do not use this guide: use [DEPLOY-RENDER.md](DEPLOY-RENDER.md) or run it on your own
> computer. Check the "Create new Space" page yourself; Hugging Face may have changed the rule since.
> This guide and the Docker image were **not deployed to Hugging Face** by the author (needs your account).

## What the docs say (verified 2026-12-16)
- Hardware "CPU Basic": 2 vCPU, 16 GB RAM, 50 GB disk that is **not persistent** (spaces-overview).
- On free hardware a Space "goes to sleep" after a period of inactivity; the length is not stated. You can pause it manually.
- Docker Spaces: README front-matter `sdk: docker` and `app_port: 7860` (default); the container runs as **user id 1000**;
  disk is lost on restart (https://huggingface.co/docs/hub/spaces-sdks-docker).
- Secrets are private, variables are public; both reach the app as environment variables at runtime.
- Each push rebuilds and restarts the Space.

## Steps (Windows, no experience needed)
1. **Account.** Sign up at https://huggingface.co/join (email + password). Confirm your email.
2. **Plan.** On https://huggingface.co/new-space choose *Docker* > *Blank*. If it says a PRO plan is required, stop
   (see the box above).
3. **Create the Space.** Name it `notes-jpg`, hardware *CPU basic*, visibility *Public* (or Private for yourself only).
   You get an empty git repo at `https://huggingface.co/spaces/YOUR_USER/notes-jpg`.
4. **Build the upload folder.** In the project folder run:
   ```
   node scripts/prepare-space.mjs
   ```
   It creates `.space-out/` with the Dockerfile, the source and the Space `README.md` (front-matter below). It
   contains no `.env` files and no keys (the script checks this and fails otherwise).
5. **Access token.** huggingface.co > your avatar > Settings > Access Tokens > *Create new token* > type
   **Write**. Copy it once. **Never paste it into chat, files or screenshots.** Git will ask for it as the password.
6. **Push.** In PowerShell:
   ```
   cd .space-out
   git init -b main
   git add .
   git -c user.name=you -c user.email=you@localhost commit -m "notes.jpg"
   git remote add space https://huggingface.co/spaces/YOUR_USER/notes-jpg
   git push space main --force
   ```
   Username = your Hugging Face username; password = the token. (`--force` only because the Space starts with a
   placeholder commit.) The Space page shows "Building" then "Running".
7. **Secret.** Space > Settings > *Variables and secrets* > **New secret** (not "variable"): name `GEMINI_API_KEY`,
   value = your key from https://aistudio.google.com/apikey. Variables are public; a secret is not.
8. **Variables** (New variable): `TRUST_PROXY` = `1` (Hugging Face puts one proxy in front; the image already
   defaults to 1 in production, so setting it just makes it explicit), `DAILY_QUOTA` = `100`,
   `AI_PER_IP_PER_DAY` = `20`, `MAX_UPLOAD_MB` = `30`. Hardware is 2 vCPU / 16 GB (per the docs above), so the
   defaults for `AI_CONCURRENCY`=2 and `EXPORT_CONCURRENCY`=1 are fine. Restart the Space after changes.
9. **Open it.** `https://YOUR_USER-notes-jpg.hf.space`. Check `/api/health` shows `"aiConfigured":true`.

## README front-matter the Space needs
`deploy/huggingface/README.md` (copied into the Space by the script):
```
---
title: notes.jpg
emoji: 📝
colorFrom: gray
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
---
```

## Logs, sleeping, updates
- **Logs:** Space page > *Logs* (Container tab). The server logs one line per request outcome, never your files or key.
- **Sleeping/cold start:** after inactivity the Space sleeps; the next visit wakes it (container start is a few
  seconds, a rebuild is minutes). Counters reset on restart.
- **Update:** pull the latest project, run `node scripts/prepare-space.mjs` again, then in `.space-out` repeat
  `git init`, commit and `git push space main --force`. (Or keep `.space-out/.git` and just re-copy.)
- **Cost control:** do not upgrade the hardware or add storage unless you want to pay.
- **Remember:** free Gemini tier = Google may use submitted notes; see [PRIVACY.md](PRIVACY.md).

## Docker status
The image was built and run locally with Docker Desktop 29.9 (non-root uid 1000, port 7860, `/api/health`,
exports, fonts/templates present, HEALTHCHECK healthy), also from the folder `prepare-space` produces. It has not
been run on Hugging Face.
