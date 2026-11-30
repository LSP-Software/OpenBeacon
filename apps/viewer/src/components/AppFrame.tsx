import { Link, Outlet, useLocation } from "@tanstack/react-router";
import { SettingsIcon } from "./icons.tsx";
import { Mark } from "./Mark.tsx";

const sectionClass = "py-2 font-medium text-secondary-text";
const activeSection = {
  className: "font-semibold text-foreground shadow-[0_2px_0_var(--color-action)]",
};

export const AppFrame = () => {
  const { pathname } = useLocation();
  const settingsOpen = pathname === "/settings";

  return (
    <div className="fixed inset-0 overflow-hidden bg-container">
      <div className="absolute top-3 left-3 flex h-11 items-center rounded-xl bg-card px-3.5 shadow-lift wide:top-4 wide:left-4">
        <Mark size={22} />
      </div>
      <nav className="absolute top-3 right-3 flex items-center gap-3.5 rounded-xl bg-card py-1 pr-0.5 pl-3 text-sm shadow-lift wide:top-4 wide:right-4 wide:gap-5 wide:pr-1 wide:pl-4 wide:text-[15px]">
        <Link to="/places" className={sectionClass} activeProps={activeSection}>
          Places
        </Link>
        <Link to="/history" className={sectionClass} activeProps={activeSection}>
          History
        </Link>
        <Link
          to={settingsOpen ? "/" : "/settings"}
          aria-label="Settings"
          aria-current={settingsOpen ? "page" : undefined}
          className={`flex size-9 items-center justify-center rounded-lg ${
            settingsOpen ? "bg-container text-foreground" : "text-secondary-text"
          }`}
        >
          <SettingsIcon />
        </Link>
      </nav>
      <Outlet />
    </div>
  );
};
