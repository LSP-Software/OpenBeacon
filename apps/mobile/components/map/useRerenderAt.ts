import { useEffect, useState } from "react";

export const useRerenderAt = (atMs: number | null) => {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (atMs === null || atMs <= Date.now()) return;
    const timer = setTimeout(() => setTick((tick) => tick + 1), atMs - Date.now());
    return () => clearTimeout(timer);
  }, [atMs]);
};
