import {
  ENGINEERING_SCHEMA_VERSION,
  PROJECT_MATURITY,
  PROJECT_PUBLICATION_STATUS,
  getEngineeringProject
} from './project-registry.js';

export const PROJECT_LIMITS = Object.freeze({
  title: 160,
  description: 600,
  releaseTag: 200,
  snapshotId: 128
});

function reject(code) {
  throw new Error(code);
}

function exactFields(value, fields, code) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    reject(code);
  }

  const prototype = Object.getPrototypeOf(value);

  if (
    prototype !== Object.prototype &&
    prototype !== null
  ) {
    reject(code);
  }

  const keys = Reflect.ownKeys(value);

  if (
    keys.length !== fields.length ||
    !fields.every(field =>
      Object.hasOwn(value, field)
    )
  ) {
    reject(code);
  }
}

function plainText(
  value,
  maxLength,
  code,
  allowEmpty = false
) {
  if (
    typeof value !== 'string' ||
    value.length > maxLength ||
    value !== value.trim() ||
    /[\u0000-\u001f\u007f-\u009f]/u.test(value) ||
    /[<>]/u.test(value) ||
    (!allowEmpty && !value)
  ) {
    reject(code);
  }

  return value;
}

function positiveInteger(value) {
  return (
    Number.isSafeInteger(value) &&
    value > 0
  );
}

function canonicalTimestamp(value) {
  if (typeof value !== 'string') return false;

  const parsed = new Date(value);

  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString() === value
  );
}

function validateLanguage(value) {
  exactFields(
    value,
    ['title', 'description'],
    'ENGINEERING_INVALID_LANGUAGE'
  );

  return {
    title: plainText(
      value.title,
      PROJECT_LIMITS.title,
      'ENGINEERING_INVALID_TITLE'
    ),

    description: plainText(
      value.description,
      PROJECT_LIMITS.description,
      'ENGINEERING_INVALID_DESCRIPTION',
      true
    )
  };
}

function validateEvidence(value, project) {
  if (value === null) return null;

  exactFields(
    value,
    [
      'repositoryFullName',
      'commitSha',
      'releaseTag',
      'verifiedAt'
    ],
    'ENGINEERING_INVALID_EVIDENCE'
  );

  if (
    value.repositoryFullName !==
    project.repositoryFullName
  ) {
    reject('ENGINEERING_EVIDENCE_REPOSITORY_MISMATCH');
  }

  if (
    typeof value.commitSha !== 'string' ||
    !/^[a-f0-9]{40}$/.test(value.commitSha) ||
    /^0{40}$/.test(value.commitSha)
  ) {
    reject('ENGINEERING_INVALID_COMMIT_SHA');
  }

  if (!canonicalTimestamp(value.verifiedAt)) {
    reject('ENGINEERING_INVALID_EVIDENCE_TIMESTAMP');
  }

  const releaseTag = value.releaseTag === null
    ? null
    : plainText(
        value.releaseTag,
        PROJECT_LIMITS.releaseTag,
        'ENGINEERING_INVALID_RELEASE_TAG'
      );

  return {
    repositoryFullName: value.repositoryFullName,
    commitSha: value.commitSha,
    releaseTag,
    verifiedAt: value.verifiedAt
  };
}

function validateSnapshotId(value) {
  if (value === null) return null;

  if (
    typeof value !== 'string' ||
    value.length > PROJECT_LIMITS.snapshotId ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value)
  ) {
    reject('ENGINEERING_INVALID_SNAPSHOT_ID');
  }

  return value;
}

export function validateEngineeringProject(
  value,
  expectedProjectId
) {
  exactFields(
    value,
    [
      'schemaVersion',
      'projectId',
      'revision',
      'maturity',
      'publicationStatus',
      'editorial',
      'evidence',
      'approvedRevision',
      'publishedSnapshotId'
    ],
    'ENGINEERING_INVALID_PROJECT_SCHEMA'
  );

  if (
    value.schemaVersion !== ENGINEERING_SCHEMA_VERSION
  ) {
    reject('ENGINEERING_UNSUPPORTED_SCHEMA_VERSION');
  }

  const project = getEngineeringProject(
    value.projectId
  );

  if (
    expectedProjectId !== undefined &&
    project.id !== expectedProjectId
  ) {
    reject('ENGINEERING_PROJECT_ID_MISMATCH');
  }

  if (!positiveInteger(value.revision)) {
    reject('ENGINEERING_INVALID_REVISION');
  }

  if (!PROJECT_MATURITY.includes(value.maturity)) {
    reject('ENGINEERING_INVALID_MATURITY');
  }

  if (
    !PROJECT_PUBLICATION_STATUS.includes(
      value.publicationStatus
    )
  ) {
    reject('ENGINEERING_INVALID_PUBLICATION_STATUS');
  }

  exactFields(
    value.editorial,
    ['pt', 'en'],
    'ENGINEERING_INVALID_EDITORIAL'
  );

  const editorial = {
    pt: validateLanguage(value.editorial.pt),
    en: validateLanguage(value.editorial.en)
  };

  const evidence = validateEvidence(
    value.evidence,
    project
  );

  const approvedRevision = value.approvedRevision;

  const publishedSnapshotId = validateSnapshotId(
    value.publishedSnapshotId
  );

  const status = value.publicationStatus;

  const requiresApproval =
    status === 'approved' ||
    status === 'published';

  const requiresEditorial =
    status === 'in-review' ||
    requiresApproval;

  if (
    requiresEditorial &&
    (
      !editorial.pt.description ||
      !editorial.en.description
    )
  ) {
    reject('ENGINEERING_BILINGUAL_CONTENT_REQUIRED');
  }

  if (requiresApproval) {
    if (
      !positiveInteger(approvedRevision) ||
      approvedRevision !== value.revision
    ) {
      reject('ENGINEERING_APPROVAL_REVISION_MISMATCH');
    }

    if (!evidence) {
      reject('ENGINEERING_EVIDENCE_REQUIRED');
    }
  } else if (approvedRevision !== null) {
    reject('ENGINEERING_UNEXPECTED_APPROVAL');
  }

  if (
    status === 'published' &&
    !publishedSnapshotId
  ) {
    reject('ENGINEERING_PUBLISHED_SNAPSHOT_REQUIRED');
  }

  return {
    schemaVersion: ENGINEERING_SCHEMA_VERSION,
    projectId: project.id,
    revision: value.revision,
    maturity: value.maturity,
    publicationStatus: status,
    editorial,
    evidence,
    approvedRevision,
    publishedSnapshotId
  };
}
