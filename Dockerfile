FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
# Run as the image's unprivileged `node` user (uid/gid 1000): uploaded photos are parsed by
# sharp, and a bug there should not hand out root. The app only needs to write to the
# uploads mount and Next's cache dir. uid 1000 is also the host account that owns
# ~/server/yechat/uploads, so the bind mount needs no ownership mapping.
RUN mkdir -p uploads .next/cache && chown node:node uploads .next/cache
USER node
EXPOSE 3000
ENV PORT=3000
CMD ["node", "server.js"]
