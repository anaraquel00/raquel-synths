import { projectPublishedPortfolio } from '../lib/engineering/public-portfolio-projection.js';

// Public dynamic data is available only when a local simulation is explicitly
// injected. The deployed default always returns the static fallback.
export function createPublicPortfolioHandler({ workflow = null, env = process.env } = {}) {
  return async function publicPortfolio(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET') return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    if (req.url && req.url.includes('?')) return res.status(400).json({ error: 'INVALID_REQUEST' });
    if (!workflow || env.VERCEL === '1' || ['production','preview'].includes(env.VERCEL_ENV)) return res.status(200).json({ schemaVersion: 1, source: 'STATIC_FALLBACK', entries: [] });
    try {
      const entries = await workflow.publicSnapshots();
      const projection = projectPublishedPortfolio(entries);
      return res.status(200).json({ schemaVersion: 1, source: 'LOCAL_SIMULATION', entries, projection });
    } catch {
      return res.status(503).json({ error: 'ENGINEERING_PUBLIC_SNAPSHOT_UNAVAILABLE' });
    }
  };
}

export default createPublicPortfolioHandler();
