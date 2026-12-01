import { useEffect, useState } from "react";
import { fetchLatestBuildId, reloadAdvice, runningBuildId, watchForNewBuild } from "../newBuild.ts";
import { Door, DoorButton, DoorHeading, Lede } from "./Door.tsx";

export const WaitingForNewViewer = ({ selfHosted }: { selfHosted: boolean }) => (
  <Door>
    <DoorHeading>
      {selfHosted ? "Your web viewer needs updating" : "Updating the web viewer"}
    </DoorHeading>
    <Lede status>
      {selfHosted
        ? "This web viewer is older than your server. Ask whoever runs your server to update it."
        : "The web viewer is being updated. Try again in a few minutes."}
    </Lede>
    <DoorButton onClick={() => location.reload()}>Try again</DoorButton>
  </Door>
);

export const ReloadPage = ({ selfHosted }: { selfHosted: boolean }) => {
  const [advice, setAdvice] = useState<"checking" | "reload" | "wait">("checking");
  useEffect(() => {
    let stopWatching = () => {};
    let stopped = false;
    void (async () => {
      const running = runningBuildId();
      const next = reloadAdvice({ latest: await fetchLatestBuildId(), running });
      if (stopped) return;
      setAdvice(next);
      if (next === "reload") return;
      stopWatching = watchForNewBuild({
        checkEveryMs: 30_000,
        latestBuildId: fetchLatestBuildId,
        onNewBuild: () => location.reload(),
        running,
      });
    })();
    return () => {
      stopped = true;
      stopWatching();
    };
  }, []);

  if (advice === "checking") {
    return (
      <Door>
        <Lede status>Loading.</Lede>
      </Door>
    );
  }
  if (advice === "wait") return <WaitingForNewViewer selfHosted={selfHosted} />;
  return (
    <Door>
      <DoorHeading>Reload the page</DoorHeading>
      <Lede>A newer version of the web viewer is ready.</Lede>
      <DoorButton onClick={() => location.reload()}>Reload</DoorButton>
    </Door>
  );
};
