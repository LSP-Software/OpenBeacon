import { router } from "expo-router";
import { useEffect, useState } from "react";

type Scanner = "addDevice" | "linkWebViewer";

let opening: Scanner | null = null;

export const openScannerFromApp = (scanner: Scanner) => {
  opening = scanner;
};

export const takeScannerOpening = (scanner: Scanner) => {
  const opened = opening === scanner;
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
