import { imageFileNameSchema } from "@openbeacon/schemas";

export const imageFileNameFromUrl = (url: string | null | undefined) => {
  const parsed = imageFileNameSchema.safeParse(url?.split("/").pop());
  return parsed.success ? parsed.data : null;
};
