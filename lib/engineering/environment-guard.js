import { readEngineeringConfig } from './config.js';

export function requireEngineeringProduction(
  env = process.env
) {
  if (
    env.VERCEL !== '1' ||
    env.VERCEL_ENV !== 'production' ||
    (
      env.VERCEL_TARGET_ENV !== undefined &&
      env.VERCEL_TARGET_ENV !== 'production'
    )
  ) {
    throw new Error(
      'ENGINEERING_ENVIRONMENT_NOT_AUTHORIZED'
    );
  }

  return readEngineeringConfig(env);
}
