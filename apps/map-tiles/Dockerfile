FROM oven/bun:1.4.4 AS base
ARG RELEASE
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*

FROM base AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --production --ignore-scripts --filter @openbeacon/map-tiles-cli

FROM base
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir /state && chown bun:bun /state \
    && printf '#!/bin/sh\nexec bun /app/apps/map-tiles/src/index.ts "$@"\n' > /usr/local/bin/map-tiles \
    && chmod +x /usr/local/bin/map-tiles \
    && echo '. /app/apps/map-tiles/shell-banner.sh' >> /etc/bash.bashrc
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/map-tiles ./apps/map-tiles
COPY --from=build /app/packages/map-tiles ./packages/map-tiles
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/apps/backend/src/version.ts ./apps/backend/src/
USER bun
ENV NODE_ENV=production
ENV MAP_TILES_STATE_DIR=/state
ENV ENV=/app/apps/map-tiles/shell-banner.sh
VOLUME /state
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["bun", "-e", "const r = await fetch(`http://127.0.0.1:${process.env.MAP_TILES_PORT || 8080}/health`, { signal: AbortSignal.timeout(3000) }); process.exit(r.ok ? 0 : 1);"]
ENTRYPOINT ["map-tiles"]
CMD ["serve"]
