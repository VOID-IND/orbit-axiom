import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Maximizes the main pane to fill the app viewport and also requests native
 * browser fullscreen when the host frame permits it.
 */
export function useFullscreen() {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const hadNative = useRef(false);

  useEffect(() => {
    const onChange = () => {
      const active = Boolean(document.fullscreenElement);
      if (active) {
        hadNative.current = true;
        setIsFullscreen(true);
      } else if (hadNative.current) {
        hadNative.current = false;
        setIsFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("app-fullscreen", isFullscreen);
    return () => document.documentElement.classList.remove("app-fullscreen");
  }, [isFullscreen]);

  const toggle = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      if (next) {
        if (document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === "function") {
          void document.documentElement.requestFullscreen().catch(() => undefined);
        }
      } else {
        hadNative.current = false;
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => undefined);
        }
      }
      return next;
    });
  }, []);

  return { isFullscreen, toggle };
}
