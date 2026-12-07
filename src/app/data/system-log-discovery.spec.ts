import { getArchivePageIndexes, prepareArchiveLogs } from '../pages/logs-archive/logs-archive.utils';
import { buildLogDiscovery, compareEditorialOrder, DiscoveryLog, localizedDiscovery, toDiscoveryLog } from './system-log-discovery';
import { EDITORIAL_TAGS, normalizeEditorialTags, resolveEditorialTags, editorialTagHashtag } from './system-log-tags';
import { LEGACY_LOG_TAGS } from './system-log-legacy-tags';
import { matchesLogTopic } from './system-log-topics';

const now = new Date('2026-11-30T18:00:00Z');
const raw = (date: string, tags?: unknown, published: unknown = true) => ({ date, tags, published,
  pt: { title: 'Título', description: 'Resumo' }, en: { title: 'Title', description: 'Summary' } });
const log = (id: string, date: string, tags: unknown): DiscoveryLog => toDiscoveryLog(id, raw(date, tags), now)!;

describe('system log discovery gate 12', () => {

  it('localizes all editorial hashtags without altering canonical identifiers or weights', () => {
    const expected = {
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
    } as const;
    const ids = Object.keys(expected) as (keyof typeof expected)[];
    expect(ids.length).toBe(11);
    for (const id of ids) {
      expect(editorialTagHashtag(id, true)).toBe('#' + id);
      expect(editorialTagHashtag(id, false)).toBe(expected[id]);
    }
    expect(normalizeEditorialTags(ids)).toEqual(ids);
    expect(normalizeEditorialTags(['gossip', 'technology'])).toEqual([]);
    expect(EDITORIAL_TAGS.fofocas.weight).toBe(2);
  });
  it('provides dynamic, zero-based indexes for real links', () => {
    expect(getArchivePageIndexes(0)).toEqual([]);
    expect(getArchivePageIndexes(1)).toEqual([0]);
    expect(getArchivePageIndexes(10)).toEqual([0,1,2,3,4,5,6,7,8,9]);
    expect(getArchivePageIndexes(51)[50]).toBe(50);
    expect(getArchivePageIndexes(-1)).toEqual([]);
  });
  it('uses stable date and ID order in the archive', () => {
    const entries = [{id: 'a', date: '2026-01-01'}, {id: 'b', date: '2026-01-01'}, {id: 'c', date: '2026-02-01'}];
    expect(prepareArchiveLogs(entries).map(x => x.id)).toEqual(['c','b','a']);
    expect(compareEditorialOrder(entries[0], entries[1])).toBeGreaterThan(0);
  });
  it('normalizes aliases, duplicates, invalid and retired tags', () => {
    expect(normalizeEditorialTags([' Studio ', '#RQSStudio', 'rqs-studio', 'Bastidores', 'blueprint', 'bloodprintsessions', 'constructor', 7])).toEqual(['rqsstudio','bastidores']);
    expect(EDITORIAL_TAGS.rqsstudio.pt).toBe('RQS Studio');
    expect(EDITORIAL_TAGS.bastidores.en).toBe('Behind the scenes');
  });
  it('uses fallback only for absent/null tags, preserving explicit empty and malformed values', () => {
    expect(resolveEditorialTags(undefined, ['lore'])).toEqual(['lore']);
    expect(resolveEditorialTags(null, ['lore'])).toEqual(['lore']);
    expect(resolveEditorialTags([], ['lore'])).toEqual([]);
    expect(resolveEditorialTags(['unknown'], ['lore'])).toEqual([]);
    expect(resolveEditorialTags('lore', ['lore'])).toEqual([]);
    expect(resolveEditorialTags(['sagas'], ['lore'])).toEqual(['sagas']);
    expect(Object.values(LEGACY_LOG_TAGS).every(tags => normalizeEditorialTags(tags).length === tags.length)).toBeTrue();
  });
  it('excludes drafts, future dates, bridge, malformed and non-substantive metadata', () => {
    expect(toDiscoveryLog('draft', raw('2026-01-01', [], false), now)).toBeNull();
    expect(toDiscoveryLog('future', raw('2999-01-01', []), now)).toBeNull();
    expect(toDiscoveryLog('future-time', raw('2026-11-30T23:00:00Z', []), now)).toBeNull();
    expect(toDiscoveryLog('system-archive', raw('2026-01-01', []), now)).toBeNull();
    expect(toDiscoveryLog('bridge', {...raw('2026-01-01', []), isArchiveLink: true}, now)).toBeNull();
    expect(toDiscoveryLog('missing', {date: '2026-01-01'}, now)).toBeNull();
    expect(toDiscoveryLog('bad-date', raw('not-a-date', []), now)).toBeNull();
    expect(toDiscoveryLog('2025-12-08-log', {...raw('2025-12-08'), published: undefined}, now)?.tags).toContain('lore');
  });
  it('renders plain localized metadata and falls back for missing language', () => {
    const item = toDiscoveryLog('a', {...raw('2026-01-01', []), pt: {title: '<b>Olá</b>', description: 'Resumo'}}, now)!;
    expect(localizedDiscovery(item,true).title).toBe('Olá');
    expect(localizedDiscovery({...item,pt:{title:'',summary:''}},true).title).toBe('Title');
  });
  it('accepts optional HTTPS covers and rejects unsafe or missing image URLs', () => {
    const entry = raw('2026-01-01', []);
    const imageFor = (image: unknown) => toDiscoveryLog('a', {...entry, image}, now)?.image;
    expect(imageFor('/rqs-logo.webp')).toBe('https://raquelsynths.com/rqs-logo.webp');
    expect(imageFor('https://firebasestorage.googleapis.com/example.webp')).toBe('https://firebasestorage.googleapis.com/example.webp');
    expect(imageFor('javascript:alert(1)')).toBeUndefined();
    expect(imageFor('http://example.com/image.webp')).toBeUndefined();
    expect(imageFor('https://name:secret@example.com/image.webp')).toBeUndefined();
    expect(imageFor(undefined)).toBeUndefined();
    expect(imageFor('')).toBeUndefined();
  });
  it('selects chronological neighbors and refreshes correctly for a new ID', () => {
    const logs = [log('a','2026-01-01',[]),log('b','2026-02-01',[]),log('c','2026-03-01',[])];
    expect(buildLogDiscovery('c',logs)?.next).toBeNull();
    expect(buildLogDiscovery('c',logs)?.previous?.id).toBe('b');
    expect(buildLogDiscovery('b',logs)?.next?.id).toBe('c');
    expect(buildLogDiscovery('b',logs)?.previous?.id).toBe('a');
    expect(buildLogDiscovery('a',logs)?.previous).toBeNull();
    expect(buildLogDiscovery('invalid',logs)).toBeNull();
    expect(buildLogDiscovery('a',logs)?.related).toEqual([]);
  });
  it('weights specific tags, multiple matches, date proximity, deterministic ties and caps at three', () => {
    const logs = [log('current','2026-06-01',['rqsstudio','bastidores']),log('old','2026-01-01',['rqsstudio','bastidores']),log('near','2026-05-31',['rqsstudio']),log('tie','2026-05-31',['rqsstudio']),log('broad','2026-06-02',['bastidores']),log('unrelated','2026-06-03',['lore'])];
    const result = buildLogDiscovery('current',logs)!;
    expect(result.related.map(x=>x.log.id)).toEqual(['old','tie','near']);
    expect(result.related[0].shared).toEqual(['rqsstudio','bastidores']);
    expect(result.related[0].score).toBe(6);
  });
});

describe('B11 continuity and topic projections', () => {
  const releaseNow = new Date('2026-12-07T15:00:00Z');
  it('discovers the December 7 narrative, excludes scheduled entries and respects stored tags', () => {
    const current = toDiscoveryLog('2026-12-07-log', raw('2026-12-07'), releaseNow)!;
    const prior = toDiscoveryLog('2026-11-30-log', raw('2026-11-30'), releaseNow)!;
    expect(current.tags).toEqual(['lore','fofocas','bastidores']);
    expect(buildLogDiscovery(current.id, [current, prior])?.related.map(x => x.log.id)).toEqual([prior.id]);
    expect(toDiscoveryLog('2026-12-28-log', raw('2026-12-28',['lore']), releaseNow)).toBeNull();
    expect(toDiscoveryLog(current.id, raw('2026-12-07',[]), releaseNow)?.tags).toEqual([]);
    const newLog = toDiscoveryLog('new-log', raw('2026-12-07',['lore']), releaseNow)!;
    expect(buildLogDiscovery(newLog.id,[newLog,current])?.related.map(x => x.log.id)).toEqual([current.id]);
  });
  it('projects existing tags and preserves explicit empty decisions', () => {
    expect(matchesLogTopic({ id: '2026-12-07-log' }, 'literature')).toBeTrue();
    expect(matchesLogTopic({ id: '2026-12-07-log', tags: [] }, 'literature')).toBeFalse();
    expect(matchesLogTopic({ id: 'new', tags: ['studio'] }, 'technology')).toBeTrue();
    expect(matchesLogTopic({ id: 'new', tags: ['sagas'] }, 'music')).toBeFalse();
    expect(matchesLogTopic({ id: 'new' }, 'all')).toBeTrue();
  });
});
