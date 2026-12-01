import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

test("zod never tries to compile code, so the page's CSP reports nothing", async () => {
  let compiled = 0;
  globalThis.Function = new Proxy(Function, {
    apply: (target, self, args) => {
      compiled += 1;
      return Reflect.apply(target, self, args);
    },
    construct: (target, args) => {
      compiled += 1;
      return Reflect.construct(target, args);
    },
  });

  await import("./jitlessZod.ts");
  const { accountNoticesSyncSchema } = await import("@openbeacon/schemas");
  const { z } = await import("zod");
  z.object({ name: z.string() }).parse({ name: "Nan" });
  accountNoticesSyncSchema.safeParse({});

  expect(compiled).toBe(0);
});

test("the web viewer turns zod's compiling off before anything else loads", async () => {
  const main = await readFile(join(import.meta.dir, "main.tsx"), "utf8");
  expect(main.split("\n")[0]).toBe('import "./jitlessZod.ts";');
});
