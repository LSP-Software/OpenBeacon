import { sha256 } from "@noble/hashes/sha2.js";
import { x25519 } from "@noble/curves/ed25519.js";
import z from "zod";
import { decodeBase64, decodeBase64Url, encodeBase64, encodeBase64Url } from "./base64.ts";
import { openAuthPsk, sealAuthPsk } from "./hpke.ts";
import { getHistoryPublicKey } from "./recovery.ts";
import {
  DevicePrivateKeyMaterial,
  HistoryPrivateKeyMaterial,
  ViewerLinkPrivateKeyMaterial,
} from "./sensitive.ts";

const VIEWER_LINK_CONTEXT = "openbeacon.viewer-link.v1";
const VIEWER_LINK_CODE_VERSION = 1;
const VIEWER_LINK_CODE_PREFIX = `openbeacon-viewer:${VIEWER_LINK_CODE_VERSION}:`;
const KEY_LENGTH = 32;
const textEncoder = new TextEncoder();

const handoverSchema = z
  .object({
    devicePrivateKey: z.string().min(1).max(64),
    historyKeys: z
      .array(
        z
          .object({
            privateKey: z.string().min(1).max(64),
            version: z.number().int().positive(),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
    v: z.literal(1),
  })
  .strict();

const getInfo = ({
  deviceId,
  linkId,
  userId,
}: {
  deviceId: string;
  linkId: string;
  userId: string;
}) => textEncoder.encode(JSON.stringify([VIEWER_LINK_CONTEXT, linkId, userId, deviceId]));

const ensureKeyLength = (bytes: Uint8Array) => {
  if (bytes.length !== KEY_LENGTH) throw new Error("Invalid viewer link key length.");
  return bytes;
};

export const hashViewerCollectToken = (collectToken: string) =>
  encodeBase64Url(sha256(ensureKeyLength(decodeBase64Url(collectToken))));

export const formatViewerLinkCode = ({
  collectTokenHash,
  linkId,
  publicKey,
  secret,
  server,
}: {
  collectTokenHash: string;
  linkId: string;
  publicKey: string;
  secret: Uint8Array;
  server: string;
}) =>
  `${VIEWER_LINK_CODE_PREFIX}${linkId}:${encodeBase64Url(ensureKeyLength(decodeBase64(publicKey)))}:${encodeBase64Url(ensureKeyLength(secret))}:${encodeBase64Url(ensureKeyLength(decodeBase64Url(collectTokenHash)))}:${server}`;

export const createViewerLinkRequest = ({ server }: { server: string }) => {
  const keyPair = x25519.keygen();
  const secret = globalThis.crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  const collectToken = encodeBase64Url(
    globalThis.crypto.getRandomValues(new Uint8Array(KEY_LENGTH)),
  );
  const linkId = globalThis.crypto.randomUUID();
  return {
    code: formatViewerLinkCode({
      collectTokenHash: hashViewerCollectToken(collectToken),
      linkId,
      publicKey: encodeBase64(keyPair.publicKey),
      secret,
      server,
    }),
    collectToken,
    linkId,
    privateKey: new ViewerLinkPrivateKeyMaterial(keyPair.secretKey),
    secret,
  };
};

export const parseViewerLinkCode = (code: string) => {
  const match =
    /^openbeacon-viewer:1:([0-9A-Fa-f-]{36}):([A-Za-z0-9_-]{43}):([A-Za-z0-9_-]{43}):([A-Za-z0-9_-]{43}):(\S{1,200})$/.exec(
      code.trim(),
    );
  if (
    !match?.[1] ||
    !match[2] ||
    !match[3] ||
    !match[4] ||
    !match[5] ||
    !z.uuid().safeParse(match[1]).success
  ) {
    return null;
  }
  try {
    return {
      collectTokenHash: match[4],
      linkId: match[1].toLowerCase(),
      publicKey: encodeBase64(ensureKeyLength(decodeBase64Url(match[2]))),
      secret: ensureKeyLength(decodeBase64Url(match[3])),
      server: match[5],
    };
  } catch {
    return null;
  }
};

export const isNewerViewerLinkCode = (code: string) => {
  const version = /^openbeacon-viewer:(\d{1,6}):/.exec(code.trim())?.[1];
  return version !== undefined && Number(version) > VIEWER_LINK_CODE_VERSION;
};

export const sealViewerLinkHandover = ({
  deviceId,
  devicePrivateKey,
  ephemeralPrivateKey,
  historyKeys,
  linkId,
  secret,
  userId,
  viewerPublicKey,
}: {
  deviceId: string;
  devicePrivateKey: DevicePrivateKeyMaterial;
  ephemeralPrivateKey?: Uint8Array;
  historyKeys: { privateKey: HistoryPrivateKeyMaterial; version: number }[];
  linkId: string;
  secret: Uint8Array;
  userId: string;
  viewerPublicKey: string;
}) => {
  const plaintext = handoverSchema.parse({
    devicePrivateKey: encodeBase64(devicePrivateKey.expose()),
    historyKeys: historyKeys
      .slice()
      .sort((left, right) => left.version - right.version)
      .map(({ privateKey, version }) => ({
        privateKey: encodeBase64(privateKey.expose()),
        version,
      })),
    v: 1,
  });
  const sealed = sealAuthPsk({
    aad: new Uint8Array(),
    info: getInfo({ deviceId, linkId, userId }),
    plaintext: textEncoder.encode(JSON.stringify(plaintext)),
    psk: ensureKeyLength(secret),
    pskId: textEncoder.encode(VIEWER_LINK_CONTEXT),
    recipientPublicKey: ensureKeyLength(decodeBase64(viewerPublicKey)),
    senderPrivateKey: devicePrivateKey.expose(),
    ...(ephemeralPrivateKey === undefined ? {} : { ephemeralPrivateKey }),
  });
  return { ciphertext: encodeBase64(sealed.ciphertext), enc: encodeBase64(sealed.enc) };
};

export const openViewerLinkHandover = ({
  currentHistoryKeyVersion,
  deviceId,
  devicePublicKey,
  linkId,
  publishedHistoryKeys,
  sealed,
  secret,
  userId,
  viewerPrivateKey,
}: {
  currentHistoryKeyVersion: number;
  deviceId: string;
  devicePublicKey: string;
  linkId: string;
  publishedHistoryKeys: { publicKey: string; version: number }[];
  sealed: { ciphertext: string; enc: string };
  secret: Uint8Array;
  userId: string;
  viewerPrivateKey: ViewerLinkPrivateKeyMaterial;
}) => {
  const plaintext = openAuthPsk({
    aad: new Uint8Array(),
    ciphertext: decodeBase64(sealed.ciphertext),
    enc: ensureKeyLength(decodeBase64(sealed.enc)),
    info: getInfo({ deviceId, linkId, userId }),
    psk: ensureKeyLength(secret),
    pskId: textEncoder.encode(VIEWER_LINK_CONTEXT),
    recipientPrivateKey: viewerPrivateKey.expose(),
    senderPublicKey: ensureKeyLength(decodeBase64(devicePublicKey)),
  });
  const handover = handoverSchema.parse(JSON.parse(new TextDecoder().decode(plaintext)));
  const devicePrivateKey = new DevicePrivateKeyMaterial(
    ensureKeyLength(decodeBase64(handover.devicePrivateKey)),
  );
  if (encodeBase64(x25519.getPublicKey(devicePrivateKey.expose())) !== devicePublicKey) {
    throw new Error("The handed-over Device key doesn't match the phone that linked it.");
  }
  const versions = new Set(handover.historyKeys.map(({ version }) => version));
  if (versions.size !== handover.historyKeys.length) {
    throw new Error("The handover repeats a History key version.");
  }
  if (!versions.has(currentHistoryKeyVersion)) {
    throw new Error("The handover is missing the current History key.");
  }
  return {
    devicePrivateKey,
    historyKeys: handover.historyKeys.map(({ privateKey, version }) => {
      const key = new HistoryPrivateKeyMaterial(ensureKeyLength(decodeBase64(privateKey)));
      const published = publishedHistoryKeys.find((historyKey) => historyKey.version === version);
      if (!published || getHistoryPublicKey(key) !== published.publicKey) {
        throw new Error("A handed-over History key doesn't match your account.");
      }
      return { privateKey: key, version };
    }),
  };
};
