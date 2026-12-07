import {
  sanitizeSystemLogField,
  SYSTEM_LOG_FIELD_PROFILES
} from '../system-logs/editorial-html.js';

import {
  resolveSystemLogTechSections,
  resolveSystemLogSection,
  readSystemLogSectionFormat,
  systemLogSectionText
} from './system-log-sections.js';

import { parseEditorialTagSection } from '../../shared/editorial-tags.js';

export function structuredImportEnabled(
  env = process.env
) {
  return env.RQS_SYSTEM_LOGS_STRUCTURED_IMPORT === 'true';
}

export async function readStructuredGoogleDoc(
  docs,
  documentId
) {
  const result = await docs.documents.get({
    documentId,
    includeTabsContent: true,
    suggestionsViewMode: 'PREVIEW_WITHOUT_SUGGESTIONS'
  });

  const tabs = result.data?.tabs;

  if (
    !Array.isArray(tabs) ||
    tabs.length !== 1 ||
    tabs[0].childTabs?.length
  ) {
    throw new Error('DOCS_SINGLE_TAB_REQUIRED');
  }

  const documentTab = tabs[0].documentTab;
  const content = documentTab?.body?.content;

  if (!Array.isArray(content)) {
    throw new Error('DOCS_INVALID_CONTENT');
  }

  return {
    content,
    lists: documentTab.lists ?? {}
  };
}

function validateDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('SYSTEM_LOG_INVALID_DATE');
  }

  const date = new Date(`${value}T00:00:00Z`);

  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new Error('SYSTEM_LOG_INVALID_DATE');
  }

  return value;
}

function validateImage(value) {
  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error('SYSTEM_LOG_INVALID_IMAGE');
  }

  if (
    !/^https?:\/\//i.test(value) ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    /\s/u.test(value)
  ) {
    throw new Error('SYSTEM_LOG_INVALID_IMAGE');
  }

  return value;
}

function resolveField(elements, lists, profile) {
  if (profile === 'title') {
    return sanitizeSystemLogField(
      systemLogSectionText(elements),
      profile
    );
  }

  const prepared = readSystemLogSectionFormat(elements);

  const text = systemLogSectionText(prepared.elements);

  if (!text) {
    if (prepared.mode !== 'auto') {
      throw new Error('SYSTEM_LOG_EXPLICIT_FORMAT_EMPTY');
    }

    return '';
  }

  const result = resolveSystemLogSection(
    elements,
    lists
  );

  if (result.inputFormat === 'legacy-html') {
    // Preserve the existing legacy field contract.
    return sanitizeSystemLogField(text, profile);
  }

  let html = result.content;

  if (profile === 'description') {
    html = html
      .replace(/<\/p>\s*<p>/gi, '<br />')
      .replace(/<\/?p>/gi, '');
  }

  const allowed = new Set(
    SYSTEM_LOG_FIELD_PROFILES[profile].allowedTags
  );

  for (const match of html.matchAll(
    /<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi
  )) {
    if (!allowed.has(match[1].toLowerCase())) {
      throw new Error('SYSTEM_LOG_FIELD_FORMAT_UNSUPPORTED');
    }
  }

  return sanitizeSystemLogField(html, profile);
}

export function parseStructuredSystemLogImport(
  document
) {
  const lists = document.lists ?? {};

  const result = resolveSystemLogTechSections(
    document.content,
    lists
  );

  const sections = result.sections;

  function language(prefix, technical) {
    const title = resolveField(
      sections[`${prefix} TITLE`],
      lists,
      'title'
    );

    const description = resolveField(
      sections[`${prefix} DESCRIPTION`],
      lists,
      'description'
    );

    const jonahComment = resolveField(
      sections[`${prefix} JONAH COMMENT`],
      lists,
      'jonahComment'
    );

    if (!title.trim() || !description.trim()) {
      throw new Error(
        'SYSTEM_LOG_REQUIRED_FIELD_EMPTY'
      );
    }

    return {
      title,
      description,
      techContent: technical.content,
      techContentDiagnostic: technical.diagnostic,
      jonahComment
    };
  }

  const tags = parseEditorialTagSection(systemLogSectionText(sections.TAGS));
  const parsed = {
    ...(tags === undefined ? {} : { tags }),
    date: validateDate(
      systemLogSectionText(sections.DATE)
    ),

    image: validateImage(
      systemLogSectionText(sections.IMAGE)
    ),

    pt: language('PT', result.pt),

    en: language('EN', result.en)
  };

  return {
    parsed,
    importFormats: {
      pt: result.pt.inputFormat,
      en: result.en.inputFormat
    }
  };
}

export function parseStructuredSystemLogDocument(document) {
  return parseStructuredSystemLogImport(document).parsed;
}
