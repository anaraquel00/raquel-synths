import { createHash } from 'node:crypto';

import {
  ARTICLE_LANGUAGES,
  validateEngineeringArticleDraft,
  assessArticleCompleteness
} from './article-schema.js';

import {
  renderEditorialMarkdown
} from '../editorial/markdown-renderer.js';

export const ARTICLE_PREVIEW_VERSION = 1;

function digest(article) {
  return createHash('sha256')
    .update(JSON.stringify(article), 'utf8')
    .digest('hex');
}

function rejectedLanguage(content) {
  return {
    title: content.title,
    summary: content.summary,
    status: 'REJECTED',
    html: null,
    diagnostic: null,
    error: 'ENGINEERING_ARTICLE_RENDER_REJECTED'
  };
}

function renderLanguage(content) {
  const base = {
    title: content.title,
    summary: content.summary
  };

  if (!content.markdown.trim()) {
    return {
      ...base,
      status: 'EMPTY',
      html: null,
      diagnostic: null,
      error: null
    };
  }

  try {
    const result = renderEditorialMarkdown(
      content.markdown
    );

    const diagnostic = result?.diagnostic;

    if (
      result?.inputFormat !== 'markdown' ||
      typeof result.content !== 'string' ||
      !result.content.trim() ||
      diagnostic?.publishAllowed !== 'YES' ||
      ![
        'PASS',
        'PASS WITH CHANGES'
      ].includes(diagnostic.sanitization)
    ) {
      return rejectedLanguage(content);
    }

    return {
      ...base,

      status: 'RENDERED',

      html: result.content,

      diagnostic: {
        inputFormat: 'markdown',
        sanitization: diagnostic.sanitization
      },

      error: null
    };

  } catch {
    // Do not expose raw parser errors or
    // potentially sensitive source fragments.
    return rejectedLanguage(content);
  }
}

export function renderEngineeringArticlePreview(value) {
  const article =
    validateEngineeringArticleDraft(value);

  const completeness =
    assessArticleCompleteness(article);

  const languages = Object.fromEntries(
    ARTICLE_LANGUAGES.map(language => [
      language,
      renderLanguage(article.editorial[language])
    ])
  );

  const renderedCount =
    ARTICLE_LANGUAGES.filter(language =>
      languages[language].status === 'RENDERED'
    ).length;

  const rejectedCount =
    ARTICLE_LANGUAGES.filter(language =>
      languages[language].status === 'REJECTED'
    ).length;

  const bilingualRendered =
    renderedCount === ARTICLE_LANGUAGES.length;

  return {
    previewVersion: ARTICLE_PREVIEW_VERSION,

    articleId: article.articleId,
    projectId: article.projectId,
    revision: article.revision,

    sourceDigest: digest(article),

    source: 'MARKDOWN',

    persistence: 'NOT_WRITTEN',
    publication: 'UNCHANGED',
    status: 'draft',

    completeness,

    languages,

    rendering: {
      renderedCount,
      rejectedCount,
      bilingualRendered
    }
  };
}
