import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ChevronLeftIcon, CloseIcon } from "./icons.tsx";

const phoneQuery = "(max-width: 719.98px)";

export const Panel = ({
  actions,
  back,
  children,
  side,
  title,
  wide,
}: {
  actions?: React.ReactNode;
  back?: "/settings" | undefined;
  children?: React.ReactNode;
  side: "left" | "right" | "besideControls";
  title: string;
  wide?: boolean;
}) => {
  const navigate = useNavigate();
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [opener] = useState(() => document.activeElement);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) void navigate({ to: "/" });
    };
    addEventListener("keydown", closeOnEscape);
    return () => removeEventListener("keydown", closeOnEscape);
  }, [navigate]);

  useEffect(() => {
    const section = sectionRef.current;
    const behind = [...(section?.parentElement?.children ?? [])].filter(
      (element): element is HTMLElement => element !== section && element instanceof HTMLElement,
    );
    const media = matchMedia(phoneQuery);
    const apply = () => {
      for (const element of behind) element.inert = media.matches;
    };
    apply();
    media.addEventListener("change", apply);
    return () => {
      media.removeEventListener("change", apply);
      for (const element of behind) element.inert = false;
    };
  }, []);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    return () => {
      if (
        opener instanceof HTMLElement &&
        opener.isConnected &&
        (document.activeElement === document.body || document.activeElement === null)
      ) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [opener]);

  return (
    <section
      ref={sectionRef}
      aria-label={title}
      className={`fixed inset-0 z-10 flex flex-col overflow-auto bg-background wide:absolute wide:inset-auto wide:top-[72px] wide:overflow-hidden wide:rounded-xl wide:bg-card wide:shadow-lift ${
        side === "left"
          ? `wide:bottom-[72px] wide:left-4 ${wide ? "wide:w-[400px]" : "wide:w-[340px]"}`
          : `wide:max-h-[calc(100dvh-88px)] wide:w-[360px] wide:overflow-auto ${
              side === "right" ? "wide:right-4" : "wide:right-[68px]"
            }`
      }`}
    >
      <header className="flex flex-none items-center justify-between border-b border-border py-2 pr-2 pl-4 wide:border-b-0">
        {back ? (
          <Link
            to={back}
            activeOptions={{ exact: true }}
            aria-label="Back"
            className="-ml-2 flex size-9 items-center justify-center rounded-lg text-secondary-text"
          >
            <ChevronLeftIcon />
          </Link>
        ) : null}
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="mr-auto font-display text-xl font-semibold outline-none"
        >
          {title}
        </h1>
        {actions ? <div className="mr-1 ml-auto hidden wide:block">{actions}</div> : null}
        <Link
          to="/"
          aria-label="Close"
          className="flex size-9 items-center justify-center rounded-lg text-secondary-text"
        >
          <CloseIcon />
        </Link>
      </header>
      {actions ? <div className="flex-none px-4 pt-3 wide:hidden">{actions}</div> : null}
      {children}
    </section>
  );
};
