import { normalizeEditorialTagArray } from '../../../shared/editorial-tags.js';

export const EDITORIAL_TAGS = {
  rqsstudio: { pt: 'RQS Studio', en: 'RQS Studio', hashtag: '#rqsstudio', weight: 5, description: 'Produto e funcionalidades' },
  bastidores: { pt: 'Bastidores', en: 'Behind the scenes', hashtag: '#bastidores', weight: 1, description: 'Processo criativo' },
  youtubechannel: { pt: 'Canal YouTube', en: 'YouTube channel', hashtag: '#youtubechannel', weight: 4, description: 'Canal e vídeos' },
  redbluesessions: { pt: 'REDBLUE SESSIONS', en: 'REDBLUE SESSIONS', hashtag: '#redbluesessions', weight: 5, description: 'Projeto musical Red/Blue' },
  sagas: { pt: 'Sagas', en: 'Sagas', hashtag: '#sagas', weight: 4, description: 'Obras literárias' },
  lore: { pt: 'Universo ficcional', en: 'Fictional universe', hashtag: '#lore', weight: 2, description: 'Narrativa ficcional' },
  fofocas: { pt: 'Fofocas', en: 'Character gossip', hashtag: '#fofocas', weight: 2, description: 'Acontecimentos e diálogos' },
  producaomusical: { pt: 'Produção musical', en: 'Music production', hashtag: '#producaomusical', weight: 2, description: 'Produção e engenharia musical' },
  tecnologia: { pt: 'Tecnologia', en: 'Technology', hashtag: '#tecnologia', weight: 2, description: 'Engenharia e programação' },
  colaboracoes: { pt: 'Colaborações', en: 'Collaborations', hashtag: '#colaboracoes', weight: 4, description: 'Colaborações artísticas' },
  descobertas: { pt: 'Descobertas', en: 'Discoveries', hashtag: '#descobertas', weight: 2, description: 'Experimentos e descobertas' }
} as const;

export type EditorialTag = keyof typeof EDITORIAL_TAGS;

const EN_EDITORIAL_HASHTAGS = {
  rqsstudio: '#rqsstudio',
  bastidores: '#behindthescenes',
  youtubechannel: '#youtubechannel',
  redbluesessions: '#redbluesessions',
  sagas: '#sagas',
  lore: '#lore',
  fofocas: '#gossip',
  producaomusical: '#musicproduction',
  tecnologia: '#technology',
  colaboracoes: '#collaborations',
  descobertas: '#discoveries',
} as const satisfies Record<EditorialTag, string>;

// Display only: canonical tag identifiers and weights never depend on locale.
export function editorialTagHashtag(tag: EditorialTag, isPt: boolean): string {
  return isPt ? EDITORIAL_TAGS[tag].hashtag : EN_EDITORIAL_HASHTAGS[tag];
}
export function normalizeEditorialTags(value: unknown): EditorialTag[] {
  return normalizeEditorialTagArray(value);
}

// null/undefined = legacy fallback; an explicitly present array (even empty or invalid-only)
// or malformed non-array value suppresses fallback. Never silently override a stored decision.
export function resolveEditorialTags(stored: unknown, fallback: unknown): EditorialTag[] {
  return normalizeEditorialTags(stored == null ? fallback : stored);
}
