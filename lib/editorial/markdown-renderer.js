import MarkdownIt from 'markdown-it';

import {
  sanitizeEditorialHtml
} from '../system-logs/editorial-html.js';

const MAX_MARKDOWN_LENGTH = 200_000;

const parser = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: false,
  breaks: true
});

const defaultValidateLink =
  parser.validateLink.bind(parser);

parser.validateLink = value => {
  try {
    const url = new URL(value);

    return (
      defaultValidateLink(value) &&
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
};

parser.renderer.rules.image = () => {
  throw new Error(
    'EDITORIAL_MARKDOWN_IMAGE_UNSUPPORTED'
  );
};

export function renderEditorialMarkdown(value) {
  if (
    typeof value !== 'string' ||
    !value.trim()
  ) {
    throw new Error('EDITORIAL_EMPTY_MARKDOWN');
  }

  if (value.length > MAX_MARKDOWN_LENGTH) {
    throw new Error('EDITORIAL_MARKDOWN_TOO_LARGE');
  }

  const source = value.replace(/\r\n?/g, '\n');

  const env = {};

  const tokens = parser.parse(source, env);

  // Reserve H1 for the editorial page title.
  for (const token of tokens) {
    if (
      token.type === 'heading_open' ||
      token.type === 'heading_close'
    ) {
      const level = Number(token.tag.slice(1));

      token.tag = `h${Math.min(6, level + 1)}`;
    }
  }

  const html = parser.renderer.render(
    tokens,
    parser.options,
    env
  );

  const result = sanitizeEditorialHtml(html);

  if (result.diagnostic.publishAllowed !== 'YES') {
    throw new Error(
      'EDITORIAL_MARKDOWN_SANITIZATION_FAILED'
    );
  }

  return {
    inputFormat: 'markdown',
    content: result.content,
    diagnostic: result.diagnostic
  };
}
