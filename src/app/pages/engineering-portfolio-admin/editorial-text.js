// Shared, deterministic text conversion; no browser or server credentials.
export const TRANSLATION_SOURCE_LIMIT = 5000;

// Common Markdown inline constructs. Code and URLs are kept literally.
function inlineText(value, uppercase = false) {
  const protectedValues = [];
  const protect = text => `\u0000${protectedValues.push(text)-1}\u0000`;
  let text = value.replace(/(`+)([^\n]*?)\1(?!`)/g, (_, ticks, body) => protect(body));
  text = text.replace(/!?\[([^\]\n]*)\]\(([^\s)]+)(?:\s+"[^"\n]*")?\)/g,
    (_, label, url) => protect(`${label ? `${inlineText(label)} — ` : ''}${url}`));
  text = text.replace(/https?:\/\/[^\s<>\u0000]+/g, protect);
  text = text.replace(/\\([\\`*_{}\[\]()#+\-.!>~])/g, (_, char) => protect(char));
  text = text.replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~/g, (_, a,b,c) => a ?? b ?? c);
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)|(?<![\w_])_([^_\n]+)_(?![\w_])/g, (_,a,b) => a ?? b);
  return (uppercase ? text.toUpperCase() : text).replace(/\u0000(\d+)\u0000/g, (_, index) => protectedValues[Number(index)]);
}

function fenceStart(line) {
  return /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
}
function fenceEnd(line, fence) {
  return new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(line);
}

export function formatLinkedInText(title, markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let fence = null;
  for (let i=0; i<lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (fenceEnd(line, fence)) fence = null;
      else out.push(line);
      continue;
    }
    const opening = fenceStart(line);
    if (opening) { fence = opening[1]; if(opening[2].trim()) out.push(`[${opening[2].trim()}]`); continue; }
    if (/^(?: {4}|\t)/.test(line)) { out.push(line); continue; }
    const heading = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading) { out.push(inlineText(heading[1], true)); continue; }
    if (line.trim() && i+1<lines.length && /^ {0,3}(?:={2,}|-{2,})\s*$/.test(lines[i+1]) && !/^\s*[-+*>]/.test(line)) {
      out.push(inlineText(line.trim(), true)); i++; continue;
    }
    if (/^ {0,3}(?:\*\s*){3,}$|^ {0,3}(?:-\s*){3,}$|^ {0,3}(?:_\s*){3,}$/.test(line)) { out.push('────────'); continue; }
    out.push(inlineText(line.replace(/^(\s*)[-+*]\s+/, '$1• ').replace(/^ {0,3}>\s?/, '│ ')));
  }
  return `${title.trim()}\n\n${out.join('\n').trim()}`;
}

// Translation is a bounded, conservative prose-only operation. Preserve Markdown
// fences, inline code, links, URLs, acronyms and punctuation/spacing around tokens.
// Unknown Markdown constructs remain in the source and must be reviewed manually.
export function translationPlan(fields) {
  const segments = [];
  const parts = {};
  const total = ['title','summary','markdown'].reduce((n,key)=>n+fields[key].length,0);
  if (total > TRANSLATION_SOURCE_LIMIT) throw Error('TRANSLATION_TOO_LONG');
  const protectedPattern = /(`+)[^\n]*?\1(?!`)|!?\[[^\]\n]*\]\([^\n)]*\)|https?:\/\/[^\s<>]+|<[^>\n]+>|\b[A-Z][A-Z0-9_]{1,}\b|\b\w+[_][\w_]+\b|\\.|\*+|_+|~{2,}|\|/g;
  function prose(value, target) {
    const m = /^(\s*)(.*?)(\s*)$/s.exec(value);
    if (!m || !/\p{L}/u.test(m[2])) { target.push(value); return; }
    target.push(m[1], {segment:segments.length}, m[3]); segments.push(m[2]);
  }
  function lineParts(line, target) {
    const prefix = /^(\s*(?:#{1,6}\s+|[-+*]\s+|\d+[.)]\s+|>\s*)?)/.exec(line)[0];
    target.push(prefix); const rest = line.slice(prefix.length);
    let start=0; protectedPattern.lastIndex=0;
    for (const m of rest.matchAll(protectedPattern)) {
      prose(rest.slice(start,m.index),target); target.push(m[0]); start=m.index+m[0].length;
    }
    prose(rest.slice(start),target);
  }
  for (const key of ['title','summary','markdown']) {
    const target=[]; parts[key]=target; let fence=null;
    for (const line of fields[key].split(/(\r\n|\r|\n)/)) {
      if (/^(\r\n|\r|\n)$/.test(line)) { target.push(line); continue; }
      if (key==='markdown') {
        if (fence) { target.push(line); if(fenceEnd(line,fence)) fence=null; continue; }
        const opening=fenceStart(line);
        if(opening) { fence=opening[1]; target.push(line); continue; }
        if (/^(?: {4}|\t)/.test(line)) { target.push(line); continue; }
      }
      lineParts(line,target);
    }
  }
  if (segments.length > 300) throw Error('TRANSLATION_TOO_MANY_SEGMENTS');
  return {segments, restore(translated) {
    if (!Array.isArray(translated) || translated.length!==segments.length || translated.some(s=>typeof s!=='string'||!s.trim()||/[\u0000-\u001f\u007f-\u009f]/u.test(s))) throw Error('TRANSLATION_INVALID_RESPONSE');
    return Object.fromEntries(Object.entries(parts).map(([key,items])=>[key,items.map(item=>typeof item==='string'?item:translated[item.segment].trim()).join('')]));
  }};
}
