import { describe, expect, test } from "bun:test";
import { createTRPCComponents, type TRPCContext } from "../../trpc.ts";
import { createAuthProcedures } from "./base.ts";

const { t, createTRPCRouter } = createTRPCComponents();
const { publicProcedure } = createAuthProcedures({ t });
const router = createTRPCRouter({
  groupMembership: createTRPCRouter({
    colors: publicProcedure.query(() => "read"),
    list: publicProcedure.mutation(() => "written"),
  }),
  account: createTRPCRouter({
    version: publicProcedure.query(() => "read"),
  }),
});
const callerFor = (viewer: boolean) =>
  router.createCaller({ viewer, session: null } as TRPCContext);
const readOnly = { code: "FORBIDDEN", message: "A web viewer can only read." };

describe("the web viewer gate", () => {
  test("lets a web viewer run a query on the allowlist", async () => {
    await expect(callerFor(true).groupMembership.colors()).resolves.toBe("read");
  });

  test("refuses a web viewer a query that isn't on the allowlist", async () => {
    await expect(callerFor(true).account.version()).rejects.toMatchObject(readOnly);
  });

  test("refuses a web viewer a mutation even when its path is on the allowlist", async () => {
    await expect(callerFor(true).groupMembership.list()).rejects.toMatchObject(readOnly);
    await expect(callerFor(false).groupMembership.list()).resolves.toBe("written");
  });
});
