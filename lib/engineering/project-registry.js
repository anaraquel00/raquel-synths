export const ENGINEERING_SCHEMA_VERSION = 1;

export const ENGINEERING_COLLECTIONS = Object.freeze({
  projects: 'portfolio-projects',
  articles: 'engineering-articles',
  publications: 'engineering-publications',
  snapshots: 'portfolio-snapshots'
});

const OWNER = 'anaraquel00';

const projects = [
  {
    id: 'ai-evaluation',
    repository: 'ai-coding-evaluation-lab',
    repositoryId: 1473390489,
    title: 'AI Coding Evaluation Lab',
    icon: 'smart_toy',
    license: 'Apache-2.0'
  },
  {
    id: 'angular-qa',
    repository: 'angular-qa-playground',
    repositoryId: 1473390576,
    title: 'Angular QA Playground',
    icon: 'fact_check',
    license: 'MIT'
  },
  {
    id: 'web-audio',
    repository: 'web-audio-playground',
    repositoryId: 1473390654,
    title: 'Web Audio Playground',
    icon: 'graphic_eq',
    license: 'MIT'
  },
  {
    id: 'case-studies',
    repository: 'engineering-case-studies',
    repositoryId: 1473390771,
    title: 'Engineering Case Studies',
    icon: 'library_books',
    license: 'CC-BY-4.0'
  }
];

export const ENGINEERING_PROJECTS = Object.freeze(
  projects.map(project => Object.freeze({
    ...project,
    owner: OWNER,
    repositoryFullName: `${OWNER}/${project.repository}`,
    repositoryUrl:
      `https://github.com/${OWNER}/${project.repository}`
  }))
);

export const PROJECT_MATURITY = Object.freeze([
  'foundation',
  'mvp-planned',
  'mvp-in-progress',
  'mvp-validated',
  'maintained',
  'archived'
]);

export const PROJECT_PUBLICATION_STATUS = Object.freeze([
  'draft',
  'in-review',
  'approved',
  'published',
  'archived'
]);

export function getEngineeringProject(id) {
  const project = ENGINEERING_PROJECTS.find(
    candidate => candidate.id === id
  );

  if (!project) {
    throw new Error('ENGINEERING_PROJECT_NOT_ALLOWED');
  }

  return project;
}

export function getEngineeringRepository(fullName) {
  const project = ENGINEERING_PROJECTS.find(
    candidate =>
      candidate.repositoryFullName === fullName
  );

  if (!project) {
    throw new Error('ENGINEERING_REPOSITORY_NOT_ALLOWED');
  }

  return project;
}

export function createEngineeringProjectDraft(id) {
  const project = getEngineeringProject(id);

  return {
    schemaVersion: ENGINEERING_SCHEMA_VERSION,

    revision: 1,

    projectId: project.id,

    maturity: 'foundation',

    publicationStatus: 'draft',

    editorial: {
      pt: {
        title: project.title,
        description: ''
      },
      en: {
        title: project.title,
        description: ''
      }
    },

    evidence: null,

    approvedRevision: null,

    publishedSnapshotId: null
  };
}
