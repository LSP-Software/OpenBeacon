import { describe, expect, test } from "bun:test";
import { IDBFactory } from "fake-indexeddb";
import { createKeyStore, type ViewerKeys } from "./keyStore.ts";

const keys = (overrides: Partial<ViewerKeys> = {}): ViewerKeys => ({
  deviceId: "device-1",
  devicePrivateKey: "c2VjcmV0LWRldmljZS1rZXktYnl0ZXMtMDEyMzQ1Njc4OQ==",
  devicePublicKey: "cHVibGljLWRldmljZS1rZXk=",
  expiresAt: "2026-12-30T12:00:00.000Z",
  historyKeys: [{ privateKey: "c2VjcmV0LWhpc3Rvcnkta2V5", version: 1 }],
  linkId: "link-1",
  linkedAt: "2026-11-30T12:00:00.000Z",
  phoneName: "Sam’s Pixel 8",
  server: "https://api.openbeacon.net",
  sharedComputer: false,
  userId: "user-1",
  ...overrides,
});

const readAll = async (indexedDB: IDBFactory) => {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open("openbeacon-viewer", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("keys");
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  const store = () => database.transaction("keys").objectStore("keys");
  const [names, values] = await Promise.all([
    new Promise<IDBValidKey[]>((resolve) => {
      const pending = store().getAllKeys();
      pending.onsuccess = () => resolve(pending.result);
    }),
    new Promise<unknown[]>((resolve) => {
      const pending = store().getAll();
      pending.onsuccess = () => resolve(pending.result);
    }),
  ]);
  database.close();
  return Object.fromEntries(names.map((name, index) => [String(name), values[index]]));
};

const writeRaw = async (indexedDB: IDBFactory, name: string, value: unknown) => {
  const database = await new Promise<IDBDatabase>((resolve) => {
    const opening = indexedDB.open("openbeacon-viewer", 1);
    opening.onsuccess = () => resolve(opening.result);
  });
  await new Promise((resolve) => {
    const transaction = database.transaction("keys", "readwrite");
    transaction.objectStore("keys").put(value, name);
    transaction.oncomplete = resolve;
  });
  database.close();
};

describe("key store", () => {
  test("wraps the keys under a non-extractable key before writing them", async () => {
    const indexedDB = new IDBFactory();
    await createKeyStore({ indexedDB }).save(keys());

    const stored = await readAll(indexedDB);
    expect(Object.keys(stored).sort()).toEqual(["linkId", "sealedKeys", "wrappingKey"]);
    expect(stored["linkId"]).toBe("link-1");
    const wrappingKey = stored["wrappingKey"];
    expect(wrappingKey).toBeInstanceOf(CryptoKey);
    expect((wrappingKey as CryptoKey).extractable).toBe(false);
    const sealed = stored["sealedKeys"] as { ciphertext: ArrayBuffer };
    const text = new TextDecoder("latin1").decode(sealed.ciphertext);
    expect(text).not.toContain(keys().devicePrivateKey);
    expect(text).not.toContain("privateKey");
  });

  test("unwraps the same keys after a reload", async () => {
    const indexedDB = new IDBFactory();
    await createKeyStore({ indexedDB }).save(keys());

    expect(await createKeyStore({ indexedDB }).load()).toEqual(keys());
  });

  test("wipes stored keys it can't open", async () => {
    const indexedDB = new IDBFactory();
    await createKeyStore({ indexedDB }).save(keys());
    const stored = await readAll(indexedDB);
    const sealed = stored["sealedKeys"] as { ciphertext: ArrayBuffer; iv: Uint8Array };
    const ciphertext = new Uint8Array(sealed.ciphertext.slice(0));
    ciphertext[0] = (ciphertext[0] ?? 0) ^ 1;
    await writeRaw(indexedDB, "sealedKeys", { ciphertext: ciphertext.buffer, iv: sealed.iv });

    expect(await createKeyStore({ indexedDB }).load()).toBeNull();
    expect(await readAll(indexedDB)).toEqual({});
  });

  test("wipe removes the keys and the wrapping key", async () => {
    const indexedDB = new IDBFactory();
    const store = createKeyStore({ indexedDB });
    await store.save(keys());

    await store.wipe("link-1");

    expect(await store.load()).toBeNull();
    expect(await readAll(indexedDB)).toEqual({});
  });

  test("a shared computer keeps the keys in this tab's memory only", async () => {
    const indexedDB = new IDBFactory();
    const store = createKeyStore({ indexedDB });
    await store.save(keys());

    await store.save(keys({ linkId: "link-2", sharedComputer: true }));

    expect(await readAll(indexedDB)).toEqual({});
    expect(await store.load()).toEqual(keys({ linkId: "link-2", sharedComputer: true }));
    expect(await createKeyStore({ indexedDB }).load()).toBeNull();
    await store.wipe("link-2");
    expect(await store.load()).toBeNull();
  });

  test("a tab only wipes the keys of its own link, never ones another tab saved since", async () => {
    const indexedDB = new IDBFactory();
    const oldTab = createKeyStore({ indexedDB });
    const newTab = createKeyStore({ indexedDB });
    await oldTab.save(keys());
    await newTab.save(keys({ deviceId: "device-2", linkId: "link-2" }));

    await oldTab.wipe("link-1");

    expect(await createKeyStore({ indexedDB }).load()).toEqual(
      keys({ deviceId: "device-2", linkId: "link-2" }),
    );
  });

  test("a wipe that races another tab saving new keys never loses them", async () => {
    for (const order of ["wipe first", "save first", "together"] as const) {
      const indexedDB = new IDBFactory();
      const oldTab = createKeyStore({ indexedDB });
      const newTab = createKeyStore({ indexedDB });
      const newKeys = keys({ deviceId: "device-2", linkId: "link-2" });
      await oldTab.save(keys());

      if (order === "wipe first") {
        await oldTab.wipe("link-1");
        await newTab.save(newKeys);
      } else if (order === "save first") {
        await newTab.save(newKeys);
        await oldTab.wipe("link-1");
      } else {
        await Promise.all([newTab.save(newKeys), oldTab.wipe("link-1")]);
      }

      expect({ order, loaded: await createKeyStore({ indexedDB }).load() }).toEqual({
        order,
        loaded: newKeys,
      });
    }
  });

  test("refuses keys with missing fields", async () => {
    const store = createKeyStore({ indexedDB: new IDBFactory() });
    const { deviceId: _, ...withoutDevice } = keys();

    await expect(store.save(withoutDevice as ViewerKeys)).rejects.toThrow();
  });
});
