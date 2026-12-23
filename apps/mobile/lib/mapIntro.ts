import { useMMKVString } from "react-native-mmkv";
import { z } from "zod";
import { parseJson } from "./parseJson.ts";
import { storage } from "./storage.ts";

const mapIntroSchema = z.object({
  tourOffered: z.boolean(),
  checklistOpen: z.boolean(),
  updateNowTip: z.boolean(),
});

type MapIntro = z.infer<typeof mapIntroSchema>;

const mapIntroKey = (userId: string) => `mapIntro.${userId}`;

const parseMapIntro = (stored: string | undefined): MapIntro | null => {
  if (!stored) return null;
  const parsed = mapIntroSchema.safeParse(parseJson(stored));
  return parsed.success ? parsed.data : null;
};

export const peopleTrayOpenKey = (userId: string) => `map.peopleTrayOpen.${userId}`;

export const startMapIntro = (userId: string) => {
  storage.set(peopleTrayOpenKey(userId), true);
  storage.set(
    mapIntroKey(userId),
    JSON.stringify({
      tourOffered: true,
      checklistOpen: true,
      updateNowTip: true,
    } satisfies MapIntro),
  );
};

export const finishMapIntro = (userId: string, part: keyof MapIntro) => {
  const intro = parseMapIntro(storage.getString(mapIntroKey(userId)));
  if (!intro) return;
  const next = { ...intro, [part]: false };
  if (Object.values(next).some(Boolean)) {
    storage.set(mapIntroKey(userId), JSON.stringify(next));
    return;
  }
  storage.remove(mapIntroKey(userId));
};

export const useMapIntro = (userId: string) => {
  const [stored] = useMMKVString(mapIntroKey(userId), storage);
  return parseMapIntro(stored);
};
