// Protect backslash delimiters from Markdown parsing. Pick a marker absent
// from this document so a literal example cannot become an equation.
export function prepareInlineMath(markdown) {
  const equations = [];
  let prefix = 'LATEXINLINEPLACEHOLDER';
  while (markdown.includes(prefix)) prefix += prefix;
  const content = markdown.replace(/\\\((.+?)\\\)/g, (source, latex) => {
    const index = equations.push({ source, latex: latex.trim() }) - 1;
    return `${prefix}${index}END`;
  });
  const marker = new RegExp(`${prefix}([0-9]+)END`, 'g');

  function restoreLiteral(text) {
    return text.replace(marker, (match, index) => equations[index]?.source ?? match);
  }

  // BlockNote links contain styled text. Flattening the paragraph loses
  // both their labels and destinations, as well as neighboring text styles.
  function restoreRun(run) {
    if (run.type === 'link') {
      return { ...run, content: run.content.map(part => ({
        ...part, text: restoreLiteral(part.text),
      })) };
    }
    if (run.type !== 'text' || !run.text.includes(prefix)) return run;
    if (run.styles?.code) return { ...run, text: restoreLiteral(run.text) };

    const parts = [];
    let start = 0;
    for (const match of run.text.matchAll(marker)) {
      const equation = equations[match[1]];
      if (!equation) continue;
      if (match.index > start) parts.push({ ...run, text: run.text.slice(start, match.index) });
      parts.push({ type: 'inlineEquation', props: { latex: equation.latex } });
      start = match.index + match[0].length;
    }
    if (start < run.text.length) parts.push({ ...run, text: run.text.slice(start) });
    return parts;
  }

  function restoreCell(cell) {
    if (Array.isArray(cell)) return cell.flatMap(restoreRun);
    return { ...cell, content: cell.content.flatMap(restoreRun) };
  }

  function restore(blocks) {
    if (!equations.length) return blocks;
    return blocks.map(block => {
      const next = { ...block };
      if (block.children?.length) next.children = restore(block.children);
      if (block.content?.type === 'tableContent') {
        next.content = {
          ...block.content,
          rows: block.content.rows.map(row => ({ ...row, cells: row.cells.map(restoreCell) })),
        };
      } else if (Array.isArray(block.content)) {
        next.content = block.type === 'codeBlock'
          ? block.content.map(run => ({ ...run, text: restoreLiteral(run.text) }))
          : block.content.flatMap(restoreRun);
      }
      return next;
    });
  }

  return { content, restore };
}
