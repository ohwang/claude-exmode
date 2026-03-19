import { useEffect, useState } from "react";

interface TerminalSize {
  width: number;
  height: number;
}

/**
 * Reactive terminal size hook. Listens for process.stdout 'resize' events
 * and triggers a React state update, ensuring all consuming components re-render.
 *
 * Unlike Ink's useStdout(), which only provides a static reference to stdout,
 * this hook guarantees re-renders when the terminal is resized.
 */
export function useTerminalSize(): TerminalSize {
  const [size, setSize] = useState<TerminalSize>({
    width: process.stdout.columns ?? 120,
    height: process.stdout.rows ?? 40,
  });

  useEffect(() => {
    const onResize = () => {
      setSize({
        width: process.stdout.columns ?? 120,
        height: process.stdout.rows ?? 40,
      });
    };

    process.stdout.on("resize", onResize);
    return () => {
      process.stdout.removeListener("resize", onResize);
    };
  }, []);

  return size;
}
