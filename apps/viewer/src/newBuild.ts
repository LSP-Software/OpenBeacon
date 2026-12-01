import { tryCatch } from "@openbeacon/shared";

export const buildIdMetaName = "openbeacon-build";

export const readBuildId = (html: string) =>
  new RegExp(`<meta name="${buildIdMetaName}" content="([0-9a-f]+)"`).exec(html)?.[1] ?? null;

export const runningBuildId = () =>
  document.querySelector<HTMLMetaElement>(`meta[name="${buildIdMetaName}"]`)?.content ?? null;

export const fetchLatestBuildId = async () => {
  const response = await tryCatch(fetch("./index.html", { cache: "no-store" }));
  if (response.error || !response.data.ok) return null;
  const html = await tryCatch(response.data.text());
  return html.error ? null : readBuildId(html.data);
};

export const reloadAdvice = ({
  latest,
  running,
}: {
  latest: string | null;
  running: string | null;
}): "reload" | "wait" =>
  running === null || (latest !== null && latest !== running) ? "reload" : "wait";

export const watchForNewBuild = ({
  checkEveryMs,
  latestBuildId,
  onNewBuild,
  running,
}: {
  checkEveryMs: number;
  latestBuildId: () => Promise<string | null>;
  onNewBuild: () => void;
  running: string | null;
}) => {
  if (running === null) return () => {};
  let lastCheck = Date.now();
  let checking = false;
  let stopped = false;

  const check = async () => {
    if (stopped || checking || document.visibilityState !== "visible") return;
    checking = true;
    lastCheck = Date.now();
    const latest = await tryCatch(latestBuildId());
    checking = false;
    if (stopped || !latest.data || latest.data === running) return;
    stop();
    onNewBuild();
  };

  const onVisibilityChange = () => {
    if (Date.now() - lastCheck >= checkEveryMs) void check();
  };

  const timer = setInterval(() => void check(), checkEveryMs);
  document.addEventListener("visibilitychange", onVisibilityChange);

  const stop = () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
  return stop;
};
