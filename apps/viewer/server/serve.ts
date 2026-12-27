import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { hostedApiUrl } from "@openbeacon/shared";
import { z } from "zod";
import { contentSecurityPolicy } from "../src/contentSecurityPolicy.ts";

const originSchema = z
  .url({ protocol: /^https?$/ })
  .transform((url) => new URL(url))
  .refine(
    (url) => /^([a-z0-9-]+\.)*[a-z0-9-]+(:\d+)?$|^\[[0-9a-f:.]+\](:\d+)?$/.test(url.host),
    "Use a plain web address, such as https://beacon.example.com",
  )
  .transform((url) => url.origin);

const settingsSchema = z.object({
  OPENBEACON_SERVER_URL: originSchema,
  OPENBEACON_STORAGE_ORIGINS: z
    .string()
    .default("")
    .transform((value) => value.split(/[\s,]+/).filter(Boolean))
    .pipe(z.array(originSchema)),
});

const decodePath = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
};

export const readViewerSettings = (environment: Record<string, string | undefined>) =>
  settingsSchema.safeParse(environment);

export const createViewerHandler = async ({
  dist,
  settings,
}: {
  dist: string;
  settings: z.infer<typeof settingsSchema>;
}) => {
  const files = new Map<string, string>(
    (await readdir(dist, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = join(entry.parentPath, entry.name);
        return [`/${relative(dist, file).split(sep).join("/")}`, file] as const;
      }),
  );
  const index = files.get("/index.html");
  if (index) files.set("/", index);

  const server = settings.OPENBEACON_SERVER_URL;
  const selfHosted = server !== hostedApiUrl;
  const config = JSON.stringify({ server, selfHosted });
  const securityHeaders = {
    "Content-Security-Policy": `${contentSecurityPolicy([...new Set([server, hostedApiUrl, ...settings.OPENBEACON_STORAGE_ORIGINS])])}; frame-ancestors 'none'`,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Referrer-Policy": "no-referrer",
    ...(selfHosted ? {} : { "Strict-Transport-Security": "max-age=31536000" }),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  };

  const plain = (status: number, body: string, headers: Record<string, string> = {}) =>
    new Response(body, {
      status,
      headers: { ...securityHeaders, "Content-Type": "text/plain; charset=utf-8", ...headers },
    });

  const fetch = (request: Request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return plain(405, "Method not allowed", { Allow: "GET, HEAD" });
    }
    const url = URL.parse(request.url);
    if (!url) return plain(400, "Bad request");
    const path = decodePath(url.pathname);
    if (path === "/config.json") {
      return new Response(config, {
        headers: {
          ...securityHeaders,
          "Cache-Control": "no-store",
          "Content-Type": "application/json",
        },
      });
    }
    const file = path === null ? undefined : files.get(path);
    if (path === null || !file) return plain(404, "Not found");
    return new Response(Bun.file(file), {
      headers: {
        ...securityHeaders,
        "Cache-Control": path.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : file === index
            ? "no-cache"
            : "public, max-age=3600",
      },
    });
  };

  return { fetch, error: () => plain(500, "Something went wrong") };
};

if (import.meta.main) {
  const settings = readViewerSettings(process.env);
  if (!settings.success) {
    console.error(`The web viewer's settings are wrong:\n${z.prettifyError(settings.error)}`);
    process.exit(1);
  }
  const handler = await createViewerHandler({
    dist: join(import.meta.dir, "../dist"),
    settings: settings.data,
  });
  Bun.serve({ hostname: "0.0.0.0", port: 8080, development: false, ...handler });
  process.on("SIGTERM", () => process.exit(0));
  console.log(`Web viewer for ${settings.data.OPENBEACON_SERVER_URL} on port 8080`);
}
