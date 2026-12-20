# Build stage
FROM node:26-bookworm-slim AS builder
# Prisma needs OpenSSL to pick its query engine; bookworm-slim leaves it out.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY package*.json ./
COPY tsconfig*.json ./
COPY packages/shared/package*.json ./packages/shared/
COPY packages/finance-engine/package*.json ./packages/finance-engine/
COPY apps/api/package*.json ./apps/api/
COPY prisma ./prisma/
COPY prisma.config.ts ./

RUN npm ci --workspace=packages/shared --workspace=packages/finance-engine --workspace=apps/api \
	&& npx prisma generate

COPY packages/shared ./packages/shared/
COPY packages/finance-engine ./packages/finance-engine/
COPY apps/api ./apps/api/

RUN npm run build --workspace=packages/shared \
	&& npm run build --workspace=packages/finance-engine \
	&& npm run build --workspace=apps/api

# Runtime stage
FROM node:26-bookworm-slim AS runner
# Prisma needs OpenSSL to pick its query engine; bookworm-slim leaves it out.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/finance-engine/package.json ./packages/finance-engine/package.json
COPY --from=builder /app/packages/finance-engine/dist ./packages/finance-engine/dist
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts

RUN mkdir -p /data

EXPOSE 3000

# Runs as root for now: the NAS bind-mounts ./data with root-owned files, so switching users
# needs a one-time ownership change there first. Accepted in docs/security-scanning.md.
# nosemgrep: dockerfile.security.missing-user.missing-user
CMD ["sh", "-c", "npx prisma migrate deploy && node apps/api/dist/main.js"]
