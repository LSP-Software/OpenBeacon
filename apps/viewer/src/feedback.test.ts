import { afterEach, expect, mock, spyOn, test } from "bun:test";
import superjson from "superjson";
import { sendFeedback } from "./feedback.ts";

afterEach(() => {
  mock.restore();
});

test("sends feedback to the hosted service without the viewer's cookie or device", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ result: { data: { json: null } } }),
  );

  await sendFeedback({ email: undefined, message: "hello", serverVersion: "1.2.3" });

  const [url, init] = request.mock.calls[0] ?? [];
  expect(String(url)).toBe("https://api.openbeacon.net/api/trpc/feedback.submit");
  expect(init?.credentials).toBe("omit");
  expect([...new Headers(init?.headers).keys()].sort()).toEqual([
    "content-type",
    "x-openbeacon-api-compatibility-level",
  ]);
  expect(superjson.parse(String(init?.body))).toEqual({
    message: "hello",
    serverVersion: "1.2.3",
    source: "WEB_VIEWER",
  });
});
