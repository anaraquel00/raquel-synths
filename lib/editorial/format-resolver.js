import {
  EDITORIAL_TAGS,
  sanitizeEditorialHtml
} from '../system-logs/editorial-html.js';

import {
  googleDocsContentToHtml
} from './google-docs-adapter.js';

const FORMATS = new Set([
  'auto',
  'legacy-html',
  'native-rich-text'
]);

const KNOWN_HTML_TAGS = new Set([
  ...EDITORIAL_TAGS,
  'script',
  'iframe',
  'style',
  'object',
  'embed',
  'form',
  'svg',
  'input',
  'button'
]);

function inspectContent(content) {
  if (!Array.isArray(content) || !content.length) {
    throw new Error('EDITORIAL_EMPTY_SECTION');
  }

  let text = '';
  let legacyCompatible = true;

  for (const element of content) {
    if (element.sectionBreak) continue;

    const paragraph = element.paragraph;

    if (!paragraph) {
      legacyCompatible = false;
      continue;
    }

    if (
      paragraph.bullet ||
      paragraph.positionedObjectIds?.length
    ) {
      legacyCompatible = false;
    }

    if (!Array.isArray(paragraph.elements)) {
      throw new Error('EDITORIAL_INVALID_PARAGRAPH');
    }

    for (const item of paragraph.elements) {
      if (typeof item.textRun?.content !== 'string') {
        legacyCompatible = false;
        continue;
      }

      text += item.textRun.content;
    }
  }

  return {
    text: text
      .replace(/\r\n?/g, '\n')
      .replace(/\u000b/g, '\n')
      .trim(),

    legacyCompatible
  };
}

function detectFormat({ text, legacyCompatible }) {
  const tags = [
    ...text.matchAll(
      /<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi
    )
  ].filter(match =>
    KNOWN_HTML_TAGS.has(match[1].toLowerCase())
  );

  if (!tags.length) {
    return 'native-rich-text';
  }

  const startsWithHtml =
    tags[0].index === 0 &&
    !tags[0][0].startsWith('</');

  if (startsWithHtml && legacyCompatible) {
    return 'legacy-html';
  }

  throw new Error(
    'EDITORIAL_FORMAT_AMBIGUOUS'
  );
}

export function resolveEditorialSection(
  content,
  lists = {},
  mode = 'auto'
) {
  if (!FORMATS.has(mode)) {
    throw new Error('EDITORIAL_INVALID_FORMAT_MODE');
  }

  const inspection = inspectContent(content);

  const inputFormat = mode === 'auto'
    ? detectFormat(inspection)
    : mode;

  let result;

  if (inputFormat === 'legacy-html') {
    if (!inspection.legacyCompatible) {
      throw new Error(
        'EDITORIAL_MIXED_STRUCTURE_UNSUPPORTED'
      );
    }

    result = sanitizeEditorialHtml(
      inspection.text
    );

  } else {
    result = googleDocsContentToHtml(
      content,
      lists
    );
  }

  if (result.diagnostic.publishAllowed !== 'YES') {
    throw new Error(
      'EDITORIAL_SECTION_NOT_PUBLISHABLE'
    );
  }

  return {
    inputFormat,
    content: result.content,
    diagnostic: result.diagnostic
  };
}
