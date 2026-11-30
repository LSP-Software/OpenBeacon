import { tryCatch } from "@openbeacon/shared";
import { z } from "zod";

const viewerKeysSchema = z
  .object({
    deviceId: z.string().min(1),
    devicePrivateKey: z.string().min(1),
    devicePublicKey: z.string().min(1),
    expiresAt: z.iso.datetime(),
    historyKeys: z.array(z.object({ privateKey: z.string().min(1), version: z.number().int() })),
    linkedAt: z.iso.datetime(),
    phoneName: z.string().nullable(),
    server: z.string().min(1),
    sharedComputer: z.boolean(),
    userId: z.string().min(1),
  })
  .strict();

export type ViewerKeys = z.infer<typeof viewerKeysSchema>;

const DATABASE_NAME = "openbeacon-viewer";
const STORE_NAME = "keys";
const WRAPPING_KEY = "wrappingKey";
const SEALED_KEYS = "sealedKeys";

const sealedKeysSchema = z.object({
  ciphertext: z.instanceof(ArrayBuffer),
  iv: z.instanceof(Uint8Array),
});

const request = <T>(run: () => IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    const pending = run();
    pending.onsuccess = () => resolve(pending.result);
    pending.onerror = () => reject(pending.error);
  });

export const createKeyStore = ({ indexedDB }: { indexedDB: IDBFactory }) => {
  let memory: ViewerKeys | null = null;

  const openDatabase = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(DATABASE_NAME, 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore(STORE_NAME);
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });

  const withStore = async <T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ) => {
    const database = await openDatabase();
    const result = await tryCatch(
      request(() => run(database.transaction(STORE_NAME, mode).objectStore(STORE_NAME))),
    );
    database.close();
    if (result.error) throw result.error;
    return result.data;
  };

  const wipeStorage = () => withStore("readwrite", (store) => store.clear());

  const wipe = async () => {
    memory = null;
    await wipeStorage();
  };

  const save = async (keys: ViewerKeys) => {
    viewerKeysSchema.parse(keys);
    await wipeStorage();
    if (keys.sharedComputer) {
      memory = keys;
      return;
    }
    memory = null;
    const wrappingKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      wrappingKey,
      new TextEncoder().encode(JSON.stringify(keys)),
    );
    await withStore("readwrite", (store) => store.put(wrappingKey, WRAPPING_KEY));
    await withStore("readwrite", (store) => store.put({ ciphertext, iv }, SEALED_KEYS));
  };

  const load = async (): Promise<ViewerKeys | null> => {
    if (memory) return memory;
    const wrappingKey = await withStore("readonly", (store) => store.get(WRAPPING_KEY));
    const sealed = sealedKeysSchema.safeParse(
      await withStore("readonly", (store) => store.get(SEALED_KEYS)),
    );
    if (!(wrappingKey instanceof CryptoKey) || !sealed.success) return null;
    const opened = await tryCatch(
      crypto.subtle.decrypt(
        { name: "AES-GCM", iv: sealed.data.iv },
        wrappingKey,
        sealed.data.ciphertext,
      ),
    );
    const keys = opened.error
      ? null
      : viewerKeysSchema.safeParse(JSON.parse(new TextDecoder().decode(opened.data))).data;
    if (!keys) {
      await wipeStorage();
      return null;
    }
    return keys;
  };

  return { load, save, wipe };
};

export type KeyStore = ReturnType<typeof createKeyStore>;
