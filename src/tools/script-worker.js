import { getQuickJS } from 'quickjs-emscripten';

self.onmessage = async ({ data }) => {
  let runtime, vm;
  try {
    if (data.code.length > 100000) throw new Error('The script must be below 100,000 characters.');
    const engine = await getQuickJS();
    runtime = engine.newRuntime();
    runtime.setMemoryLimit(16 * 1024 * 1024);
    runtime.setMaxStackSize(256 * 1024);
    const until = Date.now() + 900;
    runtime.setInterruptHandler(() => Date.now() > until);
    vm = runtime.newContext();
    const logs = [];
    const consoleObject = vm.newObject();
    for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
      const fn = vm.newFunction(level, (...args) => {
        if (logs.length >= 100) return;
        const result = args.map(arg => {
          const value = vm.dump(arg);
          try { return typeof value === 'string' ? value : JSON.stringify(value) ?? String(value); }
          catch { return String(value); }
        }).join(' ');
        logs.push((level === 'log' ? '' : level + ': ') + result.slice(0, 4000));
      });
      vm.setProp(consoleObject, level, fn);
      fn.dispose();
    }
    vm.setProp(vm.global, 'console', consoleObject);
    consoleObject.dispose();
    if (data.nodes) {
      const setup = vm.evalCode(`var __nodes = ${JSON.stringify(data.nodes)};
globalThis.document = {
  getElementById: id => __nodes.find(el => el.id === id) || null,
  querySelector: selector => document.querySelectorAll(selector)[0] || null,
  querySelectorAll: selector => __nodes.filter(el => selector.startsWith('#') ? el.id === selector.slice(1) : selector.startsWith('.') ? el.className.split(/\\s+/).includes(selector.slice(1)) : el.tagName.toLowerCase() === selector.toLowerCase()),
};`);
      vm.unwrapResult(setup).dispose();
    }
    const output = vm.evalCode(data.code);
    let last;
    if (output.error) {
      const error = vm.dump(output.error);
      output.error.dispose();
      throw new Error(error?.message || String(error));
    } else {
      last = vm.dump(output.value);
      output.value.dispose();
    }
    let nodes;
    if (data.nodes) {
      const snapshot = vm.unwrapResult(vm.evalCode('JSON.stringify(__nodes)'));
      nodes = JSON.parse(vm.getString(snapshot));
      snapshot.dispose();
    }
    let value;
    if (last !== undefined) {
      try { value = (typeof last === 'string' ? last : JSON.stringify(last) ?? String(last)).slice(0, 4000); }
      catch { value = String(last).slice(0, 4000); }
    }
    self.postMessage({ result: { logs, value, nodes } });
  } catch (error) { self.postMessage({ error: error.message }); }
  finally { vm?.dispose(); runtime?.dispose(); }
};
