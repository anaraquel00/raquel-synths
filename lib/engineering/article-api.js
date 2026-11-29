import {
  ARTICLE_SCHEMA_VERSION,
  ARTICLE_TYPES,
  createEngineeringArticleDraft,
  validateEngineeringArticleDraft
} from './article-schema.js';

import {
  getEngineeringProject
} from './project-registry.js';

import {
  renderEngineeringArticlePreview
} from './article-preview.js';

import { preparePublicationPackage } from './publication-package.js';

export const ARTICLE_API_ACTIONS = Object.freeze([
  'new-article-draft',
  'preview-article',
  'review-article',
  'prepare-publication'
]);

const MAX_REQUEST_BYTES = 768 * 1024;

function reject(res, status, error) {
  return res.status(status).json({ error });
}

export function validateArticleRequestFields(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    return false;
  }

  let fields;

  if (input.action === 'new-article-draft') {
    fields = [
      'action',
      'projectId',
      'contentType'
    ];

  } else if (input.action === 'preview-article') {
    fields = [
      'action',
      'article'
    ];

  } else if (input.action === 'review-article') {
    fields = ['action', 'article', 'sourceDigest', 'previewVersion'];
  } else if (input.action === 'prepare-publication') {
    fields = ['action', 'article', 'sourceDigest', 'previewVersion', 'target', 'language'];
  } else {
    return false;
  }

  return (
    Reflect.ownKeys(input).length === fields.length &&
    fields.every(key => Object.hasOwn(input, key))
  );
}

// This service must be called exclusively
// after administrative authorization.
//
// No repository transport, Firestore,
// GitHub or publication integration.
export function handleArticleAction(input, res) {
  if (!validateArticleRequestFields(input)) {
    return reject(
      res,
      400,
      'ENGINEERING_INVALID_ARTICLE_REQUEST'
    );
  }

  const serialized = JSON.stringify(input);

  if (
    Buffer.byteLength(serialized, 'utf8') >
    MAX_REQUEST_BYTES
  ) {
    return reject(
      res,
      413,
      'ENGINEERING_ARTICLE_REQUEST_TOO_LARGE'
    );
  }

  const base = {
    schemaVersion: ARTICLE_SCHEMA_VERSION,
    persistence: 'NOT_WRITTEN',
    publication: 'UNCHANGED',
    writesEnabled: false
  };

  if (input.action === 'new-article-draft') {
    let project;

    try {
      project = getEngineeringProject(
        input.projectId
      );
    } catch {
      return reject(
        res,
        400,
        'ENGINEERING_PROJECT_NOT_ALLOWED'
      );
    }

    if (!ARTICLE_TYPES.includes(input.contentType)) {
      return reject(
        res,
        400,
        'ENGINEERING_INVALID_ARTICLE_TYPE'
      );
    }

    const article = createEngineeringArticleDraft(
      project.id,
      input.contentType
    );

    return res.status(200).json({
      ...base,
      source: 'LOCAL_DRAFT',
      article
    });
  }

  let article;

  try {
    article = validateEngineeringArticleDraft(
      input.article
    );

  } catch {
    return reject(
      res,
      400,
      'ENGINEERING_ARTICLE_SCHEMA_REJECTED'
    );
  }

  if (input.action === 'prepare-publication') {
    try {
      const publicationPackage = preparePublicationPackage(article, {
        target: input.target, language: input.language,
        sourceDigest: input.sourceDigest, previewVersion: input.previewVersion
      });
      return res.status(200).json({ ...base, source: 'PUBLICATION_PACKAGE', publicationPackage });
    } catch (error) {
      const code = error?.message;
      if (code === 'ENGINEERING_ARTICLE_PREVIEW_STALE') return reject(res, 409, code);
      if (code === 'ENGINEERING_PUBLICATION_REVIEW_BLOCKED') return reject(res, 409, code);
      if (code === 'ENGINEERING_PUBLICATION_TARGET_INVALID') return reject(res, 400, code);
      return reject(res, 500, 'ENGINEERING_PUBLICATION_PREPARATION_FAILED');
    }
  }

  const preview =
    renderEngineeringArticlePreview(article);

  if (input.action === 'review-article') {
    if (input.previewVersion !== preview.previewVersion ||
        input.sourceDigest !== preview.sourceDigest) {
      return reject(res, 409, 'ENGINEERING_ARTICLE_PREVIEW_STALE');
    }
    const issues = [];
    for (const lang of ['pt', 'en']) {
      for (const field of preview.completeness.languages[lang].missing) {
        issues.push(`${lang.toUpperCase()}_MISSING_${field.toUpperCase()}`);
      }
      if (preview.languages[lang].status !== 'RENDERED') {
        issues.push(`${lang.toUpperCase()}_NOT_RENDERED`);
      }
    }
    if (!preview.completeness.evidenceReferencePresent) {
      issues.push('EVIDENCE_REFERENCE_MISSING');
    }
    return res.status(200).json({
      ...base,
      source: 'EDITORIAL_REVIEW',
      review: {
        articleId: article.articleId,
        revision: article.revision,
        previewVersion: preview.previewVersion,
        sourceDigest: preview.sourceDigest,
        status: issues.length ? 'BLOCKED' : 'READY_FOR_MANUAL_REVIEW',
        issues,
        evidenceVerification: 'NOT_PERFORMED',
        approval: 'NOT_GRANTED'
      }
    });
  }
  return res.status(200).json({
    ...base,
    source: 'EDITORIAL_PREVIEW',
    preview
  });
}
