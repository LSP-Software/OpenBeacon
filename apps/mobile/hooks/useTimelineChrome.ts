import { useEffect, useState } from "react";
import { Easing, useSharedValue, withTiming } from "react-native-reanimated";
import { useScreenReader } from "./useScreenReader.ts";

const HIDES_AFTER_MS = 3_500;

export const useTimelineChrome = ({
  canHide,
  finished,
  playing,
}: {
  canHide: boolean;
  finished: boolean;
  playing: boolean;
}) => {
  const screenReader = useScreenReader();
  const [hidden, setHidden] = useState(false);
  const shown = !hidden || !canHide || screenReader;
  const progress = useSharedValue(1);

  useEffect(() => {
    if (!playing || !shown || !canHide || screenReader) return;
    const timer = setTimeout(() => setHidden(true), HIDES_AFTER_MS);
    return () => clearTimeout(timer);
  }, [canHide, playing, screenReader, shown]);

  useEffect(() => {
    if (finished) setHidden(false);
  }, [finished]);

  useEffect(() => {
    progress.value = withTiming(shown ? 1 : 0, {
      duration: 260,
      easing: Easing.out(Easing.cubic),
    });
  }, [progress, shown]);

  return {
    progress,
    show: () => setHidden(false),
    shown,
    toggle: () => setHidden(canHide && shown),
  };
};
