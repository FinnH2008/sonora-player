import type { ReactNode } from 'react';

export interface PlayerLinkTextProps {
  children: ReactNode;
  /** Navigation target; without it the text renders as plain, non-interactive text. */
  onClick?: (() => void) | undefined;
  /** Accessible name and tooltip, e.g. „Zum Album …“. */
  label: string;
  className?: string | undefined;
}

/**
 * Title or artist text in the player that jumps to the album or artist page.
 * Renders as a real button (keyboard + screen reader) that looks like text and
 * only underlines on hover/focus, so the player stays calm.
 */
export function PlayerLinkText({
  children,
  onClick,
  label,
  className = '',
}: PlayerLinkTextProps) {
  if (!onClick) {
    return <span className={`block truncate ${className}`}>{children}</span>;
  }
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-label={label}
      title={label}
      className={`block max-w-full truncate text-left cursor-pointer rounded-sm decoration-1 underline-offset-[3px] hover:underline focus-visible:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${className}`}
    >
      {children}
    </button>
  );
}

/** Builds the album/artist handlers for the current track, or `undefined` when the id is unknown. */
export function resolvePlayerLinkHandlers(
  track: { albumId: string | null; primaryArtistId: string | null },
  onOpenAlbum: ((albumId: string) => void) | undefined,
  onOpenArtist: ((artistId: string) => void) | undefined,
): {
  openAlbum: (() => void) | undefined;
  openArtist: (() => void) | undefined;
} {
  const { albumId, primaryArtistId } = track;
  return {
    openAlbum:
      onOpenAlbum && albumId
        ? () => {
            onOpenAlbum(albumId);
          }
        : undefined,
    openArtist:
      onOpenArtist && primaryArtistId
        ? () => {
            onOpenArtist(primaryArtistId);
          }
        : undefined,
  };
}
