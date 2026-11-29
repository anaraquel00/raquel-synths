import { completeLinkedInOAuth } from '../../lib/social/linkedin-oauth.js';
import { createRegistryApiHandler } from '../../lib/engineering/registry-api.js';
import {
  body,
  requireCsrf,
  requireOrigin,
  requireSession,
  secret
} from './system-logs.js';

import {
  requireEngineeringProduction
} from '../../lib/engineering/environment-guard.js';

import {
  probeEngineeringFirestore
} from '../../lib/engineering/firestore.js';

const ADMIN_ERRORS = Object.freeze({
  ORIGIN_NOT_ALLOWED: 403,
  ADMIN_SESSION_REQUIRED: 401,
  CSRF_VALIDATION_FAILED: 403,
  INVALID_JSON: 400
});

function createDiagnosticsHandler({
  probe = probeEngineeringFirestore,
  env = process.env
} = {}) {

  return async function handler(req, res) {

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'X-Robots-Tag',
      'noindex, nofollow, noarchive'
    );

    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');

        return res.status(405).json({
          code: 'METHOD_NOT_ALLOWED'
        });
      }

      const mediaType = String(
        req.headers['content-type'] || ''
      ).split(';')[0].trim().toLowerCase();

      if (mediaType !== 'application/json') {
        return res.status(415).json({
          code: 'UNSUPPORTED_MEDIA_TYPE'
        });
      }

      requireOrigin(req);

      const session = requireSession(req, secret());

      requireCsrf(req, session);

      const input = body(req);

      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        input.action !== 'diagnostics' ||
        Object.keys(input).length !== 1
      ) {
        return res.status(400).json({
          code: 'INVALID_ACTION'
        });
      }

      if (
        env.VERCEL !== '1' ||
        env.VERCEL_ENV !== 'production' ||
        (
          env.VERCEL_TARGET_ENV !== undefined &&
          env.VERCEL_TARGET_ENV !== 'production'
        )
      ) {
        return res.status(403).json({
          code: 'ENGINEERING_ENVIRONMENT_NOT_AUTHORIZED'
        });
      }

      const config = requireEngineeringProduction(env);

      const result = await probe(env);

      if (
        result?.reachable !== true ||
        result.projectId !== config.projectId ||
        result.databaseId !== config.databaseId ||
        result.mode !== 'READ_ONLY'
      ) {
        throw new Error(
          'ENGINEERING_INVALID_PROBE_RESULT'
        );
      }

      return res.status(200).json({
        authenticated: true,
        environment: 'production',
        engineeringFirestore: {
          reachable: true,
          projectId: config.projectId,
          databaseId: config.databaseId,
          mode: 'READ_ONLY'
        }
      });

    } catch (error) {

      if (
        typeof error?.code === 'string' &&
        Object.hasOwn(ADMIN_ERRORS, error.code)
      ) {
        return res.status(
          ADMIN_ERRORS[error.code]
        ).json({
          code: error.code
        });
      }

      // Never return or log raw authentication errors.
      return res.status(503).json({
        code: 'ENGINEERING_DIAGNOSTICS_UNAVAILABLE'
      });
    }
  };
}

export function createEngineeringHandler(options = {}) {
  const registry = createRegistryApiHandler({
    fallback: createDiagnosticsHandler(options),
    env: options.env ?? process.env,
    listProjects: options.listProjects,
    observeEvidence: options.observeEvidence,
    workflow: options.workflow
  });
  return async function handler(req,res) {
    // No other GET behavior changes. Never reflect provider query parameters.
    if (req.method === 'GET' && /(?:[?&])(?:state|code|error)=/.test(req.url || '')) {
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
      const result=options.workflow ? {status:403,success:false} : await completeLinkedInOAuth(req,{env:options.env??process.env});
      if(result.cookie) res.setHeader('Set-Cookie',result.cookie);
      // Clean callback URL immediately, using a fixed same-origin destination. No code or state forwarded.
      res.setHeader('Location', `https://raquelsynths.com/admin/engineering-portfolio?linkedin_connection=${result.success?'connected':'failed'}`);
      res.status(303); return res.end();
    }
    return registry(req,res);
  };
}

export default createEngineeringHandler();
