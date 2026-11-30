import { compareEditorialOrder } from '../../data/system-log-order';

export type LogsArchivePageParam =
  | { kind: 'root'; index: 0 }
  | { kind: 'page'; index: number }
  | { kind: 'redirect-root'; index: 0 }
  | { kind: 'invalid'; index: null };

export function parseLogsArchivePageParam(
  rawPage: string | null
): LogsArchivePageParam {
  if (rawPage === null) {
    return { kind: 'root', index: 0 };
  }

  if (!/^\d+$/.test(rawPage)) {
    return { kind: 'invalid', index: null };
  }

  const page = Number(rawPage);

  if (!Number.isSafeInteger(page)) {
    return { kind: 'invalid', index: null };
  }

  if (page === 0) {
    return { kind: 'redirect-root', index: 0 };
  }

  return { kind: 'page', index: page };
}

export function prepareArchiveLogs<T extends {
  id?: string;
  date?: string;
  isArchiveLink?: boolean;
}>(
  logs: readonly T[]
): T[] {
  return [...logs]
    .filter(log => !log.isArchiveLink)
    .sort(compareEditorialOrder);
}

export function getArchivePageIndexes(totalPages: number): number[] {
  return Number.isSafeInteger(totalPages) && totalPages > 0
    ? Array.from({ length: totalPages }, (_, index) => index)
    : [];
}

export function getLogsArchiveTotalPages(
  logCount: number,
  pageSize: number
): number {
  if (pageSize <= 0) {
    return 0;
  }

  return Math.ceil(Math.max(0, logCount) / pageSize);
}

export function isLogsArchivePageInRange(
  pageIndex: number,
  totalPages: number,
  logCount: number
): boolean {
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) {
    return false;
  }

  if (pageIndex === 0) {
    return true;
  }

  return logCount > 0 && pageIndex < totalPages;
}

export function paginateArchiveLogs<T>(
  logs: readonly T[],
  pageIndex: number,
  pageSize: number
): T[] {
  const start = pageIndex * pageSize;
  return logs.slice(start, start + pageSize);
}

export function buildLogsArchiveCanonical(
  pageIndex: number
): string {
  const base = 'https://raquelsynths.com/logs-archive';

  return pageIndex === 0
    ? base
    : `${base}?page=${pageIndex}`;
}
