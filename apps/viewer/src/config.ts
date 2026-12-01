import { tryCatch } from "@openbeacon/shared";
import { z } from "zod";

const configSchema = z.object({
  server: z.url({ protocol: /^https?$/ }).transform((server) => new URL(server).origin),
  selfHosted: z.boolean(),
});

export type ViewerConfig = z.infer<typeof configSchema>;

export const loadConfig = async () => {
  const response = await tryCatch(fetch("./config.json", { cache: "no-store" }));
  if (response.error || !response.data.ok) return null;
  const body = await tryCatch<unknown>(response.data.json());
  return body.error ? null : (configSchema.safeParse(body.data).data ?? null);
};
