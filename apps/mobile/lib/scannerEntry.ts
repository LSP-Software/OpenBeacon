import { router } from "expo-router";
import { useEffect, useState } from "react";

type Scanner = "addDevice" | "linkWebViewer";

let opening: { scanner: Scanner; at: number } | null = null;

export const openScannerFromApp = (scanner: Scanner) => {
  opening = { scanner, at: Date.now() };
};

export const takeScannerOpening = (scanner: Scanner) => {
  const opened = opening?.scanner === scanner && Date.now() - opening.at < 2_000;
  opening = null;
  return opened;
};

export const useScannerOpenedFromApp = (scanner: Scanner) => {
  const [opened] = useState(() => takeScannerOpening(scanner));

  useEffect(() => {
    if (!opened) router.dismissTo("/account/devices");
  }, [opened]);

  return opened;
};
