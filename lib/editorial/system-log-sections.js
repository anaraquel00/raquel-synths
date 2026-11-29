import {
  resolveEditorialSection
} from './format-resolver.js';

import {
  renderEditorialMarkdown
} from './markdown-renderer.js';

const FORMAT_DIRECTIVES = Object.freeze({
  'FORMAT: MARKDOWN': 'markdown',
  'FORMAT: NATIVE': 'native-rich-text',
  'FORMAT: LEGACY HTML': 'legacy-html'
});

const FORMAT_FIELDS = new Set([
  'PT TECH CONTENT',
  'EN TECH CONTENT',
  'PT DESCRIPTION',
  'EN DESCRIPTION',
  'PT JONAH COMMENT',
  'EN JONAH COMMENT'
]);

function parseDirective(value) {
  if (!Object.hasOwn(FORMAT_DIRECTIVES, value)) {
    throw new Error('SYSTEM_LOG_INVALID_FORMAT_DIRECTIVE');
  }

  return FORMAT_DIRECTIVES[value];
}

export const SYSTEM_LOG_HEADERS = Object.freeze([
  'DATE',
  'IMAGE',
  'TYPE',
  'CATEGORY',
  'TAGS',
  'PT TITLE',
  'PT DESCRIPTION',
  'PT TECH CONTENT',
  'PT JONAH COMMENT',
  'EN TITLE',
  'EN DESCRIPTION',
  'EN TECH CONTENT',
  'EN JONAH COMMENT',
  'PT SEO DESCRIPTION',
  'EN SEO DESCRIPTION',
  'SLUG PT',
  'SLUG EN'
]);

export const REQUIRED_SYSTEM_LOG_HEADERS =
  Object.freeze([
    'DATE',
    'IMAGE',
    'PT TITLE',
    'PT DESCRIPTION',
    'PT TECH CONTENT',
    'EN TITLE',
    'EN DESCRIPTION',
    'EN TECH CONTENT'
  ]);

const HEADER_SET = new Set(SYSTEM_LOG_HEADERS);

function paragraphText(element) {
  const paragraph = element?.paragraph;

  if (
    !paragraph ||
    !Array.isArray(paragraph.elements) ||
    paragraph.bullet ||
    paragraph.positionedObjectIds?.length
  ) {
    return null;
  }

  if (paragraph.elements.some(item =>
    typeof item.textRun?.content !== 'string'
  )) {
    return null;
  }

  return paragraph.elements
    .map(item => item.textRun.content)
    .join('')
    .replace(/\r\n?/g, '\n')
    .replace(/\u000b/g, '\n');
}

export function extractSystemLogSections(content) {
  if (!Array.isArray(content)) {
    throw new Error('SYSTEM_LOG_INVALID_CONTENT');
  }

  const sections = Object.fromEntries(
    SYSTEM_LOG_HEADERS.map(header => [header, []])
  );

  const seen = new Set();

  let current = null;
  let atStart = true;
  let markdown = false;
  let fence = null;

  for (const element of content) {
    if (element?.sectionBreak) continue;

    const text = paragraphText(element);
    const marker = text?.trim();

    if (markdown && text !== null) {
      const lines = text.replace(/\n$/, '').split('\n');
      let protectedContent = Boolean(fence);

      for (const line of lines) {
        if (fence) {
          const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/u
            .exec(line);

          if (
            closing &&
            closing[1][0] === fence[0] &&
            closing[1].length >= fence.length
          ) {
            if (lines.length !== 1) {
              throw new Error('MARKDOWN_FENCE_NOT_STANDALONE');
            }

            fence = null;
          }

          continue;
        }

        const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/u
          .exec(line);

        if (
          opening &&
          !(opening[1][0] === '`' && opening[2].includes('`'))
        ) {
          if (lines.length !== 1) {
            throw new Error('MARKDOWN_FENCE_NOT_STANDALONE');
          }

          fence = opening[1];
          protectedContent = true;
        }
      }

      if (protectedContent) {
        sections[current].push(element);
        continue;
      }
    }

    if (marker === '---' && !markdown) continue;

    if (
      atStart &&
      FORMAT_FIELDS.has(current) &&
      marker?.startsWith('FORMAT:')
    ) {
      markdown = parseDirective(marker) === 'markdown';
      atStart = false;

      sections[current].push(element);
      continue;
    }

    if (HEADER_SET.has(marker)) {
      if (seen.has(marker)) {
        throw new Error(
          `DUPLICATE_HEADER:${marker}`
        );
      }

      seen.add(marker);
      current = marker;
      atStart = true;
      markdown = false;
      fence = null;
      continue;
    }

    // Do not silently split a styled paragraph.
    if (
      text !== null &&
      text.split('\n').some(line =>
        HEADER_SET.has(line.trim())
      )
    ) {
      throw new Error(
        'SYSTEM_LOG_HEADER_NOT_STANDALONE'
      );
    }

    if (!current) {
      if (text !== null && !text.trim()) {
        continue;
      }

      throw new Error(
        'CONTENT_BEFORE_HEADER'
      );
    }

    sections[current].push(element);

    if (text === null || text.trim()) {
      atStart = false;
    }
  }

  if (fence) {
    throw new Error('MARKDOWN_UNCLOSED_FENCE');
  }

  const missing = REQUIRED_SYSTEM_LOG_HEADERS
    .filter(header => {
      const elements = sections[header];

      return !elements.some(element => {
        const text = paragraphText(element);

        return text === null || Boolean(text.trim());
      });
    });

  if (missing.length) {
    throw new Error(
      `MISSING_REQUIRED_HEADERS:${missing.join(',')}`
    );
  }

  return sections;
}

export function systemLogSectionText(elements) {
  if (!Array.isArray(elements)) {
    throw new Error('SYSTEM_LOG_INVALID_SECTION');
  }

  return elements.map(element => {
    const text = paragraphText(element);

    if (text === null) {
      throw new Error(
        'SYSTEM_LOG_SCALAR_STRUCTURE_UNSUPPORTED'
      );
    }

    return text;
  }).join('').trim();
}

export function readSystemLogSectionFormat(elements) {
  if (!Array.isArray(elements)) {
    throw new Error('SYSTEM_LOG_INVALID_SECTION');
  }

  for (let index = 0; index < elements.length; index++) {
    const text = paragraphText(elements[index]);

    if (text !== null && !text.trim()) continue;

    const marker = text?.trim();

    if (marker?.startsWith('FORMAT:')) {
      return {
        mode: parseDirective(marker),
        elements: elements.slice(index + 1)
      };
    }

    break;
  }

  return {
    mode: 'auto',
    elements
  };
}

export function resolveSystemLogSection(
  elements,
  lists = {},
  requestedMode = 'auto'
) {
  const source = readSystemLogSectionFormat(elements);

  if (
    source.mode !== 'auto' &&
    requestedMode !== 'auto' &&
    source.mode !== requestedMode
  ) {
    throw new Error('SYSTEM_LOG_FORMAT_CONFLICT');
  }

  const mode = source.mode === 'auto'
    ? requestedMode
    : source.mode;

  if (mode === 'markdown') {
    const markdown = source.elements.map(element => {
      const text = paragraphText(element);

      if (text === null) {
        throw new Error('MARKDOWN_NATIVE_STRUCTURE_UNSUPPORTED');
      }

      return text;
    }).join('');

    return renderEditorialMarkdown(markdown);
  }

  return resolveEditorialSection(
    source.elements,
    lists,
    mode
  );
}

export function resolveSystemLogTechSections(
  content,
  lists = {},
  formats = {}
) {
  const sections = extractSystemLogSections(
    content
  );

  const pt = resolveSystemLogSection(
    sections['PT TECH CONTENT'],
    lists,
    formats.pt ?? 'auto'
  );

  const en = resolveSystemLogSection(
    sections['EN TECH CONTENT'],
    lists,
    formats.en ?? 'auto'
  );

  return {
    sections,
    pt,
    en
  };
}
