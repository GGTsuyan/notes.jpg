# notes.jpg — production image (also the Hugging Face Spaces Docker image).
# Debian "slim", NOT alpine: sharp ships glibc binaries.
#   docker build -t notes-jpg .
#   docker run --rm -p 7860:7860 -e GEMINI_API_KEY=... notes-jpg

# The reading engine's npm package offers a GPU build for download; the CPU build is included.
# (ENV per stage, as stages don't share it.)

# ---- build: install everything, compile shared + server + client ------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV ONNXRUNTIME_NODE_INSTALL=skip
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY shared shared
COPY server server
COPY client client
RUN npm run build

# ---- deps: production dependencies only --------------------------------------------------------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
ENV ONNXRUNTIME_NODE_INSTALL=skip
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force \
  && rm -rf node_modules/onnxruntime-node/bin/napi-v*/darwin node_modules/onnxruntime-node/bin/napi-v*/win32

# ---- runtime ----------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=7860 \
    NOTES_JPG_SKIP_ENV_FILES=1
# Hugging Face runs Spaces as uid 1000 ("node" in the official image already is uid 1000).
WORKDIR /app
COPY --from=deps --chown=1000:1000 /app/node_modules ./node_modules
COPY --from=build --chown=1000:1000 /app/package.json ./package.json
COPY --from=build --chown=1000:1000 /app/shared/package.json ./shared/package.json
COPY --from=build --chown=1000:1000 /app/shared/dist ./shared/dist
COPY --from=build --chown=1000:1000 /app/server/package.json ./server/package.json
COPY --from=build --chown=1000:1000 /app/server/dist ./server/dist
COPY --from=build --chown=1000:1000 /app/server/assets ./server/assets
COPY --from=build --chown=1000:1000 /app/client/dist ./client/dist
USER 1000
ENV HOME=/home/node
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||7860)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/dist/index.js"]
