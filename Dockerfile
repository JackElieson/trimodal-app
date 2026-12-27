# One container: the built server, its two runtime dependencies, and the
# migrations. The database lives outside it, in the volume mounted at /data.
#
#   docker build -t trimodal-web .
#   docker run -p 3000:3000 -v /path/to/data:/data trimodal-web

FROM node:24-bookworm-slim AS base
WORKDIR /app
# better-sqlite3 is native code. It normally downloads a ready-made binary; the
# compiler is here for the times there is none for this Node yet.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends python3 make g++ \
	&& rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./

FROM base AS build
RUN npm ci
COPY . .
RUN npm run build

FROM base AS runtime-deps
RUN npm ci --omit=dev

FROM node:24-bookworm-slim
ENV NODE_ENV=production \
	HOST=0.0.0.0 \
	PORT=3000 \
	TRIMODAL_DB=/data/trimodal.sqlite \
	BODY_SIZE_LIMIT=32M
WORKDIR /app
COPY --from=runtime-deps /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY drizzle ./drizzle
COPY package.json ./
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
# Not /api/snapshot: that route counts as the app being opened and starts a
# Garmin sync when the last one is not recent.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
	CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "build"]
