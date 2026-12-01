export const Mark = ({ size }: { size: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 40 40"
    role="img"
    aria-label="OpenBeacon"
    className="flex-none"
  >
    <circle
      cx="20"
      cy="20"
      r="18.5"
      fill="none"
      stroke="#FF1464"
      strokeOpacity=".3"
      strokeWidth="2"
    />
    <circle
      cx="20"
      cy="20"
      r="12"
      fill="none"
      stroke="#FF1464"
      strokeOpacity=".6"
      strokeWidth="2.5"
    />
    <circle cx="20" cy="20" r="6" fill="#FF1464" />
  </svg>
);
