// Additions to a script before it runs, on the same lines, so that messages still name the right line. No page access.

// Every addition stands between these two comments. They keep it apart from the words around it, and typedCode() finds it.
// The second one also holds what the addition replaces.

/** Returns text without the additions that editScript() made to code in it. Uses nothing from outside its own body. */
export function typedCode(text) {
  // Where the text is a part of the script, such as one function, the second comment may be missing.
  return text.includes('/*lk[') ? text.replace(/(?: \/\*lk\[\+|\/\*lk\[)\*\/[^]*?(?:\/\*\]lk([^*]*)\*\/|$)/g, '$1') : text;
}

/**
 * Returns the function that editScript() describes, without waiting. `parse` is the function of the package
 * prettier/plugins/acorn. It uses nothing from outside its own body, so it also runs as source text in the preview frame.
 */
export function scriptEditor(parse) {
  // Every part of the syntax tree, the outer ones first.
  function* nodesOf(node) {
    const open = [node];
    while (open.length) {
      const next = open.pop();
      yield next;
      const inside = [];
      for (const [key, value] of Object.entries(next)) {
        if (key === 'comments' || key === 'tokens') continue;
        for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === 'string') inside.push(child);
      }
      open.push(...inside.reverse());
    }
  }
  const loops = new Set(['WhileStatement', 'DoWhileStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement']);
  const pages = new Set(['window', 'self', 'globalThis', 'document', 'frames']);
  const isNamed = (node, name) => node?.type === 'Identifier' && node.name === name;
  return (code, { guard, place, thrown, watch, handled, each, failed, result, enter, module = false }) => {
    let tree;
    try { tree = parse(code, { filepath: module ? 'script.mjs' : 'script.cjs' }); } catch { return null; }
    // The same text with blank comments, for places that the syntax tree does not name.
    let plain = '';
    for (const { range: [from, to] } of tree.comments) plain += code.slice(plain.length, from) + ' '.repeat(to - from);
    plain += code.slice(plain.length);
    const starts = [], ends = [];
    const insert = (at, text, skip = 0) => starts.push({ at, text, skip });
    const wrap = ({ range: [from, to] }, before, after) => { insert(from, before); ends.unshift({ at: to, text: after, skip: 0 }); };
    // A body starts after 'use strict', which has to stay the first statement.
    const begin = (body, text) => {
      const directive = body.body.findLast(statement => statement.directive);
      insert(directive?.range[1] ?? body.range[0] + 1, (directive ? ';' : '') + text);
    };
    // The promise of an async function is not within reach inside of it, but what makes it fail is. With `sync` it is what
    // another function throws. Its parameters stay as they are, because a setter, for one, must have exactly one.
    const report = (node, variables = [], sync = false) => {
      const { body, params } = node, arrow = node.type === 'ArrowFunctionExpression' ? plain.lastIndexOf('=>', body.range[0]) : -1;
      const first = ' try {' + (enter && !sync ? ` ${enter}();` : ''), last = `} catch (__error) { throw ${sync ? thrown : failed}(__error); }`, block = body.type === 'BlockStatement';
      // Inside of a block, a function may not have the name of a var or of another function.
      if (block && body.body.some(({ type, id }) => type === 'FunctionDeclaration' && variables.filter(name => name === id.name).length > 1)) return;
      const close = () => { if (block) insert(body.range[1] - 1, last); else ends.unshift({ at: node.range[1], text: `)); ${last} }`, skip: 0 }); };
      const names = params.flatMap(param => [...nodesOf(param)]).filter(({ type }) => type === 'Identifier');
      // Parameters with patterns or defaults can fail too, so they are read inside. Where the function declares one of
      // them again, or is a generator, which reports this at once, they stay.
      if (sync || params.every(({ type }) => type === 'Identifier') || node.generator || names.some(({ name }) => variables.includes(name))) {
        if (block) begin(body, first); else insert(arrow + 2, ` {${first} return ${sync ? '' : result}((`);
        close();
        return;
      }
      // As many parameters in front as the function counts in its property length.
      const optional = params.findIndex(({ type }) => /^(?:AssignmentPattern|RestElement)$/.test(type));
      const all = params.slice(0, optional < 0 ? undefined : optional).map((_, i) => `__${i}, `).join('') + '...__all';
      insert(plain.indexOf('(', node.id?.range[1] ?? node.range[0]) + 1, `${all}) ${arrow < 0 ? '' : '=> '}{${first} let [`);
      insert(plain.lastIndexOf(')', arrow < 0 ? body.range[0] : arrow), `] = [${all}];`, 1);
      if (arrow >= 0) insert(arrow, block ? '' : ` return ${result}((`, 2);
      if (block) insert(body.range[0], '', 1);
      close();
    };
    const holds = (outer, node) => outer.range[0] <= node.range[0] && node.range[1] <= outer.range[1];
    const nodes = [...nodesOf(tree)], known = new Set();
    // The names of var, and of functions, that belong to each function, and the function that each return and yield ends.
    const variables = new Map(), owners = new Map(), around = [];
    if (watch || thrown) for (const node of nodes) {
      while (around.length && !holds(around.at(-1), node)) around.pop();
      const names = node.type === 'FunctionDeclaration' ? [node.id] : node.type === 'VariableDeclaration' && node.kind === 'var' ? node.declarations.flatMap(({ id }) => [...nodesOf(id)]) : [];
      for (const name of names.filter(name => name?.type === 'Identifier').map(({ name }) => name)) if (around.length) { if (!variables.has(around.at(-1))) variables.set(around.at(-1), []); variables.get(around.at(-1)).push(name); }
      if (/^(?:Return|Yield)/.test(node.type)) owners.set(node, around.at(-1));
      if (/Function/.test(node.type)) around.push(node);
    }
    const derived = nodes.some(({ type, superClass }) => /^Class/.test(type) && superClass);
    // Where a function, or the whole script, has a name location of its own, the word means that one.
    const functions = nodes.filter(({ type }) => /Function/.test(type));
    const scopes = !place ? [] : nodes.flatMap(node => {
      const has = part => part?.type && [...nodesOf(part)].some(name => isNamed(name, 'location'));
      if (has(node.param) || node.params?.some(has)) return [node];
      const names = node.type === 'VariableDeclarator' || /Function|Class/.test(node.type) ? node.id : node.local;
      return has(names) ? [functions.findLast(outer => outer !== node && holds(outer, node)) || tree] : [];
    });
    const isPage = node => place && isNamed(node, 'location') && !known.has(node) && !scopes.some(scope => holds(scope, node));
    // The statements outside of functions. A declaration has to stay outside of a block, so only its values stand in one.
    if (thrown) for (const node of tree.body) {
      const last = `} catch (__error) { throw ${thrown}(__error); }`, value = part => wrap(part, '(() => { try { return ((', `)); ${last} })()`);
      // A function gets its name from the declaration. A pattern would fail outside of the block when there is no value.
      if (node.type === 'VariableDeclaration') {
        for (const { id, init } of node.declarations) {
          if (init && id.type !== 'Identifier') wrap(init, '(() => { try { const __value = (', `); if (__value == null) { const {} = __value; } return __value; ${last} })()`);
          else if (init && !/Function|Class|^Literal/.test(init.type)) value(init);
        }
      } else if (node.type === 'ClassDeclaration') { if (node.superClass) value(node.superClass); }
      else if (!node.directive && !/^(?:Function|Import|Export|Empty)/.test(node.type)) wrap(node, 'try {', last);
    }
    for (const node of nodes) {
      // A name after a dot or in front of a colon is not a variable.
      if (node.label) known.add(node.label);
      if (node.type === 'MemberExpression' && !node.computed) known.add(node.property);
      if (/^(?:Property|MethodDefinition|PropertyDefinition)$/.test(node.type) && !node.computed) {
        if (node.shorthand && isPage(node.key)) insert(node.key.range[0], 'location: ');
        known.add(node.key);
      }
      if (isPage(node)) insert(node.range[0], `${place}(window).`);
      if (place && node.type === 'MemberExpression' && (node.computed ? node.property.value === 'location' : isNamed(node.property, 'location'))) {
        const { object } = node, name = object.type === 'MemberExpression' && !object.computed ? object.property.name : object.name;
        if (object.type === 'ThisExpression' || pages.has(name)) wrap(object, place + '(', ')');
      }
      if (watch) {
        if (/Function/.test(node.type) && node.async) report(node, variables.get(node));
        if (node.type === 'NewExpression') {
          if (isNamed(node.callee, 'Promise')) wrap(node, watch + (enter ? `((${enter}(), ` : '('), enter ? '))' : ')');
          else if (derived && !isNamed(node.callee, 'Proxy')) wrap(node, watch + '(', ', true)');
        }
        if (node.type === 'AwaitExpression') wrap(node.argument, handled + '((', '))');
        const owner = node.argument && owners.get(node);
        // An async generator awaits what it yields and returns.
        if (owner?.async) wrap(node.argument, (node.delegate ? each : owner.generator ? handled : result) + '((', '))');
        if (node.type === 'ForOfStatement' && node.await) wrap(node.right, each + '((', '))');
      }
      if (thrown) {
        if (/Function/.test(node.type) && !node.async) report(node, variables.get(node), true);
        if (node.type === 'ThrowStatement') wrap(node.argument, thrown + '((', '))');
        if (node.type === 'CatchClause') insert(node.body.range[0] + 1, thrown + '();');
      }
      if (!guard) continue;
      if (loops.has(node.type)) {
        if (node.body.type === 'BlockStatement') insert(node.body.range[0] + 1, guard + '();');
        else wrap(node.body, `{${guard}();`, '}');
      } else if (/Function/.test(node.type) && node.body?.type === 'BlockStatement') begin(node.body, guard + '();');
      else if (node.type === 'ArrowFunctionExpression' && node.body.type !== 'BlockStatement') wrap(node.body, `(${guard}(),`, ')');
    }
    // Where one part ends and the next one starts, the end comes first. Of several ends, the inner one does.
    const edits = [...ends, ...starts].map((edit, order) => ({ ...edit, order })).sort((a, b) => a.at - b.at || a.order - b.order);
    let edited = '', from = 0;
    for (const { at, text, skip } of edits) {
      edited += code.slice(from, at);
      // Behind a slash, the mark would become the start of a comment that ends with the line.
      edited += (at > from && code[at - 1] === '/' ? ' /*lk[+*/' : '/*lk[*/') + text + `/*]lk${code.slice(at, at + skip)}*/`;
      from = at + skip;
    }
    return edited + code.slice(from);
  };
}
/**
 * Returns the script with calls of the functions named by these options, or null when the script has a mistake.
 *   guard   called at the start of every function and of every round of a loop, so that it can end the script
 *   place   receives window or document wherever the script uses its property location, and returns what is used instead
 *   thrown  receives and returns what a function that is not async, or a statement outside of functions, throws. Without
 *           an argument it hears that the script caught something
 * These five belong together. They are for finding failed promises that nothing handles:
 *   watch   receives and returns what new Promise() makes, and with a second argument what new makes of other classes
 *   failed  receives and returns every value that an async function throws
 *   result  receives and returns every value that an async function returns
 *   handled receives and returns every value that the script awaits
 *   each    receives and returns what "for await", and "yield*" in an async generator, go through
 *   enter   optional, called at the start of async functions and before new Promise(), so that it can end calls inside each
 *           other that take too much of the stack
 * `module` is for scripts that may use await outside of functions. typedCode() takes the additions out again.
 */
export async function editScript(code, options) {
  const { parsers } = await import('prettier/plugins/acorn');
  return scriptEditor(parsers.acorn.parse)(code, options);
}
