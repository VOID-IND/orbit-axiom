import { useCallback, useEffect, useState } from "react";

/**
 * Toggles browser fullscreen via the Fullscreen API, falling back to an expanded
 * viewport class when an embedded iframe disallows native fullscreen.
 */
export function useFullscreen() {
  const [nativeFull, setNativeFull] = useState(() => typeof document !== "undefined" && Boolean(document.fullscreenElement));
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const onChange = () => {
      const active = Boolean(document.fullscreenElement);
      setNativeFull(active);
      if (!active) setExpanded(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("app-fullscreen", expanded && !nativeFull);
    return () => document.documentElement.classList.remove("app-fullscreen");
  }, [expanded, nativeFull]);

  const isFullscreen = nativeFull || expanded;

  const toggle = useCallback(async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
      setExpanded(false);
      return;
    }
    if (expanded) {
      setExpanded(false);
      return;
    }
    const el = document.documentElement;
    if (document.fullscreenEnabled && typeof el.requestFullscreen === "function") {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        // Embedded host iframes without allow="fullscreen" reject requestFullscreen; fall back to viewport fill.
      }
    }
    setExpanded(true);
  }, [expanded]);

  return { isFullscreen, toggle };
}
