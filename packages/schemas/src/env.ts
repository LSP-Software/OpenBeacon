import { z } from "zod";

export const optionalEnvString = z.preprocess((value) => {
  if (typeof value !== "string") {
    return value;
  }

  const trimmedValue = value.trim();
  return trimmedValue.length > 0 ? trimmedValue : undefined;
}, z.string().min(1).optional());

export const serverNameSchema = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().min(1).max(100).default("OpenBeacon"),
);

export const isLocalDevelopmentHost = (hostname: string) =>
  hostname === "localhost" ||
  hostname.endsWith(".localhost") ||
  hostname === "[::1]" ||
  hostname === "10.0.2.2" ||
  /^127\.\d+\.\d+\.\d+$/.test(hostname);

export const viewerOriginSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z
    .url({ protocol: /^https?$/ })
    .refine(
      (value) => {
        const url = URL.parse(value);
        return (
          url !== null &&
          url.username === "" &&
          url.password === "" &&
          url.pathname === "/" &&
          url.search === "" &&
          url.hash === "" &&
          !url.hostname.includes("*")
        );
      },
      {
        message:
          "VIEWER_ORIGIN must be an origin such as https://viewer.example.com, with no path or wildcard",
      },
    )
    .refine(
      (value) => {
        const url = URL.parse(value);
        return url !== null && (url.protocol === "https:" || isLocalDevelopmentHost(url.hostname));
      },
      { message: "VIEWER_ORIGIN must use https unless it's a localhost address" },
    )
    .transform((value) => new URL(value).origin)
    .optional(),
);
