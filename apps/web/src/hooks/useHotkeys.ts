import { useEffect } from "react";

export function useHotkeys(handlers: { onCommandPalette?: () => void; onEscape?: () => void }) {
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        if (handlers.onCommandPalette) {
          event.preventDefault();
          handlers.onCommandPalette();
        }
        return;
      }
      if (event.key === "Escape" && handlers.onEscape) {
        handlers.onEscape();
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [handlers]);
}
