import { getVercelOidcToken } from '@vercel/oidc';
import { IdentityPoolClient } from 'google-auth-library';

import {
  requireEngineeringProduction
} from './environment-guard.js';

export function buildEngineeringAuthOptions(
  env = process.env,
  tokenSupplier = getVercelOidcToken
) {
  const config = requireEngineeringProduction(env);

  const providerResource =
    `projects/${config.projectNumber}` +
    `/locations/global` +
    `/workloadIdentityPools/${config.poolId}` +
    `/providers/${config.providerId}`;

  return {
    audience:
      `//iam.googleapis.com/${providerResource}`,

    subject_token_type:
      'urn:ietf:params:oauth:token-type:jwt',

    token_url:
      'https://sts.googleapis.com/v1/token',

    service_account_impersonation_url:
      'https://iamcredentials.googleapis.com/v1/' +
      `projects/-/serviceAccounts/` +
      `${config.serviceAccount}:generateAccessToken`,

    scopes: [
      'https://www.googleapis.com/auth/datastore'
    ],

    subject_token_supplier: {
      async getSubjectToken() {
        try {
          const token = await tokenSupplier();

          if (
            typeof token !== 'string' ||
            !token.trim()
          ) {
            throw new Error('INVALID_TOKEN');
          }

          return token;
        } catch {
          throw new Error(
            'ENGINEERING_OIDC_TOKEN_UNAVAILABLE'
          );
        }
      }
    }
  };
}

export function createEngineeringAuth(
  env = process.env
) {
  return new IdentityPoolClient(
    buildEngineeringAuthOptions(env)
  );
}
