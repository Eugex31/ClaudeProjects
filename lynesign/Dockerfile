# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
# Next loads every route while building, and the database and storage clients stop
# without their settings. These stand in for this one command and are not kept.
RUN DATABASE_URL="postgresql://build:build@127.0.0.1:1/build" \
    STORAGE_BUCKET=build STORAGE_ACCESS_KEY_ID=build STORAGE_SECRET_ACCESS_KEY=build \
    npm run build

# ---- web: Next.js standalone server ----
FROM base AS web
ENV NODE_ENV=production
# Listen on every address: Docker sets HOSTNAME to the container's id.
ENV HOSTNAME=0.0.0.0
COPY --from=build /app/public ./public
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
# An uploaded player release is checked against this. The private half never leaves the builder.
COPY --from=build /app/player/release-key.pub ./player/release-key.pub
EXPOSE 3000
CMD ["node", "server.js"]

# ---- backup: nightly database dump to S3, and the restore ----
FROM postgres:18-alpine AS backup
RUN apk add --no-cache rclone
COPY --chmod=755 deploy/backup/ /usr/local/bin/
CMD ["backup-nightly.sh"]

# ---- worker: background engine, needs the full node_modules tree ----
# (the Next.js standalone output above only traces dependencies actually
# imported by the web bundle, which excludes tsx since nothing in the web
# app imports it — the worker runs from the full build node_modules instead)
FROM base AS worker
# Video lengths, posters and dashboard previews.
RUN apk add --no-cache ffmpeg
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/package.json ./package.json
CMD ["npx", "tsx", "src/worker/index.ts"]
