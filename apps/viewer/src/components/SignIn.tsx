import { tryCatch } from "@openbeacon/shared";
import { useEffect, useRef, useState } from "react";
import { signOutViewerSession } from "../api.ts";
import type { ViewerCompatibility } from "../compatibility.ts";
import type { ViewerConfig } from "../config.ts";
import type { ViewerKeys } from "../keyStore.ts";
import { CODE_LIFETIME_MS, collectLink, type LinkRequest, newLinkRequest } from "../linkFlow.ts";
import { Door, DoorHeading, Lede } from "./Door.tsx";
import { QrCode } from "./QrCode.tsx";

const POLL_MS = 2_000;

const formatCountdown = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export const SignIn = ({
  again,
  config,
  onCompatibility,
  onLinked,
}: {
  again: boolean;
  config: ViewerConfig;
  onCompatibility: (state: Exclude<ViewerCompatibility, "ok">) => void;
  onLinked: (keys: ViewerKeys) => void;
}) => {
  const [request, setRequest] = useState<LinkRequest>(() => newLinkRequest(config.server));
  const [now, setNow] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const [sharedComputer, setSharedComputer] = useState(false);
  const sharedComputerRef = useRef(sharedComputer);
  sharedComputerRef.current = sharedComputer;
  const onLinkedRef = useRef(onLinked);
  onLinkedRef.current = onLinked;
  const onCompatibilityRef = useRef(onCompatibility);
  onCompatibilityRef.current = onCompatibility;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (now - request.createdAt >= CODE_LIFETIME_MS) setRequest(newLinkRequest(config.server));
  }, [now, request, config.server]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const result = await tryCatch(
        collectLink({
          onCompatibility: (state) => onCompatibilityRef.current(state),
          request,
          server: config.server,
          sharedComputer: sharedComputerRef.current,
        }),
      );
      if (stopped) return;
      if (result.error) {
        setFailed(true);
        void tryCatch(signOutViewerSession(config.server));
        setRequest(newLinkRequest(config.server));
        return;
      }
      if (result.data) {
        onLinkedRef.current(result.data);
        return;
      }
      timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [request, config.server]);

  return (
    <Door
      aside={
        <>
          <QrCode value={request.code} />
          <p className="mt-4 text-center text-secondary-text">
            New code in{" "}
            <b className="font-display text-base font-semibold text-foreground tabular-nums">
              {formatCountdown(request.createdAt + CODE_LIFETIME_MS - now)}
            </b>
          </p>
        </>
      }
    >
      <DoorHeading>
        {again ? "Link this web viewer again" : "See your map in this browser"}
      </DoorHeading>
      <Lede>
        {again
          ? "This web viewer was signed out. Scan the code with your phone to carry on."
          : "The web viewer shows everything your phone can see, including history, for 30 days. It can’t change anything."}
      </Lede>
      <ol className="my-5 text-[17px] wide:my-8">
        {[
          "Open OpenBeacon on your phone.",
          "Go to Account, then Devices.",
          "Tap Link a web viewer and scan this code.",
        ].map((step, index) => (
          <li
            key={step}
            className="grid grid-cols-[32px_1fr] items-baseline border-t border-border py-2.5 last:border-b"
          >
            <span className="font-display font-semibold text-primary-text">{index + 1}</span>
            {step}
          </li>
        ))}
      </ol>
      {config.selfHosted ? (
        <p className="-mt-2 mb-6 text-secondary-text wide:-mt-4">
          For accounts on {new URL(config.server).host}
        </p>
      ) : null}
      {failed ? (
        <p className="mb-6 text-destructive-text" role="alert">
          That link didn’t work. Scan the new code to try again.
        </p>
      ) : null}
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={sharedComputer}
          onChange={(event) => setSharedComputer(event.target.checked)}
          className="mt-[3px] size-[18px] flex-none accent-action"
        />
        <span>
          <b className="block text-base font-semibold">This is a shared computer</b>
          <span className="block text-secondary-text">Signs out when you close this tab.</span>
        </span>
      </label>
    </Door>
  );
};
