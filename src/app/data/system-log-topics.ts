import { EditorialTag, resolveEditorialTags } from './system-log-tags';
import { LEGACY_LOG_TAGS } from './system-log-legacy-tags';

export const LOG_TOPICS = [
  { id: 'all', pt: 'Todos', en: 'All', tags: [] },
  { id: 'music', pt: 'Música', en: 'Music', tags: ['producaomusical', 'redbluesessions', 'colaboracoes'] },
  { id: 'technology', pt: 'Tecnologia', en: 'Technology', tags: ['tecnologia', 'rqsstudio'] },
  { id: 'literature', pt: 'Literatura', en: 'Literature', tags: ['sagas', 'lore'] },
  { id: 'culture', pt: 'Cultura', en: 'Culture', tags: ['lore', 'youtubechannel', 'descobertas', 'redbluesessions'] },
  { id: 'behind', pt: 'Bastidores', en: 'Behind the scenes', tags: ['bastidores', 'fofocas'] }
] as const satisfies readonly { id: string; pt: string; en: string; tags: readonly EditorialTag[] }[];
export type LogTopic = typeof LOG_TOPICS[number]['id'];

export function matchesLogTopic(log: { id?: string; tags?: unknown }, topic: LogTopic): boolean {
  if (topic === 'all') return true;
  const definition = LOG_TOPICS.find(item => item.id === topic);
  if (!definition) return false;
  const fallback = log.id && Object.hasOwn(LEGACY_LOG_TAGS, log.id) ? LEGACY_LOG_TAGS[log.id] : [];
  const tags = resolveEditorialTags(log.tags, fallback);
  return (definition.tags as readonly EditorialTag[]).some(tag => tags.includes(tag));
}
