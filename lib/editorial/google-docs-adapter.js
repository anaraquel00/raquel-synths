import {
  renderEditorialHtml
} from './html-renderer.js';

function paragraphRuns(paragraph) {
  if (!Array.isArray(paragraph?.elements)) {
    throw new Error('DOCS_INVALID_PARAGRAPH');
  }

  if (paragraph.positionedObjectIds?.length) {
    throw new Error('DOCS_UNSUPPORTED_POSITIONED_OBJECT');
  }

  const runs = paragraph.elements.map(element => {
    const textRun = element.textRun;

    if (typeof textRun?.content !== 'string') {
      throw new Error(
        'DOCS_UNSUPPORTED_PARAGRAPH_ELEMENT'
      );
    }

    const style = textRun.textStyle ?? {};

    const run = {
      text: textRun.content
        .replace(/\r\n?/g, '\n')
        .replace(/\u000b/g, '\n')
    };

    if (style.bold === true) {
      run.bold = true;
    }

    if (style.italic === true) {
      run.italic = true;
    }

    if (style.link) {
      if (typeof style.link.url !== 'string') {
        throw new Error('DOCS_UNSUPPORTED_LINK');
      }

      run.href = style.link.url;
    }

    return run;
  });

  // Remove only the structural paragraph terminator.
  for (let index = runs.length - 1; index >= 0; index--) {
    if (!runs[index].text.length) continue;

    runs[index].text =
      runs[index].text.replace(/\n$/, '');

    break;
  }

  return runs.filter(run => run.text.length);
}

function headingLevel(paragraph) {
  const style =
    paragraph.paragraphStyle?.namedStyleType;

  if (style === 'TITLE') return 2;
  if (style === 'SUBTITLE') return 3;

  const match = /^HEADING_([1-6])$/.exec(
    style ?? ''
  );

  if (!match) return null;

  return Math.min(6, Number(match[1]) + 1);
}

function listDefinition(bullet, lists) {
  const level = bullet.nestingLevel ?? 0;

  if (level !== 0) {
    throw new Error('DOCS_NESTED_LIST_UNSUPPORTED');
  }

  if (
    typeof bullet.listId !== 'string' ||
    !Object.hasOwn(lists, bullet.listId)
  ) {
    throw new Error('DOCS_LIST_DEFINITION_MISSING');
  }

  const definition =
    lists[bullet.listId]
      ?.listProperties
      ?.nestingLevels?.[0];

  if (!definition) {
    throw new Error('DOCS_LIST_DEFINITION_MISSING');
  }

  if (definition.glyphType === 'DECIMAL') {
    if (
      (definition.startNumber ?? 1) !== 1 ||
      !['%0.', undefined].includes(
        definition.glyphFormat
      )
    ) {
      throw new Error('DOCS_CUSTOM_NUMBERING_UNSUPPORTED');
    }

    return true;
  }

  if (definition.glyphSymbol) {
    return false;
  }

  throw new Error('DOCS_LIST_STYLE_UNSUPPORTED');
}

function tableToBlock(table) {
  if (
    !Array.isArray(table?.tableRows) ||
    !table.tableRows.length
  ) {
    throw new Error('DOCS_INVALID_TABLE');
  }

  const rows = table.tableRows.map(row => {
    if (!Array.isArray(row.tableCells)) {
      throw new Error('DOCS_INVALID_TABLE_ROW');
    }

    return row.tableCells.map(cell => {
      const style = cell.tableCellStyle ?? {};

      if (
        (style.rowSpan ?? 1) !== 1 ||
        (style.columnSpan ?? 1) !== 1
      ) {
        throw new Error('DOCS_MERGED_CELLS_UNSUPPORTED');
      }

      if (
        !Array.isArray(cell.content) ||
        !cell.content.length
      ) {
        throw new Error('DOCS_INVALID_TABLE_CELL');
      }

      const runs = [];

      cell.content.forEach((element, index) => {
        if (
          !element.paragraph ||
          element.paragraph.bullet ||
          headingLevel(element.paragraph)
        ) {
          throw new Error(
            'DOCS_UNSUPPORTED_TABLE_CELL_CONTENT'
          );
        }

        if (index > 0) {
          runs.push({ text: '\n' });
        }

        runs.push(
          ...paragraphRuns(element.paragraph)
        );
      });

      return runs;
    });
  });

  if (
    !rows[0]?.length ||
    rows.some(row => row.length !== rows[0].length)
  ) {
    throw new Error('DOCS_NON_RECTANGULAR_TABLE');
  }

  return {
    type: 'table',
    header: false,
    rows
  };
}

export function googleDocsContentToBlocks(
  content,
  lists = {}
) {
  if (!Array.isArray(content)) {
    throw new Error('DOCS_INVALID_CONTENT');
  }

  const blocks = [];
  const seenLists = new Set();

  let currentListId = null;
  let currentList = null;

  function closeList() {
    currentListId = null;
    currentList = null;
  }

  for (const element of content) {
    // Layout information is not editorial content.
    if (element.sectionBreak) {
      closeList();
      continue;
    }

    if (element.table) {
      closeList();

      blocks.push(
        tableToBlock(element.table)
      );

      continue;
    }

    if (!element.paragraph) {
      throw new Error(
        'DOCS_UNSUPPORTED_STRUCTURAL_ELEMENT'
      );
    }

    const paragraph = element.paragraph;
    const runs = paragraphRuns(paragraph);
    const level = headingLevel(paragraph);

    if (paragraph.bullet) {
      if (level !== null) {
        throw new Error('DOCS_HEADING_LIST_UNSUPPORTED');
      }

      const ordered = listDefinition(
        paragraph.bullet,
        lists
      );

      const id = paragraph.bullet.listId;

      if (currentListId !== id) {
        if (ordered && seenLists.has(id)) {
          throw new Error(
            'DOCS_INTERRUPTED_NUMBERING_UNSUPPORTED'
          );
        }

        seenLists.add(id);

        currentListId = id;

        currentList = {
          type: 'list',
          ordered,
          items: []
        };

        blocks.push(currentList);
      }

      currentList.items.push(runs);

      continue;
    }

    closeList();

    if (level !== null && runs.length) {
      blocks.push({
        type: 'heading',
        level,
        content: runs
      });

      continue;
    }

    blocks.push({
      type: 'paragraph',
      content: runs.length ? runs : '\n'
    });
  }

  if (!blocks.length) {
    throw new Error('DOCS_EMPTY_CONTENT');
  }

  return blocks;
}

export function googleDocsContentToHtml(
  content,
  lists = {}
) {
  const blocks = googleDocsContentToBlocks(
    content,
    lists
  );

  return renderEditorialHtml(blocks);
}
