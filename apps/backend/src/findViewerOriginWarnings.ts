const domainOf = ({ hostname }: URL) =>
  hostname.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
    ? hostname
    : hostname.split(".").slice(-2).join(".");

export const findViewerOriginWarnings = ({
  BETTER_AUTH_URL,
  VIEWER_ORIGIN,
}: {
  BETTER_AUTH_URL: string;
  VIEWER_ORIGIN: string | undefined;
}) => {
  if (!VIEWER_ORIGIN) return [];
  const server = new URL(BETTER_AUTH_URL);
  const viewer = new URL(VIEWER_ORIGIN);
  if (viewer.origin === server.origin) {
    return [
      `VIEWER_ORIGIN is ${viewer.origin}, this server's own address, so phones send people there instead of to ${server.origin}/viewer. Leave VIEWER_ORIGIN empty when the web viewer is served at /viewer on this server.`,
    ];
  }
  if (domainOf(viewer) !== domainOf(server)) {
    return [
      `VIEWER_ORIGIN is ${viewer.origin}, which isn't on the same domain as this server (${server.origin}). Browsers don't keep a web viewer's sign-in from another domain, so linking a web viewer won't work. Use an address on this server's domain, such as https://viewer.example.com for https://api.example.com, or leave VIEWER_ORIGIN empty to serve the web viewer at /viewer on this server.`,
    ];
  }
  return [];
};
