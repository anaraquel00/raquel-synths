import { randomUUID } from 'node:crypto';

import {
  getEngineeringProject
} from './project-registry.js';

export const ARTICLE_SCHEMA_VERSION = 1;

export const ARTICLE_TYPES = Object.freeze([
  'case-study',
  'architecture-note',
  'technical-article',
  'experiment-report',
  'release-note'
]);

export const ARTICLE_LANGUAGES = Object.freeze([
  'pt',
  'en'
]);

export const ARTICLE_LIMITS = Object.freeze({
  title: 160,
  summary: 600,
  markdown: 50000,
  releaseTag: 200
});

function reject(code) {
  throw new Error(code);
}

function exactFields(value, fields, code) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null
    ) ||
    Reflect.ownKeys(value).length !== fields.length ||
    !fields.every(key => Object.hasOwn(value, key))
  ) {
    reject(code);
  }
}

function validateArticleId(value) {
  if (
    typeof value !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
  ) {
    reject('ENGINEERING_INVALID_ARTICLE_ID');
  }

  return value;
}

function plainText(value, limit, code) {
  if (
    typeof value !== 'string' ||
    value.length > limit ||
    value !== value.trim() ||
    /[\u0000-\u001f\u007f-\u009f<>]/u.test(value)
  ) {
    reject(code);
  }

  return value;
}

function validateMarkdown(value) {
  if (
    typeof value !== 'string' ||
    value.length > ARTICLE_LIMITS.markdown ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value)
  ) {
    reject('ENGINEERING_INVALID_ARTICLE_MARKDOWN');
  }

  return value;
}

function validateLanguage(value) {
  exactFields(
    value,
    ['title', 'summary', 'markdown'],
    'ENGINEERING_INVALID_ARTICLE_LANGUAGE'
  );

  return {
    title: plainText(
      value.title,
      ARTICLE_LIMITS.title,
      'ENGINEERING_INVALID_ARTICLE_TITLE'
    ),

    summary: plainText(
      value.summary,
      ARTICLE_LIMITS.summary,
      'ENGINEERING_INVALID_ARTICLE_SUMMARY'
    ),

    markdown: validateMarkdown(value.markdown)
  };
}

function validateEvidenceReference(value) {
  if (value === null) return null;

  exactFields(
    value,
    ['commitSha', 'releaseTag'],
    'ENGINEERING_INVALID_ARTICLE_EVIDENCE'
  );

  if (
    typeof value.commitSha !== 'string' ||
    !/^[a-f0-9]{40}$/.test(value.commitSha) ||
    /^0{40}$/.test(value.commitSha)
  ) {
    reject('ENGINEERING_INVALID_ARTICLE_EVIDENCE_SHA');
  }

  const tag = value.releaseTag;

  if (
    tag !== null &&
    (
      typeof tag !== 'string' ||
      tag.length > ARTICLE_LIMITS.releaseTag ||
      !/^[a-zA-Z0-9._/+.-]+$/.test(tag) ||
      tag.includes('..') ||
      tag.split('/').some(part =>
        !part ||
        part.startsWith('.') ||
        part.endsWith('.') ||
        part.endsWith('.lock')
      )
    )
  ) {
    reject('ENGINEERING_INVALID_ARTICLE_RELEASE_TAG');
  }

  return {
    commitSha: value.commitSha,
    releaseTag: tag
  };
}

export function validateEngineeringArticleDraft(
  value,
  expectedArticleId
) {
  exactFields(
    value,
    [
      'schemaVersion',
      'articleId',
      'projectId',
      'revision',
      'contentType',
      'status',
      'editorial',
      'evidenceReference'
    ],
    'ENGINEERING_INVALID_ARTICLE_SCHEMA'
  );

  if (
    value.schemaVersion !== ARTICLE_SCHEMA_VERSION
  ) {
    reject('ENGINEERING_UNSUPPORTED_ARTICLE_SCHEMA');
  }

  const articleId = validateArticleId(value.articleId);

  if (
    expectedArticleId !== undefined &&
    articleId !== expectedArticleId
  ) {
    reject('ENGINEERING_ARTICLE_ID_MISMATCH');
  }

  const project = getEngineeringProject(
    value.projectId
  );

  if (
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1
  ) {
    reject('ENGINEERING_INVALID_ARTICLE_REVISION');
  }

  if (!ARTICLE_TYPES.includes(value.contentType)) {
    reject('ENGINEERING_INVALID_ARTICLE_TYPE');
  }

  // Approval and publication require separate
  // server-side operations in future gates.
  if (value.status !== 'draft') {
    reject('ENGINEERING_ARTICLE_NOT_DRAFT');
  }

  exactFields(
    value.editorial,
    ARTICLE_LANGUAGES,
    'ENGINEERING_INVALID_ARTICLE_EDITORIAL'
  );

  return {
    schemaVersion: ARTICLE_SCHEMA_VERSION,
    articleId,
    projectId: project.id,
    revision: value.revision,
    contentType: value.contentType,
    status: 'draft',

    editorial: {
      pt: validateLanguage(value.editorial.pt),
      en: validateLanguage(value.editorial.en)
    },

    evidenceReference:
      validateEvidenceReference(
        value.evidenceReference
      )
  };
}

export function createEngineeringArticleDraft(
  projectId,
  contentType = 'case-study'
) {
  const project = getEngineeringProject(projectId);

  return validateEngineeringArticleDraft({
    schemaVersion: ARTICLE_SCHEMA_VERSION,
    articleId: randomUUID(),
    projectId: project.id,
    revision: 1,
    contentType,
    status: 'draft',

    editorial: {
      pt: {
        title: '',
        summary: '',
        markdown: ''
      },
      en: {
        title: '',
        summary: '',
        markdown: ''
      }
    },

    evidenceReference: null
  });
}

export function assessArticleCompleteness(value) {
  const article =
    validateEngineeringArticleDraft(value);

  const languages = Object.fromEntries(
    ARTICLE_LANGUAGES.map(language => {
      const content = article.editorial[language];

      const missing = [];

      if (!content.title) missing.push('title');
      if (!content.summary) missing.push('summary');

      if (!content.markdown.trim()) {
        missing.push('markdown');
      }

      return [
        language,
        {
          complete: missing.length === 0,
          missing
        }
      ];
    })
  );

  return {
    languages,

    bilingualComplete:
      languages.pt.complete &&
      languages.en.complete,

    evidenceReferencePresent:
      article.evidenceReference !== null
  };
}
