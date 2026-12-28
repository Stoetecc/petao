# Stage 1: Build client & server
FROM node:22-bookworm-slim AS build
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.server.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
RUN npm run build

# Stage 2: Clean production runtime (linux/arm64 & linux/amd64)
FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4010
ENV DATA_DIR=/app/data
ENV TZ=Europe/Madrid

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ tzdata \
  && cp /usr/share/zoneinfo/Europe/Madrid /etc/localtime \
  && echo "Europe/Madrid" > /etc/timezone \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
  && apt-get purge -y --auto-remove python3 make g++ \
  && rm -rf /root/.npm

COPY --from=build /app/dist ./dist

RUN mkdir -p /app/data/backups

EXPOSE 4010

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4010/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server/server/index.js"]
