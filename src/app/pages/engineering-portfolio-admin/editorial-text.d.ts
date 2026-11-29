export const TRANSLATION_SOURCE_LIMIT: number;
export function formatLinkedInText(title: string, markdown: string): string;
export function translationPlan(fields: {title:string;summary:string;markdown:string}): {
  segments:string[];restore(translated:string[]):{title:string;summary:string;markdown:string};
};
