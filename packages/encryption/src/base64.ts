const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_DIGITS = new Int8Array(128).fill(-1);
for (let digit = 0; digit < BASE64_ALPHABET.length; digit += 1) {
  BASE64_DIGITS[BASE64_ALPHABET.charCodeAt(digit)] = digit;
}

const getBase64Padding = (length: number) => {
  const remainder = length % 4;

  if (remainder === 0) {
    return 0;
  }

  return 4 - remainder;
};

export const encodeBase64 = (bytes: Uint8Array) => {
  let output = "";

  for (let index = 0; index < bytes.length; index += 3) {
    const byte1 = bytes[index] ?? 0;
    const byte2 = bytes[index + 1] ?? 0;
    const byte3 = bytes[index + 2] ?? 0;
    const chunk = (byte1 << 16) | (byte2 << 8) | byte3;

    output += BASE64_ALPHABET[(chunk >> 18) & 63];
    output += BASE64_ALPHABET[(chunk >> 12) & 63];
    output += index + 1 < bytes.length ? BASE64_ALPHABET[(chunk >> 6) & 63] : "=";
    output += index + 2 < bytes.length ? BASE64_ALPHABET[chunk & 63] : "=";
  }

  return output;
};

export const decodeBase64 = (value: string) => {
  const sanitizedValue = value.replace(/\s+/g, "");
  const paddingStartIndex = sanitizedValue.indexOf("=");

  if (sanitizedValue.length % 4 === 1) {
    throw new Error("Invalid base64 value.");
  }

  if (paddingStartIndex !== -1) {
    const padding = sanitizedValue.slice(paddingStartIndex);

    if (padding.length > 2 || padding !== "=".repeat(padding.length)) {
      throw new Error("Invalid base64 value.");
    }
  }

  const paddingLength = paddingStartIndex === -1 ? getBase64Padding(sanitizedValue.length) : 0;
  const paddedValue = `${sanitizedValue}${"=".repeat(paddingLength)}`;

  if (paddedValue.length % 4 !== 0) {
    throw new Error("Invalid base64 value.");
  }

  const digits =
    paddedValue.length - (paddedValue.endsWith("==") ? 2 : paddedValue.endsWith("=") ? 1 : 0);
  const output = new Uint8Array(Math.floor((digits * 3) / 4));
  let outputIndex = 0;
  let bits = 0;
  let bitCount = 0;

  for (let index = 0; index < digits; index += 1) {
    const digit = BASE64_DIGITS[paddedValue.charCodeAt(index)] ?? -1;
    if (digit === -1) throw new Error("Invalid base64 value.");
    bits = ((bits << 6) | digit) & 0xfff;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      output[outputIndex] = bits >> bitCount;
      outputIndex += 1;
    }
  }

  if ((bits & ((1 << bitCount) - 1)) !== 0) {
    throw new Error("Invalid base64 value.");
  }

  return output;
};

export const encodeBase64Url = (bytes: Uint8Array) =>
  encodeBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const decodeBase64Url = (value: string) =>
  decodeBase64(value.replace(/-/g, "+").replace(/_/g, "/"));
