import { useCallback, useEffect, useState } from "react";

/**
 * Toggles native browser fullscreen on the app root element.
 * Returns `false` from `toggle` if the host iframe disallows fullscreen.
 */
export function useFullscreen(onBlocked?: (message: string) => void) {
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== "undefined" && Boolean(document.fullscreenElement),
  );

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggle = useCallback(async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
      return;
    }
    const el = document.documentElement;
    if (!document.fullscreenEnabled || typeof el.requestFullscreen !== "function") {
      onBlocked?.('Fullscreen is blocked by the host frame (requires allow="fullscreen" on the app iframe).');
      return;
    }
    try {
      await el.requestFullscreen();
    } catch {
      onBlocked?.('Fullscreen was blocked by the host frame (requires allow="fullscreen" on the app iframe).');
    }
  }, [onBlocked]);

  return { isFullscreen, toggle };
}
