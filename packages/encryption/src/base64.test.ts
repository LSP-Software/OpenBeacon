import { describe, expect, test } from "bun:test";
import { decodeBase64, decodeBase64Url, encodeBase64, encodeBase64Url } from "./base64.ts";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const decodeOrNull = (value: string) => {
  try {
    return [...decodeBase64(value)];
  } catch {
    return null;
  }
};

const canonicalBytes = (value: string) => {
  const compact = value.replace(/\s+/g, "");
  const digits = compact.replace(/=+$/, "");
  const padded = digits + "=".repeat((4 - (digits.length % 4)) % 4);
  const bytes = Buffer.from(digits, "base64");
  const accepted =
    /^[A-Za-z0-9+/]*$/.test(digits) &&
    (compact === digits || compact === padded) &&
    bytes.toString("base64") === padded;
  return accepted ? [...bytes] : null;
};

describe("base64", () => {
  test("round-trips every length and byte, padded or not", () => {
    for (let length = 0; length < 300; length += 1) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 7 + length) & 255);
      const encoded = encodeBase64(bytes);
      expect(encoded).toBe(Buffer.from(bytes).toString("base64"));
      expect(decodeBase64(encoded)).toEqual(bytes);
      expect(decodeBase64(encoded.replace(/=+$/, ""))).toEqual(bytes);
      expect(decodeBase64Url(encodeBase64Url(bytes))).toEqual(bytes);
    }
  });

  test("accepts only the canonical spelling of each final group", () => {
    let accepted = 0;
    for (const first of alphabet) {
      for (const second of alphabet) {
        for (const value of [`${first}${second}`, `${first}${second}==`, `A${first}${second}=`]) {
          const decoded = decodeOrNull(value);
          expect(decoded).toEqual(canonicalBytes(value));
          if (decoded) accepted += 1;
        }
      }
    }
    expect(accepted).toBe(256 + 256 + 64 * 16);
  });

  test("rejects malformed values", () => {
    const malformed = [
      "A",
      "=",
      "==",
      "====",
      "A===",
      "AA=",
      "AAA==",
      "AAAA=",
      "AAAA==",
      "AA==AAAA",
    ];
    const badDigits = [
      "AA-A",
      "AA_A",
      "AA\u0000A",
      "AA\u007fA",
      "AA\u0080A",
      "AAéA",
      "AA😀",
      "AAŁA",
    ];
    for (const value of [...malformed, ...badDigits]) {
      expect(() => decodeBase64(value)).toThrow("Invalid base64 value.");
    }
  });

  test("ignores whitespace", () => {
    expect([...decodeBase64(" AQ\nID\t")]).toEqual([1, 2, 3]);
  });
});
