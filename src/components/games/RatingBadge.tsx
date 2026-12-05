import { Star } from "lucide-react";
import { cn } from "@/lib/utils";

export function RatingBadge({
  rating,
  className,
}: {
  rating: number | null | undefined;
  className?: string;
}) {
  if (rating == null) return null;

  return (
    <span
      aria-label={`Rated ${rating} out of 5 stars`}
      title={`${rating} out of 5 stars`}
      className={cn(
        "pointer-events-none inline-flex items-center gap-1 rounded-full border border-white/10 bg-background/90 px-2 py-1 text-xs font-semibold text-foreground shadow-md backdrop-blur",
        className,
      )}
    >
      <Star className="size-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
      {rating}/5
    </span>
  );
}
