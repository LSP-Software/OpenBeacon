import { describe, expect, mock, test } from "bun:test";
import {
  createDeviceKeyPair,
  createHistoryKeyPair,
  sealPersonalData,
  sealPersonalDataForHistoryKey,
} from "@openbeacon/encryption";
import { createPersonalDataReader, openGroupColor, openNickname } from "./personalData.ts";

const deviceKey = createDeviceKeyPair();
const historyKey = createHistoryKeyPair();
const historyV2 = { publicKey: historyKey.publicKey, version: 2 };

const reader = ({
  device = deviceKey.privateKey,
  history = historyKey.privateKey,
}: {
  device?: typeof deviceKey.privateKey | null;
  history?: typeof historyKey.privateKey | null;
} = {}) => {
  const readDeviceKey = mock(async () => device);
  const readHistoryKey = mock(async (version: number) => (version === 2 ? history : null));
  return {
    read: createPersonalDataReader({ readDeviceKey, readHistoryKey }),
    readDeviceKey,
    readHistoryKey,
  };
};

describe("personal data reader", () => {
  test("opens nicknames sealed for the History key or the old Device key", async () => {
    const { read } = reader();
    const binding = { userId: "me", groupId: "family", memberId: "sam" };
    const forHistory = sealPersonalDataForHistoryKey({
      historyKey: historyV2,
      purpose: "nickname",
      binding: ["me", "family", "sam"],
      plaintext: "Dad",
    });
    const forDevice = sealPersonalData({
      privateKey: deviceKey.privateKey,
      purpose: "nickname",
      binding: ["me", "family", "sam"],
      plaintext: "Grandad",
    });

    expect(await openNickname({ read, ...binding, sealed: forHistory })).toBe("Dad");
    expect(await openNickname({ read, ...binding, sealed: forDevice })).toBe("Grandad");
  });

  test("refuses a nickname moved to another member or group", async () => {
    const { read } = reader();
    const sealed = sealPersonalDataForHistoryKey({
      historyKey: historyV2,
      purpose: "nickname",
      binding: ["me", "family", "sam"],
      plaintext: "Dad",
    });

    await expect(
      openNickname({ read, userId: "me", groupId: "family", memberId: "alex", sealed }),
    ).rejects.toThrow();
    await expect(
      openNickname({ read, userId: "me", groupId: "friends", memberId: "sam", sealed }),
    ).rejects.toThrow();
  });

  test("gives nothing when the browser or phone lacks the key", async () => {
    const { read } = reader({ device: null, history: null });
    const forHistory = sealPersonalDataForHistoryKey({
      historyKey: historyV2,
      purpose: "group-color",
      binding: ["me", "family"],
      plaintext: "#2A9D8F",
    });
    const forDevice = sealPersonalData({
      privateKey: deviceKey.privateKey,
      purpose: "group-color",
      binding: ["me", "family"],
      plaintext: "#2A9D8F",
    });

    expect(
      await openGroupColor({ read, userId: "me", groupId: "family", sealed: forHistory }),
    ).toBe(null);
    expect(await openGroupColor({ read, userId: "me", groupId: "family", sealed: forDevice })).toBe(
      null,
    );
  });

  test("opens palette colours and ignores anything else", async () => {
    const { read } = reader();
    const seal = (plaintext: string) =>
      sealPersonalDataForHistoryKey({
        historyKey: historyV2,
        purpose: "group-color",
        binding: ["me", "family"],
        plaintext,
      });

    expect(
      await openGroupColor({ read, userId: "me", groupId: "family", sealed: seal("#2A9D8F") }),
    ).toBe("#2A9D8F");
    expect(
      await openGroupColor({ read, userId: "me", groupId: "family", sealed: seal("#000000") }),
    ).toBeNull();
  });

  test("reads the Device key once however many records it opens", async () => {
    const { read, readDeviceKey } = reader();
    const sealed = sealPersonalData({
      privateKey: deviceKey.privateKey,
      purpose: "nickname",
      binding: ["me", "family", "sam"],
      plaintext: "Dad",
    });

    await openNickname({ read, userId: "me", groupId: "family", memberId: "sam", sealed });
    await openNickname({ read, userId: "me", groupId: "family", memberId: "sam", sealed });

    expect(readDeviceKey).toHaveBeenCalledTimes(1);
  });
});
