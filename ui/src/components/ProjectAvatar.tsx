import { cn } from "../lib/utils";

interface ProjectAvatarProps {
  /** The project's uploaded logo URL, when set. */
  logoUrl?: string | null;
  /** Fallback color when there's no logo. Defaults to indigo to match the historical color. */
  color?: string | null;
  /**
   * Visual size — picks reasonable Tailwind dimensions for the square. Pass
   * `className` to fully override.
   */
  size?: "xs" | "sm" | "md" | "lg";
  /** Rounding flavor — most surfaces use rounded square, sidebar uses sm. */
  shape?: "square" | "round";
  /** Optional accessible label for the avatar (defaults to empty alt). */
  alt?: string;
  /** Extra classes. Merged with the size/shape defaults. */
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ProjectAvatarProps["size"]>, string> = {
  xs: "h-2.5 w-2.5",
  sm: "h-3.5 w-3.5",
  md: "h-5 w-5",
  lg: "h-7 w-7",
};

const SHAPE_CLASSES: Record<NonNullable<ProjectAvatarProps["shape"]>, string> = {
  square: "rounded-sm",
  round: "rounded-full",
};

/**
 * Renders a project's logo image when set, falling back to the project's color
 * swatch. Use this anywhere a project identity square would otherwise be drawn
 * so that uploading a logo updates every surface at once.
 */
export function ProjectAvatar({
  logoUrl,
  color,
  size = "sm",
  shape = "square",
  alt = "",
  className,
}: ProjectAvatarProps) {
  const sizeClass = SIZE_CLASSES[size];
  const shapeClass = SHAPE_CLASSES[shape];
  const sharedClass = cn("shrink-0", sizeClass, shapeClass, className);

  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={alt}
        className={cn(sharedClass, "object-cover")}
      />
    );
  }
  return (
    <span
      className={sharedClass}
      style={{ backgroundColor: color ?? "#6366f1" }}
      aria-hidden={alt ? undefined : true}
      aria-label={alt || undefined}
    />
  );
}
