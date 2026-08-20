import { useEffect, useRef, useState } from "react";
import PlayerAvatar from "./PlayerAvatar";

export interface PlayerOption {
  id: string;
  name: string;
  avatar?: string;
}

interface PlayerSelectProps {
  options: PlayerOption[];
  /** Selected id; falls back to the first option when it no longer exists. */
  value: string | null;
  onChange: (id: string) => void;
  className?: string;
}

/**
 * Player picker with avatars. A native `<select>` cannot render an image in its
 * options, so this is a button plus a popover list.
 */
export default function PlayerSelect({
  options,
  value,
  onChange,
  className = "",
}: PlayerSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // A popover that survives a tap elsewhere or a tab switch is worse than none.
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const selected = options.find((o) => o.id === value) ?? options[0];
  if (!selected) return null;

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center gap-3 rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2.5 text-left transition hover:border-cyan-500/50 hover:bg-slate-800"
      >
        <PlayerAvatar
          name={selected.name}
          id={selected.id}
          avatar={selected.avatar}
          sizeClass="h-8 w-8"
        />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-200">
          {selected.name}
        </span>
        <span className="shrink-0 text-xs text-slate-500">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-1 shadow-2xl"
        >
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="option"
              aria-selected={o.id === selected.id}
              onClick={() => {
                onChange(o.id);
                setOpen(false);
              }}
              className={[
                "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition",
                o.id === selected.id
                  ? "bg-cyan-500/15 text-cyan-300"
                  : "text-slate-300 hover:bg-slate-800",
              ].join(" ")}
            >
              <PlayerAvatar
                name={o.name}
                id={o.id}
                avatar={o.avatar}
                sizeClass="h-7 w-7"
                textClass="text-[10px]"
              />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{o.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
