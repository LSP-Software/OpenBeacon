export const NewBuildNotice = ({ className }: { className: string }) => (
  <div
    role="status"
    className={`flex items-center gap-3 rounded-xl bg-card py-1.5 pr-1.5 pl-3.5 text-sm font-medium shadow-lift ${className}`}
  >
    A newer version of the web viewer is ready.
    <button
      type="button"
      onClick={() => location.reload()}
      className="h-8 flex-none rounded-lg border border-tertiary-text px-3 font-semibold"
    >
      Reload
    </button>
  </div>
);
