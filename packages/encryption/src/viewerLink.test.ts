import { describe, expect, test } from "bun:test";
import { sealAuthPsk } from "./hpke.ts";
import {
  createDeviceKeyPair,
  createHistoryKeyPair,
  createViewerLinkRequest,
  decodeBase64,
  encodeBase64,
  formatViewerLinkCode,
  hashViewerCollectToken,
  isNewerViewerLinkCode,
  openViewerLinkHandover,
  parseViewerLinkCode,
  sealViewerLinkHandover,
} from "./index.ts";

const server = "https://api.openbeacon.net";
const phone = createDeviceKeyPair();
const historyV1 = createHistoryKeyPair();
const historyV2 = createHistoryKeyPair();
const request = createViewerLinkRequest({ server });
const scanned = parseViewerLinkCode(request.code);
if (!scanned) throw new Error("The viewer's own code didn't parse.");
const bound = { deviceId: "device-phone", linkId: request.linkId, userId: "user-1" };

const seal = (overrides: Partial<Parameters<typeof sealViewerLinkHandover>[0]> = {}) =>
  sealViewerLinkHandover({
    ...bound,
    devicePrivateKey: phone.privateKey,
    historyKeys: [
      { privateKey: historyV1.privateKey, version: 1 },
      { privateKey: historyV2.privateKey, version: 2 },
    ],
    secret: scanned.secret,
    viewerPublicKey: scanned.publicKey,
    ...overrides,
  });

const open = (
  sealed: { ciphertext: string; enc: string },
  overrides: Partial<Parameters<typeof openViewerLinkHandover>[0]> = {},
) =>
  openViewerLinkHandover({
    ...bound,
    currentHistoryKeyVersion: 2,
    devicePublicKey: phone.publicKey,
    publishedHistoryKeys: [
      { publicKey: historyV1.publicKey, version: 1 },
      { publicKey: historyV2.publicKey, version: 2 },
    ],
    sealed,
    secret: request.secret,
    viewerPrivateKey: request.privateKey,
    ...overrides,
  });

const sealPlaintext = (plaintext: unknown, devicePrivateKey = phone.privateKey) => {
  const sealed = sealAuthPsk({
    aad: new Uint8Array(),
    info: new TextEncoder().encode(
      JSON.stringify(["openbeacon.viewer-link.v1", bound.linkId, bound.userId, bound.deviceId]),
    ),
    plaintext: new TextEncoder().encode(JSON.stringify(plaintext)),
    psk: request.secret,
    pskId: new TextEncoder().encode("openbeacon.viewer-link.v1"),
    recipientPublicKey: decodeBase64(scanned.publicKey),
    senderPrivateKey: devicePrivateKey.expose(),
  });
  return { ciphertext: encodeBase64(sealed.ciphertext), enc: encodeBase64(sealed.enc) };
};

const flipLastByte = (value: string) => {
  const bytes = decodeBase64(value);
  bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;
  return encodeBase64(bytes);
};

describe("viewer link code", () => {
  test("carries the link id, the viewer's public key, the secret, the token hash and the server", () => {
    expect(scanned.linkId).toBe(request.linkId);
    expect(scanned.secret).toEqual(request.secret);
    expect(scanned.collectTokenHash).toBe(hashViewerCollectToken(request.collectToken));
    expect(scanned.server).toBe(server);
  });

  test("never carries the collect token", () => {
    expect(request.code).not.toContain(request.collectToken);
    expect(scanned.collectTokenHash).not.toBe(request.collectToken);
  });

  test("keeps a server address with a port", () => {
    const code = formatViewerLinkCode({
      collectTokenHash: scanned.collectTokenHash,
      linkId: request.linkId,
      publicKey: scanned.publicKey,
      secret: scanned.secret,
      server: "https://beacon.example:8443",
    });

    expect(parseViewerLinkCode(code)?.server).toBe("https://beacon.example:8443");
  });

  test("refuses codes that aren't viewer links", () => {
    expect(parseViewerLinkCode("https://example.com")).toBeNull();
    expect(
      parseViewerLinkCode(request.code.replace("openbeacon-viewer:1:", "openbeacon-link:1:")),
    ).toBeNull();
    expect(parseViewerLinkCode(request.code.replace(`:${server}`, ""))).toBeNull();
    expect(
      parseViewerLinkCode(
        request.code.replace(request.linkId, "not-a-uuid-not-a-uuid-not-a-uuid-00"),
      ),
    ).toBeNull();
  });

  test("refuses a code whose key or secret isn't canonical base64url instead of throwing", () => {
    const withLastCharacter = (part: 3 | 4, last: string) => {
      const parts = request.code.split(":");
      parts[part] = `${parts[part]?.slice(0, 42)}${last}`;
      return parts.join(":");
    };
    for (const part of [3, 4] as const) {
      expect(parseViewerLinkCode(withLastCharacter(part, "A"))).not.toBeNull();
      expect(parseViewerLinkCode(withLastCharacter(part, "B"))).toBeNull();
      expect(parseViewerLinkCode(withLastCharacter(part, "_"))).toBeNull();
    }
  });

  test("tells a code from a newer web viewer apart from one that isn't a web viewer code", () => {
    expect(
      isNewerViewerLinkCode(request.code.replace("openbeacon-viewer:1:", "openbeacon-viewer:2:")),
    ).toBe(true);
    expect(isNewerViewerLinkCode("openbeacon-viewer:12:anything")).toBe(true);
    expect(isNewerViewerLinkCode(request.code)).toBe(false);
    expect(isNewerViewerLinkCode("openbeacon-viewer:0:anything")).toBe(false);
    expect(isNewerViewerLinkCode("openbeacon-link:2:anything")).toBe(false);
    expect(isNewerViewerLinkCode("https://example.com")).toBe(false);
  });

  test("hashes the collect token the same way every time", () => {
    expect(hashViewerCollectToken(request.collectToken)).toBe(
      hashViewerCollectToken(request.collectToken),
    );
    expect(hashViewerCollectToken(createViewerLinkRequest({ server }).collectToken)).not.toBe(
      hashViewerCollectToken(request.collectToken),
    );
  });
});

describe("viewer link handover", () => {
  test("hands over the Device key and every History key version", () => {
    const opened = open(seal());

    expect(encodeBase64(opened.devicePrivateKey.expose())).toBe(
      encodeBase64(phone.privateKey.expose()),
    );
    expect(opened.historyKeys.map(({ version }) => version)).toEqual([1, 2]);
    expect(encodeBase64(opened.historyKeys[1]?.privateKey.expose() ?? new Uint8Array())).toBe(
      encodeBase64(historyV2.privateKey.expose()),
    );
  });

  test("doesn't open without the QR code's secret", () => {
    const otherSecret = createViewerLinkRequest({ server }).secret;

    expect(() => open(seal(), { secret: otherSecret })).toThrow();
    expect(() => open(seal({ secret: otherSecret }))).toThrow();
  });

  test("doesn't open with another viewer's key", () => {
    const other = createViewerLinkRequest({ server });

    expect(() => open(seal(), { viewerPrivateKey: other.privateKey })).toThrow();
    expect(() =>
      open(seal({ viewerPublicKey: parseViewerLinkCode(other.code)?.publicKey ?? "" })),
    ).toThrow();
  });

  test("doesn't open a tampered handover", () => {
    const sealed = seal();

    expect(() => open({ ...sealed, ciphertext: flipLastByte(sealed.ciphertext) })).toThrow();
    expect(() => open({ ...sealed, enc: flipLastByte(sealed.enc) })).toThrow();
  });

  test("doesn't open a handover bound to another link, account or device", () => {
    const sealed = seal();

    expect(() => open(sealed, { linkId: createViewerLinkRequest({ server }).linkId })).toThrow();
    expect(() => open(seal({ linkId: createViewerLinkRequest({ server }).linkId }))).toThrow();
    expect(() => open(sealed, { userId: "user-2" })).toThrow();
    expect(() => open(sealed, { deviceId: "device-other" })).toThrow();
  });

  test("doesn't open when the server names another phone as the sender", () => {
    expect(() => open(seal(), { devicePublicKey: createDeviceKeyPair().publicKey })).toThrow();
  });

  test("rejects a Device key that isn't the sending phone's", () => {
    const stranger = createDeviceKeyPair();
    const sealed = sealPlaintext({
      devicePrivateKey: encodeBase64(stranger.privateKey.expose()),
      historyKeys: [{ privateKey: encodeBase64(historyV2.privateKey.expose()), version: 2 }],
      v: 1,
    });

    expect(() => open(sealed)).toThrow("doesn't match the phone");
  });

  test("rejects History keys that don't match the account", () => {
    const stranger = createHistoryKeyPair();
    const current = { privateKey: historyV2.privateKey, version: 2 };

    expect(() =>
      open(seal({ historyKeys: [{ privateKey: stranger.privateKey, version: 1 }, current] })),
    ).toThrow("doesn't match your account");
    expect(() =>
      open(seal({ historyKeys: [{ privateKey: historyV1.privateKey, version: 1 }] })),
    ).toThrow("missing the current History key");
  });

  test("rejects a handover that breaks the strict format", () => {
    const device = encodeBase64(phone.privateKey.expose());
    const v2 = { privateKey: encodeBase64(historyV2.privateKey.expose()), version: 2 };

    expect(() =>
      open(sealPlaintext({ devicePrivateKey: device, historyKeys: [v2], v: 2 })),
    ).toThrow();
    expect(() =>
      open(sealPlaintext({ devicePrivateKey: device, historyKeys: [], v: 1 })),
    ).toThrow();
    expect(() => open(sealPlaintext({ historyKeys: [v2], v: 1 }))).toThrow();
    expect(() =>
      open(sealPlaintext({ devicePrivateKey: device, extra: true, historyKeys: [v2], v: 1 })),
    ).toThrow();
    expect(() =>
      open(sealPlaintext({ devicePrivateKey: device, historyKeys: [v2, v2], v: 1 })),
    ).toThrow("repeats a History key version");
  });
});
