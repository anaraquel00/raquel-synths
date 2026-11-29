import { OAUTH_ACTIONS, handleLinkedInOAuth } from '../social/linkedin-oauth.js';
import { TRANSLATION_ACTION, handleEngineeringTranslation } from './engineering-translation.js';
import { LINKEDIN_ACTIONS, handleEngineeringLinkedIn } from '../social/engineering-linkedin.js';
import {
  ARTICLE_API_ACTIONS,
  validateArticleRequestFields,
  handleArticleAction
} from './article-api.js';

import {
  observeEngineeringGitHubRelease
} from './github-evidence.js';

import {
  body,
  secret,
  requireOrigin,
  requireSession,
  requireCsrf
} from '../../api/admin/system-logs.js';

import {
  ENGINEERING_SCHEMA_VERSION,
  ENGINEERING_PROJECTS,
  getEngineeringProject
} from './project-registry.js';

import {
  buildEngineeringAuthOptions
} from './google-auth.js';

import {
  listEngineeringProjects
} from './project-repository.js';

const ACTIONS = new Set([
  ...LINKEDIN_ACTIONS,
  TRANSLATION_ACTION,
  ...OAUTH_ACTIONS,
  'registry',
  'list-projects',
  'observe-evidence',
  'workflow-status',
  'create-article',
  'read-article',
  'list-articles',
  'update-article',
  'approve-article',
  'prepare-persisted-publication',
  'list-preparation-history',
  'publish-snapshot',
  'rollback-snapshot',
  'snapshot-history',
  ...ARTICLE_API_ACTIONS
]);

const WORKFLOW_FIELDS = Object.freeze({
  'workflow-status': ['action'],
  'create-article': ['action', 'article'],
  'read-article': ['action', 'articleId'],
  'list-articles': ['action', 'projectId'],
  'update-article': ['action', 'article', 'expectedRevision', 'sourceDigest'],
  'approve-article': ['action', 'articleId', 'expectedRevision', 'sourceDigest', 'approvalStatement'],
  'prepare-persisted-publication': ['action', 'articleId', 'expectedRevision', 'sourceDigest', 'target', 'language'],
  'list-preparation-history': ['action', 'articleId'],
  'publish-snapshot': ['action', 'articleId', 'expectedRevision', 'sourceDigest', 'maturity'],
  'rollback-snapshot': ['action', 'projectId', 'snapshotId'],
  'snapshot-history': ['action', 'projectId']
});

function validWorkflowRequest(input) {
  const fields = WORKFLOW_FIELDS[input?.action];
  if (!fields || Reflect.ownKeys(input).length !== fields.length || !fields.every(field => Object.hasOwn(input, field))) return false;
  if ('articleId' in input && (typeof input.articleId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.articleId))) return false;
  if ('projectId' in input && typeof input.projectId !== 'string') return false;
  if ('expectedRevision' in input && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)) return false;
  if ('sourceDigest' in input && (typeof input.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(input.sourceDigest))) return false;
  if ('snapshotId' in input && (typeof input.snapshotId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(input.snapshotId))) return false;
  return true;
}

async function handleWorkflow(input, res, workflow) {
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > 768 * 1024) return reject(res, 413, 'ENGINEERING_ARTICLE_REQUEST_TOO_LARGE');
  if (input.action === 'workflow-status') return res.status(200).json({ schemaVersion: 1, source: 'WORKFLOW_STATUS', localSimulationEnabled: !!workflow, remoteWritesEnabled: false });
  if (!workflow) return reject(res, 403, 'ENGINEERING_LOCAL_WORKFLOW_DISABLED');
  try {
    const { action } = input;
    const result = action === 'create-article' ? await workflow.create(input.article)
      : action === 'read-article' ? await workflow.read(input.articleId)
      : action === 'list-articles' ? await workflow.list(input.projectId)
      : action === 'update-article' ? await workflow.update(input.article, input.expectedRevision, input.sourceDigest)
      : action === 'approve-article' ? await workflow.approve(input.articleId, input.expectedRevision, input.sourceDigest, input.approvalStatement)
      : action === 'prepare-persisted-publication' ? await workflow.prepare(input.articleId, input.expectedRevision, input.sourceDigest, input.target, input.language)
      : action === 'list-preparation-history' ? await workflow.preparationHistory(input.articleId)
      : action === 'publish-snapshot' ? await workflow.publishSnapshot(input.articleId, input.expectedRevision, input.sourceDigest, input.maturity)
      : action === 'rollback-snapshot' ? await workflow.rollbackSnapshot(input.projectId, input.snapshotId)
      : await workflow.snapshotHistory(input.projectId);
    return res.status(200).json({ schemaVersion: 1, source: 'LOCAL_SIMULATION',
      persistence: 'LOCAL_FILE', remoteWritesEnabled: false, result });
  } catch (error) {
    const code = typeof error?.message === 'string' && /^ENGINEERING_[A-Z_]+$/.test(error.message)
      ? error.message : 'ENGINEERING_LOCAL_WORKFLOW_FAILED';
    const status = /CONFLICT|STALE/.test(code) ? 409
      : /NOT_FOUND/.test(code) ? 404
      : /FAILED|UNAVAILABLE/.test(code) ? 503 : 400;
    return reject(res, status, code);
  }
}

const AUTH_ERRORS = Object.freeze({
  ORIGIN_NOT_ALLOWED: 403,
  ADMIN_SESSION_REQUIRED: 401,
  CSRF_VALIDATION_FAILED: 403
});

function reject(res, status, error) {
  return res.status(status).json({ error });
}

const GITHUB_ERRORS = Object.freeze({
  ENGINEERING_GITHUB_RATE_LIMITED: 429,
  ENGINEERING_GITHUB_RESOURCE_NOT_FOUND: 404,
  ENGINEERING_GITHUB_REPOSITORY_MISMATCH: 409,
  ENGINEERING_GITHUB_REPOSITORY_CHANGED: 409,
  ENGINEERING_GITHUB_UNAVAILABLE: 503,
  ENGINEERING_GITHUB_REQUEST_REJECTED: 502
});

async function observeWithDeadline(projectId) {
  const deadline = AbortSignal.timeout(20000);

  return observeEngineeringGitHubRelease(
    projectId,

    (url, options) => globalThis.fetch(
      url,
      {
        ...options,

        signal: AbortSignal.any([
          deadline,
          options.signal
        ])
      }
    )
  );
}

function productionEnvironment(env) {
  return (
    env.VERCEL === '1' &&
    env.VERCEL_ENV === 'production' &&
    (
      env.VERCEL_TARGET_ENV === undefined ||
      env.VERCEL_TARGET_ENV === 'production'
    )
  );
}

export function createRegistryApiHandler({
  fallback,
  env = process.env,
  listProjects = listEngineeringProjects,
  observeEvidence = observeWithDeadline,
  workflow = null
}) {
  return async function registryHandler(req, res) {
    let input;

    try {
      input = body(req);
    } catch {
      return fallback(req, res);
    }

    // Preserve the existing diagnostics contract.
    // Unknown actions remain subject to its existing
    // rejection and authentication controls.
    if (!ACTIONS.has(input?.action)) {
      return fallback(req, res);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin, Sec-Fetch-Site');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');

    try {
      if (req.method !== 'POST') {
        return reject(
          res,
          405,
          'METHOD_NOT_ALLOWED'
        );
      }

      const contentType = String(
        req.headers['content-type'] || ''
      ).split(';')[0].trim().toLowerCase();

      if (contentType !== 'application/json') {
        return reject(
          res,
          415,
          'UNSUPPORTED_MEDIA_TYPE'
        );
      }

      requireOrigin(req);

      const session = requireSession(
        req,
        secret()
      );

      requireCsrf(req, session);

      if (input.action === TRANSLATION_ACTION) {
        if (workflow || req.headers.origin !== 'https://raquelsynths.com') return reject(res, 403, 'TRANSLATION_DISABLED');
        const result = await handleEngineeringTranslation(input, {env});
        return res.status(result.status).json(result.body);
      }

      if (OAUTH_ACTIONS.includes(input?.action)) {
        if (workflow) return reject(res, 403, 'LINKEDIN_WRITES_DISABLED');
        if (input.action === 'linkedin-connect-start' && req.headers.origin !== 'https://raquelsynths.com') return reject(res, 403, 'LINKEDIN_CANONICAL_ORIGIN_REQUIRED');
        const result = await handleLinkedInOAuth(input, {env});
        if (result.cookie) res.setHeader('Set-Cookie', result.cookie);
        return res.status(result.status).json(result.body);
      }

      if (LINKEDIN_ACTIONS.includes(input?.action)) {
        // Injected local simulator must never reach the real publisher.
        if (workflow) return reject(res, 403, 'LINKEDIN_WRITES_DISABLED');
        const result = await handleEngineeringLinkedIn(input, {env});
        return res.status(result.status).json(result.body);
      }

      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        !Object.hasOwn(input, 'action') ||
        (
          ARTICLE_API_ACTIONS.includes(input.action)
            ? !validateArticleRequestFields(input)
            : Object.hasOwn(WORKFLOW_FIELDS, input.action)
              ? !validWorkflowRequest(input)
            : input.action === 'observe-evidence'
              ? (
                  Object.keys(input).length !== 2 ||
                  !Object.hasOwn(input, 'projectId') ||
                  typeof input.projectId !== 'string'
                )
              : Object.keys(input).length !== 1
        )
      ) {
        return reject(
          res,
          400,
          'INVALID_ENGINEERING_REQUEST'
        );
      }

      if (ARTICLE_API_ACTIONS.includes(input.action)) {
        return handleArticleAction(input, res);
      }

      if (Object.hasOwn(WORKFLOW_FIELDS, input.action)) {
        return handleWorkflow(input, res, env.VERCEL === '1' || ['production','preview'].includes(env.VERCEL_ENV) ? null : workflow);
      }

      if (input.action === 'registry') {
        return res.status(200).json({
          schemaVersion: ENGINEERING_SCHEMA_VERSION,
          source: 'STATIC_REGISTRY',
          persistence: 'NOT_QUERIED',
          writesEnabled: false,
          projects: ENGINEERING_PROJECTS
        });
      }

      if (input.action === 'observe-evidence') {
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

        let observation;

        try {
          observation = await observeEvidence(
            project.id
          );

        } catch (error) {
          const code = error?.message;

          if (
            typeof code === 'string' &&
            Object.hasOwn(GITHUB_ERRORS, code)
          ) {
            return reject(
              res,
              GITHUB_ERRORS[code],
              code
            );
          }

          return reject(
            res,
            502,
            'ENGINEERING_EVIDENCE_VERIFICATION_FAILED'
          );
        }

        if (
          observation?.projectId !== project.id ||
          observation.repositoryId !== project.repositoryId ||
          observation.repositoryFullName !==
            project.repositoryFullName
        ) {
          return reject(
            res,
            409,
            'ENGINEERING_GITHUB_REPOSITORY_MISMATCH'
          );
        }

        return res.status(200).json({
          schemaVersion: ENGINEERING_SCHEMA_VERSION,
          source: 'GITHUB_PUBLIC_API',
          persistence: 'NOT_WRITTEN',
          publication: 'UNCHANGED',
          writesEnabled: false,
          observation
        });
      }

      if (!productionEnvironment(env)) {
        return reject(
          res,
          403,
          'ENGINEERING_REGISTRY_ENVIRONMENT_REJECTED'
        );
      }

      try {
        buildEngineeringAuthOptions(env);
      } catch {
        return reject(
          res,
          503,
          'ENGINEERING_REGISTRY_CONFIGURATION_REJECTED'
        );
      }

      const projects = await listProjects(env);

      return res.status(200).json({
        schemaVersion: ENGINEERING_SCHEMA_VERSION,
        source: 'FIRESTORE',
        persistence: 'QUERIED',
        projectId: 'rqs-engineering-portfolio',
        databaseId: '(default)',
        writesEnabled: false,
        projects
      });

    } catch (error) {
      if (Object.hasOwn(AUTH_ERRORS, error?.code)) {
        return reject(
          res,
          AUTH_ERRORS[error.code],
          error.code
        );
      }

      // Never expose upstream responses, credentials,
      // tokens, stack traces or configuration values.
      return reject(
        res,
        503,
        'ENGINEERING_REGISTRY_UNAVAILABLE'
      );
    }
  };
}
