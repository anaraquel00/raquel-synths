export const EXPECTED_ENGINEERING_CONFIG = Object.freeze({
  ENGINEERING_GCP_PROJECT_ID:
    'rqs-engineering-portfolio',

  ENGINEERING_GCP_PROJECT_NUMBER:
    '335727712709',

  ENGINEERING_FIRESTORE_DATABASE_ID:
    '(default)',

  ENGINEERING_WIF_POOL_ID:
    'vercel-engineering',

  ENGINEERING_WIF_PROVIDER_ID:
    'vercel-production',

  ENGINEERING_GCP_SERVICE_ACCOUNT_EMAIL:
    'rqs-engineering-backend@rqs-engineering-portfolio.iam.gserviceaccount.com',

  ENGINEERING_WRITES_ENABLED:
    'false'
});

export function readEngineeringConfig(env = process.env) {
  for (const [name, expected] of Object.entries(
    EXPECTED_ENGINEERING_CONFIG
  )) {
    if (env[name] !== expected) {
      throw new Error(
        `ENGINEERING_INVALID_CONFIG:${name}`
      );
    }
  }

  return Object.freeze({
    projectId: env.ENGINEERING_GCP_PROJECT_ID,
    projectNumber: env.ENGINEERING_GCP_PROJECT_NUMBER,
    databaseId: env.ENGINEERING_FIRESTORE_DATABASE_ID,
    poolId: env.ENGINEERING_WIF_POOL_ID,
    providerId: env.ENGINEERING_WIF_PROVIDER_ID,
    serviceAccount:
      env.ENGINEERING_GCP_SERVICE_ACCOUNT_EMAIL,
    writesEnabled: false
  });
}
