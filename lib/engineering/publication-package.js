import { createHash } from 'node:crypto';
import { getEngineeringProject } from './project-registry.js';
import { validateEngineeringArticleDraft } from './article-schema.js';
import { renderEngineeringArticlePreview } from './article-preview.js';

export const PUBLICATION_TARGETS = Object.freeze([
  'linkedin-post', 'linkedin-article', 'aws-builder-center'
]);

// Input is a draft. A package is NOT an approval or publication record.
export function preparePublicationPackage(value, { target, language, sourceDigest, previewVersion } = {}) {
  if (!PUBLICATION_TARGETS.includes(target) || !['pt','en'].includes(language)) {
    throw new Error('ENGINEERING_PUBLICATION_TARGET_INVALID');
  }
  const article = validateEngineeringArticleDraft(value);
  const preview = renderEngineeringArticlePreview(article);
  if (preview.sourceDigest !== sourceDigest || preview.previewVersion !== previewVersion) {
    throw new Error('ENGINEERING_ARTICLE_PREVIEW_STALE');
  }
  if (!preview.completeness.bilingualComplete || !preview.rendering.bilingualRendered || !article.evidenceReference) {
    throw new Error('ENGINEERING_PUBLICATION_REVIEW_BLOCKED');
  }
  const project = getEngineeringProject(article.projectId);
  const content = article.editorial[language];
  const commitUrl = `${project.repositoryUrl}/commit/${article.evidenceReference.commitSha}`;
  const evidenceLabel = language === 'pt' ? 'Referência técnica' : 'Technical reference';
  // A short post intentionally uses the author's own summary, not AI-generated claims.
  // Long-form export preserves the original Markdown. No provider limit is asserted.
  const text = target === 'linkedin-post'
    ? `${content.title}\n\n${content.summary}\n\n${evidenceLabel}: ${commitUrl}`
    : `# ${content.title}\n\n${content.summary}\n\n${content.markdown}\n\n${evidenceLabel}: ${commitUrl}\n`;
  return {
    packageVersion: 1, articleId: article.articleId, projectId: project.id,
    revision: article.revision, sourceDigest: preview.sourceDigest, previewVersion: preview.previewVersion,
    target, language, format: target === 'linkedin-post' ? 'text' : 'markdown', text,
    textDigest: createHash('sha256').update(text,'utf8').digest('hex'),
    preparedAt: new Date().toISOString(),
    state: 'PREPARED_LOCAL', evidenceVerification: 'NOT_PERFORMED', approval: 'NOT_GRANTED',
    publication: 'NOT_PERFORMED'
  };
}
