import { text, files, choice, toggle, tool, download, bytesOf, basename } from './schema.js';

const sample = String.raw`\documentclass{article}
\usepackage{amsmath}

\begin{document}
\section{LocalKit}
Compile LaTeX using the TeX Live engine in your browser.

\[
  \int_0^1 x^2\,dx = \frac{1}{3}
\]
\end{document}
`;
const source = text('input', 'LaTeX source', sample);
const texFiles = files('', true, 'Open .tex files and dependencies');
// Files of a dropped folder keep their paths, so that \input{chapters/one} finds them.
const pathOf = file => file.webkitRelativePath || file.name;
const nameIn = path => path.slice(path.lastIndexOf('/') + 1);
// The main file is main.tex, else the first file with a \documentclass, else the first .tex file. In a
// folder, the files closest to its top count first.
async function mainFile(files) {
  const depth = file => pathOf(file).split('/').length;
  const sources = files.filter(file => /\.tex$/i.test(file.name)).sort((a, b) => depth(a) - depth(b));
  const named = sources.find(file => /^main\.tex$/i.test(nameIn(pathOf(file))));
  if (named || sources.length < 2) return named || sources[0];
  for (const file of sources) if (/^[^%\n]*\\documentclass\b/m.test(await file.text())) return file;
  return sources[0];
}

export const tools = {
  'latex-editor': tool('Compile LaTeX locally with a bundled TeX Live engine.', [
    source, texFiles,
    choice('engine', 'Compiler', ['pdfLaTeX', 'XeLaTeX', 'LuaLaTeX']),
    choice('packages', 'Package collection', ['Automatic', 'Basic', 'Recommended', 'Extra']),
    choice('bibliography', 'Bibliography compiler', ['None', 'BibTeX', 'Biber']),
    toggle('makeindex', 'Run MakeIndex'),
    toggle('rerun', 'Run twice for cross references', true),
  ], async ({ input, files, engine, packages, bibliography, makeindex, rerun }, { signal, progress }) => {
    const url = '/busytex';
    const { needFiles } = await import('../shared/loading.js');
    await needFiles('TeX', [url + '/busytex_worker.js']);
    const { BusyTexRunner, PdfLatex, XeLatex, LuaLatex } = await import('texlyre-busytex');
    const packagePath = name => url + '/texlive-' + name + '.js';
    const basic = packagePath('basic');
    const recommended = packagePath('recommended');
    const extra = packagePath('extra');
    const catalog = [basic, recommended, extra];
    const chosen = packages === 'Extra' ? catalog : packages === 'Recommended' ? [basic, recommended] : [basic];
    const runner = new BusyTexRunner({
      busytexBasePath: url,
      preloadDataPackages: chosen,
      catalogDataPackages: packages === 'Automatic' ? catalog : chosen,
      initRetries: 0,
      onDownloadProgress: ({ percent }) => progress(`Loading TeX Live… ${Math.round(percent)}%`),
    });
    const primary = await mainFile(files);
    const mainPath = primary ? basename(pathOf(primary)) : 'main', name = nameIn(mainPath), folder = mainPath.slice(0, -name.length);
    const additionalFiles = [];
    for (const file of files.filter(file => file !== primary)) {
      const path = pathOf(file);
      if (path.includes('\\') || path.split('/').some(part => ['', '.', '..'].includes(part))) throw new Error('Use local project files with simple filenames.');
      // Biber gets all .bib files in one folder, so only the one beside the main file may use its name.
      if (bibliography === 'Biber' && path.endsWith('.bib') && files.some(other => other !== file && pathOf(other) === folder + nameIn(path))) continue;
      additionalFiles.push({ path, content: await bytesOf(file) });
    }
    const source = primary ? await primary.text() : input;
    if (!source.trim()) throw new Error('Enter LaTeX source or open a main .tex file.');
    const stop = () => runner.terminate();
    signal.addEventListener('abort', stop, { once: true });
    try {
      progress('Loading the local TeX Live engine…');
      await runner.initialize(true);
      if (signal.aborted) throw new Error('Compilation was cancelled.');
      progress('Compiling LaTeX…');
      const Engine = { pdfLaTeX: PdfLatex, XeLaTeX: XeLatex, LuaLaTeX: LuaLatex }[engine];
      const result = await new Engine(runner).compile({
        input: source, mainTexPath: mainPath + '.tex', additionalFiles,
        bibtex: bibliography === 'BibTeX', biber: bibliography === 'Biber', makeindex, rerun, shellEscape: false,
      });
      if (!result.success || !result.pdf?.length) throw new Error((result.log || 'TeX Live could not compile this document.').slice(-8000));
      return { files: [download(name + '.pdf', result.pdf, 'application/pdf')], ...(result.log ? { text: result.log.slice(-8000) } : {}) };
    } finally {
      stop();
      signal.removeEventListener('abort', stop);
    }
  }, { action: 'Compile PDF' }),
};
