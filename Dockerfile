# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
WORKDIR /app

FROM base AS deps
RUN npm install -g pnpm@10.34.5
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=irb-pnpm,target=/pnpm/store \
    pnpm install --store-dir=/pnpm/store --frozen-lockfile --prod=false

FROM deps AS build
COPY tsconfig.json vite.config.ts ./
COPY client ./client
COPY shared ./shared
COPY server ./server
COPY drizzle ./drizzle
COPY scripts/build-public-pages.ts scripts/scanner-worker-core.mjs ./scripts/
ARG VITE_PUBLIC_SITE_URL
ARG VITE_IRB_INTAKE_MODE
ARG VITE_SUPABASE_URL
ARG SUPABASE_BROWSER_PUBLIC
ARG VITE_PUBLIC_ANALYTICS_ENABLED=0
ARG VITE_APP_ID=irb-sa-prod
# Values passed to Vite become public assets. Reject any non-public key.
RUN node -e 'const k = process.env.SUPABASE_BROWSER_PUBLIC || ""; \
    if (k && !/^sb_publishable_[A-Za-z0-9_-]+$/.test(k)) { \
      let publicKey = false; \
      try { publicKey = k.split(".").length === 3 && JSON.parse(Buffer.from(k.split(".")[1], "base64url").toString()).role === "anon"; } catch {} \
      if (!publicKey) throw Error("Use only a publishable browser key"); \
    }' && VITE_SUPABASE_ANON_KEY="$SUPABASE_BROWSER_PUBLIC" pnpm build

# Isolate dependency pruning so changing application sources does not trigger
# a second install of Chromium or the suite of PDF rendering dependencies.
FROM deps AS production-deps
RUN --mount=type=cache,id=irb-pnpm,target=/pnpm/store \
    CI=true pnpm install --store-dir=/pnpm/store --offline --frozen-lockfile --prod

FROM base
ENV NODE_ENV=production PORT=3000 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=production-deps /app/node_modules ./node_modules
RUN node node_modules/playwright/cli.js install --with-deps --only-shell chromium \
    && apt-get update && apt-get install -y --no-install-recommends fonts-noto-core ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/uploads && chown node:node /app/uploads
# A private checkout may have a restrictive umask. Give the unprivileged
# runtime read access to these fixed artifacts without copying any secrets.
COPY --from=build --chmod=u=rwX,go=rX /app/dist ./dist
COPY --from=build --chmod=u=rwX,go=rX /app/drizzle ./drizzle
COPY --chmod=0644 package.json ./
COPY --chmod=u=rwX,go=rX scripts/check-pdf-runtime.mjs ./scripts/check-pdf-runtime.mjs
USER node
RUN test -r scripts/check-pdf-runtime.mjs && test -r drizzle/meta/_journal.json && test -r dist/index.js \
    && test -r dist/public/sitemap.xml && test -r dist/public/email-logo.png \
    && test -r dist/public/institutions/index.html \
    && test -z "$(find dist/public dist/templates -type f ! -readable -print -quit)"
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/ready',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "node scripts/check-pdf-runtime.mjs && exec node dist/index.js"]
