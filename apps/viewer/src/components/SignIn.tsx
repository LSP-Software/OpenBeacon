import { useEffect, useRef, useState } from "react";
import type { ViewerCompatibility } from "../compatibility.ts";
import type { ViewerConfig } from "../config.ts";
import type { ViewerKeys } from "../keyStore.ts";
import { CODE_LIFETIME_MS, collectLink, newLinkRequest } from "../linkFlow.ts";
import { pollForLink } from "../linkPolling.ts";
import { Door, DoorHeading, Lede } from "./Door.tsx";
import { QrCode } from "./QrCode.tsx";

const formatCountdown = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export const SignIn = ({
  again,
  collect,
  config,
  onCompatibility,
  onLinked,
  onUnusableLink,
  signOutState,
}: {
  again: boolean;
  collect: (run: () => Promise<ViewerKeys | null>) => Promise<ViewerKeys | null>;
  config: ViewerConfig;
  onCompatibility: (state: Exclude<ViewerCompatibility, "ok">) => void;
  onLinked: (keys: ViewerKeys) => void;
  onUnusableLink: (link: { linkId: string; sharedComputer: boolean }) => Promise<void>;
  signOutState: "none" | "pending" | "failed";
}) => {
  const [code, setCode] = useState(() => newLinkRequest(config.server));
  const [now, setNow] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const [sharedComputer, setSharedComputer] = useState(false);
  const firstCode = useRef(code);
  const sharedComputerRef = useRef(sharedComputer);
  sharedComputerRef.current = sharedComputer;
  const onLinkedRef = useRef(onLinked);
  onLinkedRef.current = onLinked;
  const onCompatibilityRef = useRef(onCompatibility);
  onCompatibilityRef.current = onCompatibility;
  const onUnusableLinkRef = useRef(onUnusableLink);
  onUnusableLinkRef.current = onUnusableLink;
  const collectRef = useRef(collect);
  collectRef.current = collect;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(
    () =>
      pollForLink({
        collect: (request) =>
          collectRef.current(() =>
            collectLink({
              onCompatibility: (state) => onCompatibilityRef.current(state),
              request,
              server: config.server,
              sharedComputer: sharedComputerRef.current,
            }),
          ),
        first: firstCode.current,
        newCode: () => newLinkRequest(config.server),
        onCode: setCode,
        onFailed: async (request) => {
          setFailed(true);
          await onUnusableLinkRef.current({
            linkId: request.linkId,
            sharedComputer: sharedComputerRef.current,
          });
        },
        onLinked: (keys) => onLinkedRef.current(keys),
      }),
    [config.server],
  );

  return (
    <Door
      aside={
        <>
          <QrCode value={code.code} />
          <p className="mt-4 text-center text-secondary-text">
            New code in{" "}
            <b className="font-display text-base font-semibold text-foreground tabular-nums">
              {formatCountdown(code.createdAt + CODE_LIFETIME_MS - now)}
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
          ? signOutState === "none"
            ? "This web viewer was signed out. Scan the code with your phone to carry on."
            : "Scan the code with your phone to carry on."
          : "The web viewer shows everything your phone can see, including history, for up to 30 days. It can’t change anything."}
      </Lede>
      {signOutState === "failed" ? (
        <p className="mt-4 text-destructive-text" role="alert">
          Couldn’t finish signing out. This web viewer will keep trying, or you can sign it out on
          your phone in Account, then Devices.
        </p>
      ) : null}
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
          <span className="block text-secondary-text">
            Keeps your keys in this tab only and signs out when you close it, or after 12 hours. To
            be sure, sign out in Settings before you go.
          </span>
        </span>
      </label>
    </Door>
  );
};
