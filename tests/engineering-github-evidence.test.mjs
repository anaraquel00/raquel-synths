import test from 'node:test';
import assert from 'node:assert/strict';

import {
  observeEngineeringGitHub
} from '../lib/engineering/github-evidence.js';

import {
  createEngineeringProjectDraft
} from '../lib/engineering/project-registry.js';

import {
  validateEngineeringProject
} from '../lib/engineering/project-schema.js';

const REPOSITORY =
  'anaraquel00/web-audio-playground';

// Synthetic SHA for tests only.
const SHA = 'a'.repeat(40);

function repository(overrides = {}) {
  return {
    id: 1473390654,
    full_name: REPOSITORY,
    owner: { login: 'anaraquel00' },
    private: false,
    visibility: 'public',
    html_url: `https://github.com/${REPOSITORY}`,
    default_branch: 'main',
    archived: false,
    disabled: false,
    license: { spdx_id: 'MIT' },
    ...overrides
  };
}

function reference(overrides = {}) {
  return {
    ref: 'refs/heads/main',
    object: {
      type: 'commit',
      sha: SHA
    },
    ...overrides
  };
}

function response(data, status = 200, headers = {}) {
  return new Response(
    JSON.stringify(data),
    {
      status,
      headers: {
        'Content-Type': 'application/json',
        ...headers
      }
    }
  );
}

function harness(...responses) {
  const calls = [];

  return {
    calls,

    transport: async (url, options) => {
      calls.push({ url, options });

      if (!responses.length) {
        throw new Error('UNEXPECTED_REQUEST');
      }

      const result = responses.shift();

      if (result instanceof Error) {
        throw result;
      }

      return result;
    }
  };
}

test('observes authorized repository and default branch SHA', async () => {
  const mock = harness(
    response(repository()),
    response(reference())
  );

  const result = await observeEngineeringGitHub(
    'web-audio',
    mock.transport
  );

  assert.equal(result.repositoryFullName, REPOSITORY);
  assert.equal(result.defaultBranch, 'main');
  assert.equal(result.commitSha, SHA);
  assert.equal(result.licenseMatches, true);

  assert.equal(
    result.commitUrl,
    `https://github.com/${REPOSITORY}/commit/${SHA}`
  );

  assert.ok(result.evidenceCandidate);
});

test('uses only fixed GitHub HTTPS GET endpoints', async () => {
  const mock = harness(
    response(repository()),
    response(reference())
  );

  await observeEngineeringGitHub(
    'web-audio',
    mock.transport
  );

  assert.deepEqual(
    mock.calls.map(call => call.url),
    [
      `https://api.github.com/repos/${REPOSITORY}`,
      `https://api.github.com/repos/${REPOSITORY}/git/ref/heads/main`
    ]
  );

  for (const call of mock.calls) {
    assert.equal(call.options.method, 'GET');
    assert.equal(call.options.redirect, 'error');
    assert.equal(call.options.credentials, 'omit');
    assert.equal(call.options.cache, 'no-store');

    assert.ok(call.options.signal);

    assert.equal(
      Object.hasOwn(call.options, 'body'),
      false
    );

    assert.equal(
      Object.keys(call.options.headers).some(
        key => /authorization|cookie/i.test(key)
      ),
      false
    );
  }
});

test('rejects unknown projects before network access', async () => {
  const mock = harness();

  await assert.rejects(
    () => observeEngineeringGitHub(
      '../unregistered',
      mock.transport
    ),
    /ENGINEERING_PROJECT_NOT_ALLOWED/
  );

  assert.equal(mock.calls.length, 0);
});

test('rejects repository identity mismatch', async () => {
  const mock = harness(
    response(repository({
      full_name: 'another-owner/web-audio-playground'
    }))
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_REPOSITORY_MISMATCH/
  );

  assert.equal(mock.calls.length, 1);
});

test('rejects a private repository response', async () => {
  const mock = harness(
    response(repository({
      private: true,
      visibility: 'private'
    }))
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_REPOSITORY_MISMATCH/
  );
});

test('rejects an unsafe default branch', async () => {
  const mock = harness(
    response(repository({
      default_branch: '../external'
    }))
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_INVALID_BRANCH/
  );

  assert.equal(mock.calls.length, 1);
});

test('supports slash-separated branch names', async () => {
  const mock = harness(
    response(repository({
      default_branch: 'release/main'
    })),

    response(reference({
      ref: 'refs/heads/release/main'
    }))
  );

  const result = await observeEngineeringGitHub(
    'web-audio',
    mock.transport
  );

  assert.equal(result.defaultBranch, 'release/main');

  assert.ok(
    mock.calls[1].url.endsWith(
      '/git/ref/heads/release/main'
    )
  );
});

test('rejects reference mismatch', async () => {
  const mock = harness(
    response(repository()),

    response(reference({
      ref: 'refs/heads/unexpected'
    }))
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_INVALID_REFERENCE/
  );
});

test('rejects invalid commit SHA', async () => {
  const mock = harness(
    response(repository()),

    response(reference({
      object: {
        type: 'commit',
        sha: 'invalid'
      }
    }))
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_INVALID_REFERENCE/
  );
});

test('license mismatch prevents evidence candidate creation', async () => {
  const mock = harness(
    response(repository({
      license: { spdx_id: 'Apache-2.0' }
    })),

    response(reference())
  );

  const result = await observeEngineeringGitHub(
    'web-audio',
    mock.transport
  );

  assert.equal(result.licenseMatches, false);
  assert.equal(result.evidenceCandidate, null);
  assert.equal(result.commitSha, SHA);
});

test('missing license is not interpreted as verified', async () => {
  const mock = harness(
    response(repository({
      license: null
    })),

    response(reference())
  );

  const result = await observeEngineeringGitHub(
    'web-audio',
    mock.transport
  );

  assert.equal(result.observedLicense, null);
  assert.equal(result.licenseMatches, false);
  assert.equal(result.evidenceCandidate, null);
});

test('reports archived status without assigning maturity', async () => {
  const mock = harness(
    response(repository({
      archived: true
    })),

    response(reference())
  );

  const result = await observeEngineeringGitHub(
    'web-audio',
    mock.transport
  );

  assert.equal(result.archived, true);

  assert.equal(
    Object.hasOwn(result, 'maturity'),
    false
  );

  assert.equal(
    Object.hasOwn(result, 'publicationStatus'),
    false
  );
});

test('handles primary rate limit without retries', async () => {
  const mock = harness(
    response({}, 403, {
      'x-ratelimit-remaining': '0'
    })
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_RATE_LIMITED/
  );

  assert.equal(mock.calls.length, 1);
});

test('handles HTTP 429 without retries', async () => {
  const mock = harness(
    response({}, 429)
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_RATE_LIMITED/
  );

  assert.equal(mock.calls.length, 1);
});

test('handles unavailable repository without fabricated evidence', async () => {
  const mock = harness(
    response({}, 404)
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_RESOURCE_NOT_FOUND/
  );
});

test('does not follow repository redirects', async () => {
  const mock = harness(
    response({}, 301, {
      Location: 'https://example.com/'
    })
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_REQUEST_REJECTED/
  );

  assert.equal(mock.calls.length, 1);
});

test('rejects oversized upstream responses', async () => {
  const mock = harness(
    response({
      unexpected: 'a'.repeat(262145)
    })
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_RESPONSE_TOO_LARGE/
  );
});

test('redacts network errors', async () => {
  const mock = harness(
    new Error('PRIVATE_UPSTREAM_TEST_DETAIL')
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    error =>
      error.message ===
      'ENGINEERING_GITHUB_UNAVAILABLE'
  );
});

test('evidence candidate satisfies the project schema without approval', async () => {
  const mock = harness(
    response(repository()),
    response(reference())
  );

  const observed = await observeEngineeringGitHub(
    'web-audio',
    mock.transport
  );

  const draft =
    createEngineeringProjectDraft('web-audio');

  draft.evidence = observed.evidenceCandidate;

  const validated =
    validateEngineeringProject(draft);

  assert.equal(validated.evidence.commitSha, SHA);
  assert.equal(validated.evidence.releaseTag, null);

  assert.equal(validated.publicationStatus, 'draft');
  assert.equal(validated.approvedRevision, null);
  assert.equal(validated.publishedSnapshotId, null);
});

import {
  observeEngineeringGitHubRelease
} from '../lib/engineering/github-evidence.js';

const RELEASE_SHA = 'b'.repeat(40);
const TAG_SHA = 'c'.repeat(40);

function release(overrides = {}) {
  return {
    id: 987654,
    url:
      `https://api.github.com/repos/${REPOSITORY}/releases/987654`,

    tag_name: 'v1.0.0',

    // Deliberately not used as commit evidence.
    target_commitish: 'main',

    draft: false,
    prerelease: false,
    immutable: false,

    published_at: '2026-11-27T10:00:00Z',

    ...overrides
  };
}

function releaseReference(
  sha = SHA,
  type = 'commit',
  tag = 'v1.0.0'
) {
  return {
    ref: `refs/tags/${tag}`,
    object: { type, sha }
  };
}

function releaseHarness(...responses) {
  return harness(
    response(repository()),
    response(reference()),
    ...responses
  );
}

test('release matching HEAD enriches evidence', async () => {
  const mock = releaseHarness(
    response(release()),
    response(releaseReference())
  );

  const result =
    await observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    );

  assert.equal(result.releaseStatus, 'MATCHES_HEAD');
  assert.equal(result.release.commitSha, SHA);
  assert.equal(result.release.tagType, 'LIGHTWEIGHT');

  assert.equal(
    result.evidenceCandidate.releaseTag,
    'v1.0.0'
  );

  const draft =
    createEngineeringProjectDraft('web-audio');

  draft.evidence = result.evidenceCandidate;

  assert.doesNotThrow(
    () => validateEngineeringProject(draft)
  );
});

test('release differing from HEAD never receives HEAD association', async () => {
  const mock = releaseHarness(
    response(release()),
    response(releaseReference(RELEASE_SHA))
  );

  const result =
    await observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    );

  assert.equal(
    result.releaseStatus,
    'DIFFERS_FROM_HEAD'
  );

  assert.equal(result.release.commitSha, RELEASE_SHA);
  assert.equal(result.evidenceCandidate.commitSha, SHA);
  assert.equal(result.evidenceCandidate.releaseTag, null);
});

test('resolves annotated tags to their actual commit', async () => {
  const mock = releaseHarness(
    response(release()),
    response(releaseReference(TAG_SHA, 'tag')),
    response({
      sha: TAG_SHA,
      object: {
        type: 'commit',
        sha: SHA
      }
    })
  );

  const result =
    await observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    );

  assert.equal(result.release.tagType, 'ANNOTATED');
  assert.equal(result.release.tagDepth, 1);
  assert.equal(result.release.tagRefSha, TAG_SHA);
  assert.equal(result.release.commitSha, SHA);

  assert.ok(
    mock.calls[4].url.endsWith(
      `/git/tags/${TAG_SHA}`
    )
  );
});

test('rejects annotated tag cycles', async () => {
  const mock = releaseHarness(
    response(release()),
    response(releaseReference(TAG_SHA, 'tag')),
    response({
      sha: TAG_SHA,
      object: {
        type: 'tag',
        sha: TAG_SHA
      }
    })
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_TAG_CHAIN_REJECTED/
  );
});

test('rejects excessive annotated tag depth', async () => {
  const second = 'd'.repeat(40);
  const third = 'e'.repeat(40);
  const fourth = 'f'.repeat(40);

  const mock = releaseHarness(
    response(release()),
    response(releaseReference(TAG_SHA, 'tag')),
    response({
      sha: TAG_SHA,
      object: { type: 'tag', sha: second }
    }),
    response({
      sha: second,
      object: { type: 'tag', sha: third }
    }),
    response({
      sha: third,
      object: { type: 'tag', sha: fourth }
    })
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_TAG_CHAIN_REJECTED/
  );

  assert.equal(mock.calls.length, 7);
});

test('rejects annotated tag identity mismatch', async () => {
  const mock = releaseHarness(
    response(release()),
    response(releaseReference(TAG_SHA, 'tag')),
    response({
      sha: RELEASE_SHA,
      object: { type: 'commit', sha: SHA }
    })
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_TAG_OBJECT_MISMATCH/
  );
});

test('rejects unsupported tag targets', async () => {
  const mock = releaseHarness(
    response(release()),
    response(releaseReference(SHA, 'tree'))
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_INVALID_TAG_OBJECT/
  );
});

test('handles missing latest release without fabricating a tag', async () => {
  const mock = releaseHarness(
    response({}, 404),
    response(repository())
  );

  const result =
    await observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    );

  assert.equal(
    result.releaseStatus,
    'LATEST_RELEASE_NOT_FOUND'
  );

  assert.equal(result.release, null);
  assert.equal(result.evidenceCandidate.releaseTag, null);
  assert.equal(mock.calls.length, 4);
});

test('does not interpret repository disappearance as missing release', async () => {
  const mock = releaseHarness(
    response({}, 404),
    response({}, 404)
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_RESOURCE_NOT_FOUND/
  );
});

test('detects changed repository identity after release 404', async () => {
  const mock = releaseHarness(
    response({}, 404),
    response(repository({ id: 999999 }))
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_REPOSITORY_CHANGED/
  );
});

test('rejects draft and prerelease responses', async () => {
  for (const overrides of [
    { draft: true },
    { prerelease: true }
  ]) {
    const mock = releaseHarness(
      response(release(overrides))
    );

    await assert.rejects(
      () => observeEngineeringGitHubRelease(
        'web-audio',
        mock.transport
      ),
      /ENGINEERING_GITHUB_INVALID_RELEASE/
    );
  }
});

test('rejects release from another repository', async () => {
  const mock = releaseHarness(
    response(release({
      url: 'https://api.github.com/repos/external/other/releases/987654'
    }))
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_INVALID_RELEASE/
  );
});

test('rejects unsafe release tags before tag requests', async () => {
  const mock = releaseHarness(
    response(release({ tag_name: '../external' }))
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_INVALID_RELEASE_TAG/
  );

  assert.equal(mock.calls.length, 3);
});

test('encodes release tags with build metadata', async () => {
  const tag = 'v1.0.0+build.1';

  const mock = releaseHarness(
    response(release({ tag_name: tag })),
    response(releaseReference(SHA, 'commit', tag))
  );

  const result =
    await observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    );

  assert.equal(
    result.evidenceCandidate.releaseTag,
    tag
  );

  assert.ok(
    mock.calls[3].url.endsWith(
      '/git/ref/tags/v1.0.0%2Bbuild.1'
    )
  );
});

test('rejects invalid release publication dates', async () => {
  const mock = releaseHarness(
    response(release({
      published_at: '2026-02-30T10:00:00Z'
    }))
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_INVALID_RELEASE_DATE/
  );
});

test('rejects mismatched release tag references', async () => {
  const mock = releaseHarness(
    response(release()),
    response(releaseReference(SHA, 'commit', 'other'))
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_TAG_REFERENCE_MISMATCH/
  );
});

test('missing release tag is not treated as missing release', async () => {
  const mock = releaseHarness(
    response(release()),
    response({}, 404)
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_RESOURCE_NOT_FOUND/
  );
});

test('release never bypasses license verification', async () => {
  const mock = harness(
    response(repository({
      license: { spdx_id: 'Apache-2.0' }
    })),
    response(reference()),
    response(release()),
    response(releaseReference())
  );

  const result =
    await observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    );

  assert.equal(result.releaseStatus, 'MATCHES_HEAD');
  assert.equal(result.licenseMatches, false);
  assert.equal(result.evidenceCandidate, null);
});

test('release rate limiting is not treated as missing release', async () => {
  const mock = releaseHarness(
    response({}, 429)
  );

  await assert.rejects(
    () => observeEngineeringGitHubRelease(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_RATE_LIMITED/
  );

  assert.equal(mock.calls.length, 3);
});

test('all release requests remain strictly read-only', async () => {
  const mock = releaseHarness(
    response(release()),
    response(releaseReference(TAG_SHA, 'tag')),
    response({
      sha: TAG_SHA,
      object: { type: 'commit', sha: SHA }
    })
  );

  await observeEngineeringGitHubRelease(
    'web-audio',
    mock.transport
  );

  for (const call of mock.calls) {
    assert.equal(call.options.method, 'GET');
    assert.equal(call.options.redirect, 'error');

    assert.equal(
      new URL(call.url).origin,
      'https://api.github.com'
    );

    assert.equal(
      Object.hasOwn(call.options, 'body'),
      false
    );
  }
});

test('rejects a recreated repository with the same name but different numeric identity', async () => {
  const mock = harness(
    response(repository({
      id: 999999
    }))
  );

  await assert.rejects(
    () => observeEngineeringGitHub(
      'web-audio',
      mock.transport
    ),
    /ENGINEERING_GITHUB_REPOSITORY_CHANGED/
  );

  assert.equal(mock.calls.length, 1);
});
