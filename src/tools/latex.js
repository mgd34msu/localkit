import { text, files, choice, toggle, tool, download, bytesOf, basename } from './schema.js';

// These parts load with the first run that uses them, because every page loads this file.
let explainTeXError, jobName, mainFile, missingNote, nameIn, pathOf, texSources, wantedFiles;
const needTex = async () => { ({ explainTeXError, jobName, mainFile, missingNote, nameIn, pathOf, texSources, wantedFiles } = await import('../shared/tex.js')); };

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
// Each collection comes with a list of its files. null if it cannot be read.
async function fileList(url) {
  const response = await fetch(url).catch(() => null);
  return response?.ok ? response.text().catch(() => null) : null;
}
const holds = (list, names) => names.some(name => list.includes(`/${name}\n`));

export const tools = {
  'latex-editor': tool('Write LaTeX or open a .tex project and compile it to PDF with a bundled TeX Live.', [
    source, texFiles,
    choice('engine', 'Compiler', ['pdfLaTeX', 'XeLaTeX', 'LuaLaTeX']),
    choice('packages', 'Package collection', ['Automatic', 'Basic', 'Recommended', 'Extra']),
    choice('bibliography', 'Bibliography compiler', ['None', 'BibTeX', 'Biber']),
    toggle('makeindex', 'Run MakeIndex'),
    toggle('rerun', 'Run twice for cross references', true),
  ], async ({ input, files, engine, packages, bibliography, makeindex, rerun }, { signal, progress }) => {
    await needTex();
    const url = '/busytex';
    const { lookForFiles, needFiles, ofEngine, startEngine } = await import('../shared/loading.js');
    await needFiles('TeX', [url + '/busytex_worker.js']);
    const { BusyTexRunner, PdfLatex, XeLatex, LuaLatex, isPackageCached } = await ofEngine('TeX', import('texlyre-busytex'));
    const primary = await mainFile(files), { contents, note: encodings } = await texSources(files, engine);
    const mainPath = primary ? basename(pathOf(primary)) : 'main', name = nameIn(mainPath), folder = mainPath.slice(0, -name.length);
    const additionalFiles = [];
    for (const file of files.filter(file => file !== primary)) {
      const path = pathOf(file);
      if (path.includes('\\') || path.split('/').some(part => ['', '.', '..'].includes(part))) throw new Error('Use local project files with simple filenames.');
      // Biber gets all .bib files in one folder, so only the one beside the main file may use its name.
      if (bibliography === 'Biber' && path.endsWith('.bib') && files.some(other => other !== file && pathOf(other) === folder + nameIn(path))) continue;
      additionalFiles.push({ path, content: contents.get(file) ?? await bytesOf(file) });
    }
    const source = primary ? contents.get(primary) : input;
    if (typeof source === 'string' ? !source.trim() : !source.length) throw new Error('Enter LaTeX source or open a main .tex file.');
    const job = jobName(name, additionalFiles.filter(file => file.path.startsWith(folder)).map(file => file.path.slice(folder.length)));
    // An earlier PDF under the output name would be handed back as the result when TeX makes none.
    const projectFiles = additionalFiles.filter(file => file.path !== folder + job + '.pdf');
    const Engine = { pdfLaTeX: PdfLatex, XeLaTeX: XeLatex, LuaLaTeX: LuaLatex }[engine];
    const compile = async (collection, loading) => {
      // Each collection holds everything of the smaller ones, and its own index of files and fonts under the same
      // names. Only one is loaded: of two, the download that ends last would replace the other's index.
      const only = [`${url}/texlive-${collection}.js`];
      const runner = new BusyTexRunner({
        busytexBasePath: url,
        preloadDataPackages: only,
        catalogDataPackages: only,
        initRetries: 0,
        onDownloadProgress: ({ percent }) => progress(`Loading TeX Live… ${Math.round(percent)}%`),
      });
      const stop = () => runner.terminate();
      signal.addEventListener('abort', stop, { once: true });
      try {
        progress(loading);
        // Biber is loaded only for a document that uses it. Without its files TeX runs alone, and its log tells whether they
        // are needed.
        let noBiber = null;
        if (bibliography === 'Biber') lookForFiles('TeX', ['biber.js', 'biber.wasm', 'biber.data'].map(name => `${url}/${name}`)).catch(error => { noBiber = error; });
        const parts = ['busytex_biber.js', 'busytex_pipeline.js', 'busytex.js', 'busytex.wasm', `texlive-${collection}.js`];
        // The package keeps the files of a collection in the browser.
        if (!await isPackageCached(only[0])) parts.push(`texlive-${collection}.data`);
        await startEngine('TeX', parts.map(name => `${url}/${name}`), runner.initialize(true), signal);
        if (signal.aborted) throw new Error('Compilation was cancelled.');
        progress('Compiling LaTeX…');
        const result = await new Engine(runner).compile({
          input: source, mainTexPath: folder + job + '.tex', additionalFiles: projectFiles,
          bibtex: bibliography === 'BibTeX', biber: bibliography === 'Biber' && !noBiber, makeindex, rerun, shellEscape: false,
        });
        if (noBiber && /Please \(re\)run Biber/.test(result.log)) throw noBiber;
        return result;
      } catch (error) {
        // An engine that gives up is a failed compilation like any other, with its report as the log.
        if (!error.message?.startsWith('Exception during compilation:')) throw error;
        return { success: false, log: error.message };
      } finally {
        stop();
        signal.removeEventListener('abort', stop);
      }
    };
    let loaded = { Recommended: 'recommended', Extra: 'extra' }[packages] || 'basic', result = await compile(loaded, 'Loading the local TeX Live engine…');
    // Without the second run the library reports success even when TeX made no PDF.
    const failed = () => !result.success || !result.pdf?.length;
    // Automatic starts small. The library only reads \usepackage lines, so a class, or a package named another way,
    // is first missed here. Recommended is tried before Extra, which takes much longer to load. BibTeX goes on
    // without a style that it does not find.
    while (packages === 'Automatic' && loaded !== 'extra' && !signal.aborted && (failed() || /I couldn't open style file/.test(result.log))) {
      const wanted = wantedFiles(result.log, files.map(file => file.name));
      if (!wanted.length) break;
      let list = loaded === 'basic' ? await fileList(url + '/texlive-recommended.txt') : null;
      if (list && wanted.every(names => holds(list, names))) loaded = 'recommended';
      else {
        list = await fileList(url + '/texlive-extra.txt');
        if (list && !wanted.some(names => holds(list, names))) break;
        loaded = 'extra';
      }
      result = await compile(loaded, 'Loading more TeX packages…');
    }
    if (failed()) {
      const why = [explainTeXError(result.log, { packages }) || 'TeX Live could not compile this document.', encodings].filter(Boolean).join(' ');
      throw new Error(result.log ? `${why}\n\nThe end of the TeX log:\n${result.log.slice(-8000)}` : why);
    }
    return {
      files: [download(name + '.pdf', result.pdf, 'application/pdf')],
      ...(result.log ? { text: result.log.slice(-8000) } : {}),
      note: [encodings, missingNote(result.log, { packages })].filter(Boolean).join(' ') || undefined,
    };
  }, { action: 'Compile PDF' }),
};
