import { afterEach, describe, expect, mock, test } from "bun:test";
import { collectLink, newLinkRequest } from "./linkFlow.ts";

const realFetch = globalThis.fetch;
const server = "https://api.test";

afterEach(() => {
  globalThis.fetch = realFetch;
});

const collectedBody = async (sharedComputer: boolean) => {
  const sent: unknown[] = [];
  globalThis.fetch = mock(async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ linked: false });
  }) as unknown as typeof fetch;
  const request = newLinkRequest(server);
  await collectLink({ onCompatibility: () => {}, request, server, sharedComputer });
  return { request, sent };
};

describe("collecting a link", () => {
  test("tells the server when this is a shared computer", async () => {
    const { request, sent } = await collectedBody(true);
    expect(sent).toEqual([
      { collectToken: request.collectToken, linkId: request.linkId, sharedComputer: true },
    ]);
  });

  test("tells the server when it isn't", async () => {
    const { sent } = await collectedBody(false);
    expect(sent).toEqual([expect.objectContaining({ sharedComputer: false })]);
  });
});
