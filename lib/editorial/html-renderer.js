import {
  sanitizeEditorialHtml
} from '../system-logs/editorial-html.js';

function escapeHtml(value) {
  if (typeof value !== 'string') {
    throw new TypeError('EDITORIAL_INVALID_TEXT');
  }

  return value
    .replace(/\r\n?/g, '\n')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeLink(value) {
  if (
    typeof value !== 'string' ||
    /[\u0000-\u0020\u007f]/u.test(value)
  ) {
    throw new Error('EDITORIAL_INVALID_LINK');
  }

  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error('EDITORIAL_INVALID_LINK');
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error('EDITORIAL_INVALID_LINK');
  }

  return escapeHtml(url.href);
}

function renderInline(content) {
  const runs = typeof content === 'string'
    ? [{ text: content }]
    : content;

  if (!Array.isArray(runs)) {
    throw new TypeError('EDITORIAL_INVALID_INLINE');
  }

  return runs.map(run => {
    if (!run || typeof run !== 'object') {
      throw new TypeError('EDITORIAL_INVALID_RUN');
    }

    let value = escapeHtml(run.text)
      .replace(/\n/g, '<br />');

    if (run.code === true) {
      value = `<code>${value}</code>`;
    }

    if (run.bold === true) {
      value = `<strong>${value}</strong>`;
    }

    if (run.italic === true) {
      value = `<em>${value}</em>`;
    }

    if (run.href !== undefined) {
      const href = safeLink(run.href);

      value =
        `<a href="${href}" ` +
        'target="_blank" ' +
        `rel="noopener noreferrer">${value}</a>`;
    }

    return value;
  }).join('');
}

function renderList(block) {
  if (
    !Array.isArray(block.items) ||
    block.items.length === 0 ||
    typeof block.ordered !== 'boolean'
  ) {
    throw new TypeError('EDITORIAL_INVALID_LIST');
  }

  const tag = block.ordered ? 'ol' : 'ul';

  return `<${tag}>` +
    block.items
      .map(item => `<li>${renderInline(item)}</li>`)
      .join('') +
    `</${tag}>`;
}

function renderTable(block) {
  if (
    !Array.isArray(block.rows) ||
    !block.rows.length ||
    !Array.isArray(block.rows[0]) ||
    !block.rows[0].length
  ) {
    throw new TypeError('EDITORIAL_INVALID_TABLE');
  }

  const columns = block.rows[0].length;

  if (
    block.rows.some(
      row => !Array.isArray(row) ||
        row.length !== columns
    )
  ) {
    throw new TypeError('EDITORIAL_INVALID_TABLE');
  }

  const rows = block.rows.map((row, index) => {
    const tag = index === 0 && block.header === true
      ? 'th'
      : 'td';

    return '<tr>' +
      row.map(cell =>
        `<${tag}>${renderInline(cell)}</${tag}>`
      ).join('') +
      '</tr>';
  });

  const header = block.header === true
    ? `<thead>${rows.shift()}</thead>`
    : '';

  return `<table>${header}` +
    `<tbody>${rows.join('')}</tbody></table>`;
}

function renderBlock(block) {
  if (!block || typeof block !== 'object') {
    throw new TypeError('EDITORIAL_INVALID_BLOCK');
  }

  switch (block.type) {
    case 'paragraph':
      return `<p>${renderInline(block.content)}</p>`;

    case 'heading': {
      const level = block.level;

      if (
        !Number.isInteger(level) ||
        level < 2 ||
        level > 6
      ) {
        throw new Error('EDITORIAL_INVALID_HEADING');
      }

      return `<h${level}>` +
        renderInline(block.content) +
        `</h${level}>`;
    }

    case 'quote':
      return '<blockquote><p>' +
        renderInline(block.content) +
        '</p></blockquote>';

    case 'code':
      return '<pre><code>' +
        escapeHtml(block.text) +
        '</code></pre>';

    case 'list':
      return renderList(block);

    case 'table':
      return renderTable(block);

    default:
      throw new Error('EDITORIAL_UNSUPPORTED_BLOCK');
  }
}

export function renderEditorialHtml(blocks) {
  if (
    !Array.isArray(blocks) ||
    blocks.length === 0
  ) {
    throw new TypeError('EDITORIAL_EMPTY_CONTENT');
  }

  const html = blocks
    .map(renderBlock)
    .join('\n');

  const result = sanitizeEditorialHtml(html);

  if (result.diagnostic.publishAllowed !== 'YES') {
    throw new Error('EDITORIAL_SANITIZATION_FAILED');
  }

  return result;
}

export function plainTextToBlocks(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('EDITORIAL_EMPTY_CONTENT');
  }

  return value
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n[ \t]*\n+/)
    .map(content => ({
      type: 'paragraph',
      content
    }));
}
