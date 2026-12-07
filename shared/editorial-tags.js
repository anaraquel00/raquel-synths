export const EDITORIAL_TAG_IDS = Object.freeze([
  'rqsstudio', 'bastidores', 'youtubechannel', 'redbluesessions', 'sagas',
  'lore', 'fofocas', 'producaomusical', 'tecnologia', 'colaboracoes', 'descobertas'
]);
const aliases = Object.freeze({ studio: 'rqsstudio', 'rqs-studio': 'rqsstudio' });
const allowed = new Set(EDITORIAL_TAG_IDS);
export function canonicalEditorialTag(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().replace(/^#/, '').trim().toLowerCase();
  const tag = Object.hasOwn(aliases, key) ? aliases[key] : key;
  return allowed.has(tag) ? tag : null;
}
// Historic reads must tolerate invalid values. New imports fail closed instead.
export function normalizeEditorialTagArray(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(canonicalEditorialTag).filter(Boolean))];
}
export function validateEditorialTagArray(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 64 || !value.length ||
      value.some(tag => typeof tag !== 'string' || tag.length > 64 || !canonicalEditorialTag(tag))) {
    throw new Error('SYSTEM_LOG_INVALID_TAGS');
  }
  return normalizeEditorialTagArray(value);
}
export function parseEditorialTagSection(value) {
  if (typeof value !== 'string' || value.length > 4096) throw new Error('SYSTEM_LOG_INVALID_TAGS');
  if (!value.trim()) return undefined;
  return validateEditorialTagArray(value.trim().split(/[\s,;]+/u).filter(Boolean));
}
