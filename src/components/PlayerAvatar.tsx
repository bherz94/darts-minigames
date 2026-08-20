// Fallback discs are coloured from the player's id, not their seat, so the same
// player keeps the same colour on the setup screen, in game and in the archive.
const AVATAR_COLORS = [
  "bg-cyan-600",
  "bg-rose-600",
  "bg-emerald-600",
  "bg-amber-600",
  "bg-violet-600",
  "bg-sky-600",
];

function colorFor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

interface PlayerAvatarProps {
  name: string;
  /** Profile id — picks the fallback colour. */
  id?: string;
  avatar?: string;
  /** Tailwind size classes, e.g. "h-8 w-8". */
  sizeClass?: string;
  textClass?: string;
  className?: string;
}

export default function PlayerAvatar({
  name,
  id = "",
  avatar,
  sizeClass = "h-8 w-8",
  textClass = "text-xs",
  className = "",
}: PlayerAvatarProps) {
  const base = `${sizeClass} shrink-0 rounded-full ${className}`;

  if (avatar) {
    return <img src={avatar} alt="" className={`${base} object-cover`} />;
  }

  const initials = name.trim().slice(0, 2).toUpperCase() || "?";
  return (
    <span
      className={`${base} ${colorFor(id || name)} flex items-center justify-center font-bold uppercase text-white ${textClass}`}
    >
      {initials}
    </span>
  );
}
