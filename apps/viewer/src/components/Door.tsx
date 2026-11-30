import { Mark } from "./Mark.tsx";

export const Brand = () => (
  <div className="mb-6 flex items-center gap-2.5 text-xl wide:mb-12">
    <Mark size={28} />
    <b className="font-display font-semibold">OpenBeacon</b>
  </div>
);

export const Door = ({
  aside,
  children,
}: {
  aside?: React.ReactNode;
  children: React.ReactNode;
}) => (
  <main className="flex min-h-dvh flex-col gap-6 p-5 wide:flex-row wide:items-center wide:justify-center wide:gap-24 wide:p-10">
    {aside ? (
      <div className="w-60 flex-none self-center wide:order-last wide:w-[340px]">{aside}</div>
    ) : null}
    <div className="wide:w-[440px]">
      <Brand />
      {children}
    </div>
  </main>
);

export const DoorHeading = ({ children }: { children: React.ReactNode }) => (
  <h1 className="mb-4 font-display text-[30px] leading-[1.1] font-semibold tracking-[-0.01em] wide:text-[40px]">
    {children}
  </h1>
);

export const Lede = ({ children, status }: { children: React.ReactNode; status?: boolean }) => (
  <p className="max-w-[40ch] text-[17px] text-secondary-text" role={status ? "status" : undefined}>
    {children}
  </p>
);

export const DoorButton = ({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    className="mt-8 h-10 rounded-lg border border-tertiary-text px-4 font-semibold"
  >
    {children}
  </button>
);
