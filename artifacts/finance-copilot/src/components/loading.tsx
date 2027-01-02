import { useState, useEffect } from "react";
export function useDebounced(text: string, delay = 275) {
  const [value, set] = useState(text);
  useEffect(() => {
    if (!text) {
      set("");
      return;
    }
    const timer = setTimeout(() => set(text), delay);
    return () => clearTimeout(timer);
  }, [text, delay]);
  return text ? value : "";
}
export function Loading({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={"placeholder-grid" + (compact ? " compact-rows" : "")}
      role="status"
      aria-label="Loading records"
    >
      {!compact && (
        <>
          <i className="placeholder-hero" />
          <div className="placeholder-metrics">
            <i />
            <i />
            <i />
          </div>
        </>
      )}
      <div className="surface">
        {[1, 2, 3].map((n) => (
          <div className="placeholder-row" key={n}>
            <i />
            <i />
            <i />
          </div>
        ))}
      </div>
    </div>
  );
}
