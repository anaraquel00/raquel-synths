import {
  requireEngineeringProduction
} from './environment-guard.js';

import {
  createEngineeringAuth
} from './google-auth.js';

export async function probeEngineeringFirestore(
  env = process.env,
  authFactory = createEngineeringAuth
) {
  const config = requireEngineeringProduction(env);

  const url = new URL(
    'https://firestore.googleapis.com/v1/' +
    `projects/${config.projectId}/` +
    `databases/${config.databaseId}/` +
    'documents/portfolio-projects'
  );

  url.searchParams.set('pageSize', '1');

  try {
    const client = authFactory(env);

    const response = await client.request({
      url: url.toString(),
      method: 'GET',
      timeout: 10000,
      retry: false
    });

    if (response.status !== 200) {
      throw new Error('UNEXPECTED_STATUS');
    }

    return {
      reachable: true,
      projectId: config.projectId,
      databaseId: config.databaseId,
      mode: 'READ_ONLY'
    };
  } catch {
    // Never expose token-bearing HTTP errors.
    throw new Error(
      'ENGINEERING_FIRESTORE_READ_FAILED'
    );
  }
}
