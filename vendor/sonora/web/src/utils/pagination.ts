import type { PaginatedResponse } from '@sonora/core';

export interface FetchAllPaginatedOptions<T> {
  maxPages?: number;
  /** Erhält die erste Seite, sobald sie da ist und noch weitere folgen. */
  onFirstPage?: (page: PaginatedResponse<T>) => void;
}

const DEFAULT_MAX_PAGES = 100;

/**
 * Fetches every page of a cursor-paginated endpoint sequentially while
 * guarding against duplicate cursors or runaway page counts.
 */
export async function fetchAllPaginated<T>(
  fetchPage: (cursor?: string) => Promise<PaginatedResponse<T>>,
  options?: FetchAllPaginatedOptions<T>,
): Promise<PaginatedResponse<T>> {
  const maxPages = Math.max(1, options?.maxPages ?? DEFAULT_MAX_PAGES);
  const items: T[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const page = await fetchPage(cursor);
    items.push(...page.items);

    const nextCursor = page.nextCursor;
    if (!nextCursor || seenCursors.has(nextCursor)) {
      return {
        items,
        nextCursor: null,
      };
    }

    if (pageIndex === maxPages - 1) {
      return {
        items,
        nextCursor,
      };
    }

    if (pageIndex === 0) options?.onFirstPage?.(page);
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  return {
    items,
    nextCursor: null,
  };
}
