export type EditorialTagId = 'rqsstudio' | 'bastidores' | 'youtubechannel' | 'redbluesessions' | 'sagas' | 'lore' | 'fofocas' | 'producaomusical' | 'tecnologia' | 'colaboracoes' | 'descobertas';
export const EDITORIAL_TAG_IDS: readonly EditorialTagId[];
export function canonicalEditorialTag(value: unknown): EditorialTagId | null;
export function normalizeEditorialTagArray(value: unknown): EditorialTagId[];
export function validateEditorialTagArray(value: unknown): EditorialTagId[] | undefined;
export function parseEditorialTagSection(value: string): EditorialTagId[] | undefined;
