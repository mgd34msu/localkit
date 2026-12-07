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
    const primary = files.find(file => /^main\.tex$/i.test(file.name)) || files.find(file => /\.tex$/i.test(file.name));
    const name = primary ? basename(primary.name) : 'main';
    const additionalFiles = [];
    for (const file of files.filter(file => file !== primary)) {
      const path = file.name;
      if (!path || path === '.' || path === '..' || /[\\/]/.test(path)) throw new Error('Use local project files with simple filenames.');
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
        input: source, mainTexPath: name + '.tex', additionalFiles,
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
