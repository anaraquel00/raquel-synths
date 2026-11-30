import { isPublicationEligible, normalizeLegacyPublicationFlag } from '../../../shared/editorial-publication.js';
import { EDITORIAL_TAGS, EditorialTag, resolveEditorialTags } from './system-log-tags';
import { LEGACY_LOG_TAGS } from './system-log-legacy-tags';
import { compareEditorialOrder } from './system-log-order';
export { compareEditorialOrder } from './system-log-order';

export interface DiscoveryLocale { title: string; summary: string; }
export interface DiscoveryLog {
  id: string;
  date: string;
  image?: string;
  pt: DiscoveryLocale;
  en: DiscoveryLocale;
  tags: EditorialTag[];
}
export interface RelatedLog { log: DiscoveryLog; shared: EditorialTag[]; score: number; }
export interface LogDiscovery {
  id: string;
  tags: EditorialTag[];
  previous: DiscoveryLog | null;
  next: DiscoveryLog | null;
  related: RelatedLog[];
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
// Presentation only; Angular interpolation still escapes text. No HTML trust bypass.
const plain = (value: unknown): string => typeof value === 'string'
  ? value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim() : '';
// Optional public cover metadata. Never fetch another Firestore document for a card.
function coverUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const url = new URL(value.trim(), 'https://raquelsynths.com/');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}
const locale = (value: unknown): DiscoveryLocale => {
  const data = record(value);
  const description = plain(data['description']);
  return { title: plain(data['title']), summary: description.length > 180 ? description.slice(0, 177).trimEnd() + '…' : description };
};

// Projection requires a real title and description in one locale; conservatively exclude
// bridge pages and metadata-only records. A techContent-only legacy entry needs review.
export function toDiscoveryLog(id: string, raw: unknown, now: Date): DiscoveryLog | null {
  const data = record(raw);
  const date = typeof data['date'] === 'string' ? data['date'] : '';
  if (!id || id === 'system-archive' || data['isArchiveLink'] === true || !isPublicationEligible({
    published: normalizeLegacyPublicationFlag(data['published']), releaseDate: date
  }, now)) return null;
  const pt = locale(data['pt']);
  const en = locale(data['en']);
  if (!(pt.title && pt.summary) && !(en.title && en.summary)) return null;
  return { id, date, image: coverUrl(data['image']), pt, en, tags: resolveEditorialTags(data['tags'], Object.hasOwn(LEGACY_LOG_TAGS, id) ? LEGACY_LOG_TAGS[id] : []) };
}

export function buildLogDiscovery(id: string, logs: readonly DiscoveryLog[]): LogDiscovery | null {
  const ordered = [...new Map(logs.map(log => [log.id, log])).values()].sort(compareEditorialOrder);
  const index = ordered.findIndex(log => log.id === id);
  if (index < 0) return null;
  const current = ordered[index];
  const related = ordered.filter(log => log.id !== id).map(log => {
    const shared = current.tags.filter(tag => log.tags.includes(tag));
    return { log, shared, score: shared.reduce((sum, tag) => sum + EDITORIAL_TAGS[tag].weight, 0) };
  }).filter(item => item.score > 0).sort((a, b) =>
    b.score - a.score ||
    Math.abs(Date.parse(a.log.date) - Date.parse(current.date)) - Math.abs(Date.parse(b.log.date) - Date.parse(current.date)) ||
    compareEditorialOrder(a.log, b.log)
  ).slice(0, 3);
  return { id, tags: current.tags, previous: ordered[index + 1] ?? null, next: ordered[index - 1] ?? null, related };
}

export function localizedDiscovery(log: DiscoveryLog, isPt: boolean): DiscoveryLocale {
  const primary = isPt ? log.pt : log.en;
  const secondary = isPt ? log.en : log.pt;
  return primary.title ? primary : secondary;
}
