import { tryCatch } from "@openbeacon/shared";
import { z } from "zod";

const viewerKeysSchema = z
  .object({
    deviceId: z.string().min(1),
    devicePrivateKey: z.string().min(1),
    devicePublicKey: z.string().min(1),
    expiresAt: z.iso.datetime(),
    historyKeys: z.array(z.object({ privateKey: z.string().min(1), version: z.number().int() })),
    linkId: z.string().min(1),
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
const LINK_ID = "linkId";

const sealedKeysSchema = z.object({
  ciphertext: z.instanceof(ArrayBuffer),
  iv: z.instanceof(Uint8Array),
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

  const inTransaction = async <T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => () => T,
  ) => {
    const database = await openDatabase();
    const result = await tryCatch(
      new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, mode);
        const read = run(transaction.objectStore(STORE_NAME));
        transaction.oncomplete = () => resolve(read());
        transaction.onabort = () => reject(transaction.error);
      }),
    );
    database.close();
    if (result.error) throw result.error;
    return result.data;
  };

  const wipeIfLinkedTo = (linkId: unknown) =>
    inTransaction("readwrite", (store) => {
      const stored = store.get(LINK_ID);
      stored.onsuccess = () => {
        if (stored.result === linkId) store.clear();
      };
      return () => undefined;
    });

  const wipe = async (linkId: string) => {
    if (memory?.linkId === linkId) memory = null;
    await wipeIfLinkedTo(linkId);
  };

  const save = async (keys: ViewerKeys) => {
    viewerKeysSchema.parse(keys);
    if (keys.sharedComputer) {
      memory = keys;
      await inTransaction("readwrite", (store) => {
        store.clear();
        return () => undefined;
      });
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
    await inTransaction("readwrite", (store) => {
      store.clear();
      store.put(wrappingKey, WRAPPING_KEY);
      store.put({ ciphertext, iv }, SEALED_KEYS);
      store.put(keys.linkId, LINK_ID);
      return () => undefined;
    });
  };

  const load = async (): Promise<ViewerKeys | null> => {
    if (memory) return memory;
    const stored = await inTransaction("readonly", (store) => {
      const wrappingKey = store.get(WRAPPING_KEY);
      const sealedKeys = store.get(SEALED_KEYS);
      const linkId = store.get(LINK_ID);
      return () => ({
        linkId: linkId.result,
        sealed: sealedKeys.result,
        wrappingKey: wrappingKey.result,
      });
    });
    const sealed = sealedKeysSchema.safeParse(stored.sealed);
    if (!(stored.wrappingKey instanceof CryptoKey) || !sealed.success) return null;
    const opened = await tryCatch(
      crypto.subtle.decrypt(
        { name: "AES-GCM", iv: sealed.data.iv },
        stored.wrappingKey,
        sealed.data.ciphertext,
      ),
    );
    const keys = opened.error
      ? null
      : viewerKeysSchema.safeParse(JSON.parse(new TextDecoder().decode(opened.data))).data;
    if (!keys || keys.linkId !== stored.linkId) {
      await wipeIfLinkedTo(stored.linkId);
      return null;
    }
    return keys;
  };

  return { load, save, wipe };
};

export type KeyStore = ReturnType<typeof createKeyStore>;
