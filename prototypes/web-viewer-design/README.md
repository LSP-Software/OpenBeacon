# Web viewer design prototype

Throwaway mockups for "Web viewer design" (OPE-417). Never merged.

- `png/final-*.jpg`: the locked direction, every screen, light and dark, desktop and phone.
- `png/mix-*.jpg`, `png/1-*`, `png/2-*`, `png/3-*`: the earlier rounds the direction came from.
- `round-1/`: the first three options, before the redraw.

To redraw: `bun build.ts` writes `out/*.html`, then `node render.mjs final-` screenshots them into `png/`. `render.mjs` and `sheet.mjs` need `playwright-core` and a Chromium on the machine.

The map pictures are rendered from the app's own map style over central London.
