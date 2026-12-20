# Build stage
FROM node:26-alpine AS builder
WORKDIR /app

COPY package*.json ./
COPY tsconfig*.json ./
COPY packages/shared/package*.json ./packages/shared/
COPY packages/finance-engine/package*.json ./packages/finance-engine/
COPY apps/web/package*.json ./apps/web/

RUN npm ci --workspace=packages/shared --workspace=packages/finance-engine --workspace=apps/web

COPY packages/shared ./packages/shared/
COPY packages/finance-engine ./packages/finance-engine/
COPY apps/web ./apps/web/

RUN npm run build --workspace=packages/shared \
	&& npm run build --workspace=packages/finance-engine \
	&& npm exec --workspace=apps/web vite build

# Serve stage
FROM nginx:alpine AS runner
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

# nginx:alpine runs its workers as the nginx user; the master needs root to bind port 80.
# Accepted in docs/security-scanning.md.
# nosemgrep: dockerfile.security.missing-user.missing-user
CMD ["nginx", "-g", "daemon off;"]
