import { encode } from "uqr";

export const QrCode = ({ value }: { value: string }) => {
  const { data, size } = encode(value, { ecc: "Q", border: 0 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")))
    .join("");
  const hole = Math.round(size * 0.2);
  const at = (size - hole) / 2;
  const centre = size / 2;
  return (
    <svg
      viewBox={`-2 -2 ${size + 4} ${size + 4}`}
      role="img"
      aria-label="QR code to scan with your phone"
      className="block w-full rounded-2xl shadow-lift"
    >
      <rect x="-2" y="-2" width={size + 4} height={size + 4} rx="2" fill="#fff" />
      <path d={path} fill="#22191b" />
      <rect x={at} y={at} width={hole} height={hole} rx="1.5" fill="#fff" />
      <circle cx={centre} cy={centre} r={hole * 0.2} fill="#FF1464" />
      <circle
        cx={centre}
        cy={centre}
        r={hole * 0.36}
        fill="none"
        stroke="#FF1464"
        strokeOpacity=".5"
        strokeWidth=".5"
      />
    </svg>
  );
};
