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
const aliases: Readonly<Record<string, EditorialTag>> = { studio: 'rqsstudio', 'rqs-studio': 'rqsstudio' };

export function normalizeEditorialTags(value: unknown): EditorialTag[] {
  if (!Array.isArray(value)) return [];
  const tags = new Set<EditorialTag>();
  for (const raw of value) {
    if (typeof raw !== 'string') continue;
    const normalized = raw.trim().replace(/^#/, '').trim().toLowerCase();
    const candidate = Object.hasOwn(aliases, normalized) ? aliases[normalized] : normalized;
    if (Object.hasOwn(EDITORIAL_TAGS, candidate)) tags.add(candidate as EditorialTag);
  }
  return [...tags];
}

// null/undefined = legacy fallback; an explicitly present array (even empty or invalid-only)
// or malformed non-array value suppresses fallback. Never silently override a stored decision.
export function resolveEditorialTags(stored: unknown, fallback: unknown): EditorialTag[] {
  return normalizeEditorialTags(stored == null ? fallback : stored);
}
