export interface EvidenceIdentity {
  id: string;
  repositoryId: number;
  repositoryFullName: string;
  repositoryUrl: string;
  license: string;
}

export interface EvidenceCandidate {
  commitSha: string;
  releaseTag: string | null;
}

export interface EvidenceObservation {
  projectId: string;
  repositoryId: number;
  defaultBranch: string;
  archived: boolean;

  commitSha: string;
  commitUrl: string;

  expectedLicense: string;
  observedLicense: string | null;
  licenseMatches: boolean;

  verifiedAt: string;

  releaseStatus:
    | 'MATCHES_HEAD'
    | 'DIFFERS_FROM_HEAD'
    | 'LATEST_RELEASE_NOT_FOUND';

  release: {
    tagName: string;
    commitSha: string;
    publishedAt: string;
    matchesHead: boolean;
  } | null;

  evidenceCandidate: EvidenceCandidate | null;
}

export type EvidenceComparison =
  | 'NOT_OBSERVED'
  | 'STORAGE_NOT_QUERIED'
  | 'PROJECT_NOT_INITIALIZED'
  | 'NO_STORED_EVIDENCE'
  | 'MATCH'
  | 'CHANGED'
  | 'CANDIDATE_BLOCKED';

function reject(): never {
  throw new Error('INVALID_EVIDENCE_RESPONSE');
}

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value)
  );
}

function isSha(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{40}$/.test(value) &&
    !/^0{40}$/.test(value)
  );
}

function isTimestamp(
  value: unknown
): value is string {
  if (typeof value !== 'string') return false;

  const date = new Date(value);

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString() === value
  );
}

function isTag(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 200 &&
    /^[a-zA-Z0-9._/+.-]+$/.test(value) &&
    !value.includes('..') &&
    value.split('/').every(part =>
      part &&
      !part.startsWith('.') &&
      !part.endsWith('.') &&
      !part.endsWith('.lock')
    )
  );
}

export function validateEvidenceResponse(
  input: unknown,
  project: EvidenceIdentity
): EvidenceObservation {
  if (
    !isRecord(input) ||
    input['schemaVersion'] !== 1 ||
    input['source'] !== 'GITHUB_PUBLIC_API' ||
    input['persistence'] !== 'NOT_WRITTEN' ||
    input['publication'] !== 'UNCHANGED' ||
    input['writesEnabled'] !== false
  ) {
    return reject();
  }

  const value = input['observation'];

  if (!isRecord(value)) return reject();

  const projectId = value['projectId'];
  const repositoryId = value['repositoryId'];
  const defaultBranch = value['defaultBranch'];
  const archived = value['archived'];
  const commitSha = value['commitSha'];
  const expectedLicense = value['expectedLicense'];
  const observedLicense = value['observedLicense'];
  const licenseMatches = value['licenseMatches'];
  const verifiedAt = value['verifiedAt'];
  const releaseStatus = value['releaseStatus'];

  if (
    projectId !== project.id ||
    repositoryId !== project.repositoryId ||
    value['repositoryFullName'] !==
      project.repositoryFullName ||
    typeof defaultBranch !== 'string' ||
    !defaultBranch ||
    defaultBranch.length > 255 ||
    /[\u0000-\u001f\u007f]/.test(defaultBranch) ||
    typeof archived !== 'boolean' ||
    !isSha(commitSha) ||
    expectedLicense !== project.license ||
    (
      observedLicense !== null &&
      (
        typeof observedLicense !== 'string' ||
        !/^[a-zA-Z0-9.+-]{1,100}$/.test(
          observedLicense
        )
      )
    ) ||
    typeof licenseMatches !== 'boolean' ||
    licenseMatches !==
      (observedLicense === expectedLicense) ||
    !isTimestamp(verifiedAt)
  ) {
    return reject();
  }

  const commitUrl =
    `${project.repositoryUrl}/commit/${commitSha}`;

  if (value['commitUrl'] !== commitUrl) {
    return reject();
  }

  if (
    releaseStatus !== 'MATCHES_HEAD' &&
    releaseStatus !== 'DIFFERS_FROM_HEAD' &&
    releaseStatus !== 'LATEST_RELEASE_NOT_FOUND'
  ) {
    return reject();
  }

  let release: EvidenceObservation['release'] = null;

  let candidateVerifiedAt = verifiedAt;

  const rawRelease = value['release'];

  if (releaseStatus === 'LATEST_RELEASE_NOT_FOUND') {
    if (rawRelease !== null) return reject();

  } else {
    if (!isRecord(rawRelease)) return reject();

    const tagName = rawRelease['tagName'];
    const releaseSha = rawRelease['commitSha'];
    const publishedAt = rawRelease['publishedAt'];
    const releaseVerifiedAt = rawRelease['verifiedAt'];
    const matchesHead = rawRelease['matchesHead'];

    if (
      !isTag(tagName) ||
      !isSha(releaseSha) ||
      !isTimestamp(publishedAt) ||
      !isTimestamp(releaseVerifiedAt) ||
      typeof matchesHead !== 'boolean' ||
      matchesHead !== (releaseSha === commitSha) ||
      matchesHead !==
        (releaseStatus === 'MATCHES_HEAD')
    ) {
      return reject();
    }

    release = {
      tagName,
      commitSha: releaseSha,
      publishedAt,
      matchesHead
    };

    if (matchesHead) {
      candidateVerifiedAt = releaseVerifiedAt;
    }
  }

  const rawCandidate = value['evidenceCandidate'];

  let evidenceCandidate: EvidenceCandidate | null = null;

  if (licenseMatches) {
    const expectedTag =
      release?.matchesHead
        ? release.tagName
        : null;

    if (
      !isRecord(rawCandidate) ||
      rawCandidate['repositoryFullName'] !==
        project.repositoryFullName ||
      rawCandidate['commitSha'] !== commitSha ||
      rawCandidate['releaseTag'] !== expectedTag ||
      rawCandidate['verifiedAt'] !== candidateVerifiedAt
    ) {
      return reject();
    }

    evidenceCandidate = {
      commitSha,
      releaseTag: expectedTag
    };

  } else if (rawCandidate !== null) {
    return reject();
  }

  return {
    projectId: project.id,
    repositoryId: project.repositoryId,
    defaultBranch,
    archived,
    commitSha,
    commitUrl,
    expectedLicense: project.license,
    observedLicense,
    licenseMatches,
    verifiedAt,
    releaseStatus,
    release,
    evidenceCandidate
  };
}

export function compareEvidence(
  observation: EvidenceObservation | undefined,
  stored: {
    storageStatus: 'STORED' | 'NOT_INITIALIZED';
    record: {
      evidence: EvidenceCandidate | null;
    } | null;
  } | undefined
): EvidenceComparison {
  if (!observation) return 'NOT_OBSERVED';

  if (!observation.evidenceCandidate) {
    return 'CANDIDATE_BLOCKED';
  }

  if (!stored) {
    return 'STORAGE_NOT_QUERIED';
  }

  if (stored.storageStatus === 'NOT_INITIALIZED') {
    return 'PROJECT_NOT_INITIALIZED';
  }

  if (!stored.record?.evidence) {
    return 'NO_STORED_EVIDENCE';
  }

  const candidate = observation.evidenceCandidate;
  const previous = stored.record.evidence;

  return (
    candidate.commitSha === previous.commitSha &&
    candidate.releaseTag === previous.releaseTag
  )
    ? 'MATCH'
    : 'CHANGED';
}
