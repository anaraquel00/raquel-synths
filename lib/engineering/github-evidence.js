import {
  getEngineeringProject
} from './project-registry.js';

const GITHUB_API = 'https://api.github.com';

const API_VERSION = '2026-03-10';

const MAX_RESPONSE_BYTES = 262144;

function reject(code) {
  throw new Error(code);
}

function isRecord(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
  );
}

async function readJson(response) {
  if (!response.body) {
    reject('ENGINEERING_GITHUB_INVALID_RESPONSE');
  }

  const reader = response.body.getReader();

  const decoder = new TextDecoder(
    'utf-8',
    { fatal: true }
  );

  let bytes = 0;
  let text = '';

  try {
    while (true) {
      const { done, value } =
        await reader.read();

      if (done) break;

      bytes += value.byteLength;

      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();

        reject(
          'ENGINEERING_GITHUB_RESPONSE_TOO_LARGE'
        );
      }

      text += decoder.decode(
        value,
        { stream: true }
      );
    }

    text += decoder.decode();

  } finally {
    reader.releaseLock();
  }

  return JSON.parse(text);
}

async function requestGitHub(path, transport) {
  let response;

  try {
    response = await transport(
      `${GITHUB_API}${path}`,
      {
        method: 'GET',

        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': API_VERSION,
          'User-Agent': 'RQS-Engineering-Portfolio'
        },

        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(8000)
      }
    );

  } catch {
    reject('ENGINEERING_GITHUB_UNAVAILABLE');
  }

  if (
    response.status === 429 ||
    (
      response.status === 403 &&
      (
        response.headers.get(
          'x-ratelimit-remaining'
        ) === '0' ||
        response.headers.has('retry-after')
      )
    )
  ) {
    reject('ENGINEERING_GITHUB_RATE_LIMITED');
  }

  if (response.status === 404) {
    reject('ENGINEERING_GITHUB_RESOURCE_NOT_FOUND');
  }

  if (!response.ok || response.redirected) {
    reject('ENGINEERING_GITHUB_REQUEST_REJECTED');
  }

  const contentType = response.headers
    .get('content-type') || '';

  if (!contentType.toLowerCase().includes('application/json')) {
    reject('ENGINEERING_GITHUB_INVALID_RESPONSE');
  }

  try {
    return await readJson(response);

  } catch (error) {
    if (
      error?.message ===
      'ENGINEERING_GITHUB_RESPONSE_TOO_LARGE'
    ) {
      throw error;
    }

    reject('ENGINEERING_GITHUB_INVALID_RESPONSE');
  }
}

function encodeBranch(branch) {
  if (
    typeof branch !== 'string' ||
    branch.length > 255 ||
    !/^[a-zA-Z0-9._/-]+$/.test(branch) ||
    branch.includes('..')
  ) {
    reject('ENGINEERING_GITHUB_INVALID_BRANCH');
  }

  const parts = branch.split('/');

  if (parts.some(part =>
    !part ||
    part.startsWith('.') ||
    part.endsWith('.') ||
    part.endsWith('.lock')
  )) {
    reject('ENGINEERING_GITHUB_INVALID_BRANCH');
  }

  return parts
    .map(encodeURIComponent)
    .join('/');
}

function validateRepository(data, project) {
  if (
    !isRecord(data) ||
    data.full_name !== project.repositoryFullName ||
    data.owner?.login !== project.owner ||
    data.private !== false ||
    data.visibility !== 'public' ||
    data.html_url !== project.repositoryUrl ||
    !Number.isSafeInteger(data.id) ||
    data.id <= 0 ||
    typeof data.archived !== 'boolean' ||
    data.disabled !== false
  ) {
    reject('ENGINEERING_GITHUB_REPOSITORY_MISMATCH');
  }

  if (data.id !== project.repositoryId) {
    reject('ENGINEERING_GITHUB_REPOSITORY_CHANGED');
  }

  encodeBranch(data.default_branch);

  const license = data.license?.spdx_id;

  if (
    license != null &&
    (
      typeof license !== 'string' ||
      license.length > 100 ||
      !/^[a-zA-Z0-9.+-]+$/.test(license)
    )
  ) {
    reject('ENGINEERING_GITHUB_INVALID_LICENSE');
  }

  return {
    repositoryId: data.id,
    defaultBranch: data.default_branch,
    archived: data.archived,
    license: license ?? null
  };
}

function validateReference(data, branch) {
  if (
    !isRecord(data) ||
    data.ref !== `refs/heads/${branch}` ||
    data.object?.type !== 'commit' ||
    typeof data.object?.sha !== 'string' ||
    !/^[a-f0-9]{40}$/.test(data.object.sha) ||
    /^0{40}$/.test(data.object.sha)
  ) {
    reject('ENGINEERING_GITHUB_INVALID_REFERENCE');
  }

  return data.object.sha;
}

export async function observeEngineeringGitHub(
  projectId,
  transport = globalThis.fetch
) {
  // Reject unknown identities before network access.
  const project = getEngineeringProject(projectId);

  const base =
    `/repos/${project.repositoryFullName}`;

  const repository = validateRepository(
    await requestGitHub(base, transport),
    project
  );

  const branch = encodeBranch(
    repository.defaultBranch
  );

  const commitSha = validateReference(
    await requestGitHub(
      `${base}/git/ref/heads/${branch}`,
      transport
    ),

    repository.defaultBranch
  );

  const verifiedAt = new Date().toISOString();

  const licenseMatches =
    repository.license === project.license;

  return {
    projectId: project.id,
    repositoryFullName: project.repositoryFullName,

    repositoryId: repository.repositoryId,
    defaultBranch: repository.defaultBranch,
    archived: repository.archived,

    commitSha,

    commitUrl:
      `${project.repositoryUrl}/commit/${commitSha}`,

    expectedLicense: project.license,
    observedLicense: repository.license,
    licenseMatches,

    verifiedAt,

    evidenceCandidate: licenseMatches
      ? {
          repositoryFullName:
            project.repositoryFullName,

          commitSha,
          releaseTag: null,
          verifiedAt
        }
      : null
  };
}

const MAX_TAG_DEPTH = 3;

function validReleaseSha(value) {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{40}$/.test(value) &&
    !/^0{40}$/.test(value)
  );
}

function encodeReleaseTag(tag) {
  if (
    typeof tag !== 'string' ||
    !tag ||
    tag.length > 200 ||
    !/^[a-zA-Z0-9._/+.-]+$/.test(tag) ||
    tag.includes('..')
  ) {
    reject('ENGINEERING_GITHUB_INVALID_RELEASE_TAG');
  }

  const parts = tag.split('/');

  if (parts.some(part =>
    !part ||
    part.startsWith('.') ||
    part.endsWith('.') ||
    part.endsWith('.lock')
  )) {
    reject('ENGINEERING_GITHUB_INVALID_RELEASE_TAG');
  }

  return parts.map(encodeURIComponent).join('/');
}

function validateRelease(data, base) {
  if (
    !isRecord(data) ||
    !Number.isSafeInteger(data.id) ||
    data.id <= 0 ||
    data.draft !== false ||
    data.prerelease !== false ||
    data.url !== `${GITHUB_API}${base}/releases/${data.id}` ||
    typeof data.published_at !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(data.published_at)
  ) {
    reject('ENGINEERING_GITHUB_INVALID_RELEASE');
  }

  const published = new Date(data.published_at);

  if (
    !Number.isFinite(published.getTime()) ||
    published.toISOString() !==
      data.published_at.replace(/Z$/, '.000Z')
  ) {
    reject('ENGINEERING_GITHUB_INVALID_RELEASE_DATE');
  }

  encodeReleaseTag(data.tag_name);

  return {
    releaseId: data.id,
    tagName: data.tag_name,
    publishedAt: published.toISOString(),
    immutable: data.immutable === true
  };
}

function validateReleaseObject(object) {
  if (
    !isRecord(object) ||
    !['commit', 'tag'].includes(object.type) ||
    !validReleaseSha(object.sha)
  ) {
    reject('ENGINEERING_GITHUB_INVALID_TAG_OBJECT');
  }

  return {
    type: object.type,
    sha: object.sha
  };
}

async function resolveReleaseCommit(
  base,
  tagName,
  transport
) {
  const encoded = encodeReleaseTag(tagName);

  const reference = await requestGitHub(
    `${base}/git/ref/tags/${encoded}`,
    transport
  );

  if (
    !isRecord(reference) ||
    reference.ref !== `refs/tags/${tagName}`
  ) {
    reject('ENGINEERING_GITHUB_TAG_REFERENCE_MISMATCH');
  }

  let object = validateReleaseObject(reference.object);

  const tagType =
    object.type === 'tag'
      ? 'ANNOTATED'
      : 'LIGHTWEIGHT';

  const tagRefSha = object.sha;

  const visited = new Set();

  let depth = 0;

  while (object.type === 'tag') {
    if (
      visited.has(object.sha) ||
      depth >= MAX_TAG_DEPTH
    ) {
      reject('ENGINEERING_GITHUB_TAG_CHAIN_REJECTED');
    }

    visited.add(object.sha);

    depth++;

    const tag = await requestGitHub(
      `${base}/git/tags/${object.sha}`,
      transport
    );

    if (
      !isRecord(tag) ||
      tag.sha !== object.sha
    ) {
      reject('ENGINEERING_GITHUB_TAG_OBJECT_MISMATCH');
    }

    object = validateReleaseObject(tag.object);
  }

  return {
    commitSha: object.sha,
    tagRefSha,
    tagType,
    tagDepth: depth
  };
}

export async function observeEngineeringGitHubRelease(
  projectId,
  transport = globalThis.fetch
) {
  const project = getEngineeringProject(projectId);

  const head = await observeEngineeringGitHub(
    projectId,
    transport
  );

  const base =
    `/repos/${project.repositoryFullName}`;

  let releaseResponse;

  try {
    releaseResponse = await requestGitHub(
      `${base}/releases/latest`,
      transport
    );

  } catch (error) {
    if (
      error?.message !==
      'ENGINEERING_GITHUB_RESOURCE_NOT_FOUND'
    ) {
      throw error;
    }

    // A 404 alone does not prove that the repository
    // still exists or that no release was ever created.
    const current = validateRepository(
      await requestGitHub(base, transport),
      project
    );

    if (current.repositoryId !== head.repositoryId) {
      reject('ENGINEERING_GITHUB_REPOSITORY_CHANGED');
    }

    if (
      current.defaultBranch !== head.defaultBranch ||
      current.license !== head.observedLicense ||
      current.archived !== head.archived
    ) {
      reject('ENGINEERING_GITHUB_REPOSITORY_CHANGED');
    }

    return {
      ...head,
      releaseStatus: 'LATEST_RELEASE_NOT_FOUND',
      release: null
    };
  }

  const metadata = validateRelease(
    releaseResponse,
    base
  );

  const resolved = await resolveReleaseCommit(
    base,
    metadata.tagName,
    transport
  );

  const verifiedAt = new Date().toISOString();

  const matchesHead =
    resolved.commitSha === head.commitSha;

  const release = {
    ...metadata,
    ...resolved,

    matchesHead,

    releaseUrl:
      `${project.repositoryUrl}/releases/tag/` +
      encodeReleaseTag(metadata.tagName),

    commitUrl:
      `${project.repositoryUrl}/commit/${resolved.commitSha}`,

    verifiedAt
  };

  return {
    ...head,

    releaseStatus: matchesHead
      ? 'MATCHES_HEAD'
      : 'DIFFERS_FROM_HEAD',

    release,

    // Never attach an unrelated release tag to HEAD.
    evidenceCandidate:
      head.evidenceCandidate && matchesHead
        ? {
            ...head.evidenceCandidate,
            releaseTag: metadata.tagName,
            verifiedAt
          }
        : head.evidenceCandidate
  };
}
