FROM oven/bun:1.4.4 AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --omit=peer --ignore-scripts --filter @openbeacon/viewer
RUN bun run --cwd apps/viewer build \
    && bun build apps/viewer/server/serve.ts --target=bun --minify --outfile=/out/server/serve.js \
    && cp -r apps/viewer/dist /out/dist

FROM oven/bun:1.4.4-distroless
WORKDIR /app
COPY --from=build /out ./
USER 65532:65532
ENV NODE_ENV=production
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:8080/config.json', { signal: AbortSignal.timeout(3000) }); process.exit(r.ok ? 0 : 1);"]
ENTRYPOINT ["bun", "server/serve.js"]
