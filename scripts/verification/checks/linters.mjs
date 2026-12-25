// Dockerfile Linter, firewall rules and text encodings through the page.
import assert from 'node:assert/strict';

export const checks = [{
  tool: 'ufw-builder', name: 'LK-003: the rule advised for an address with several ports is accepted, and a wrong port is named',
  async run({ open }) {
    const session = await open({ plainHttp: true }), run = (rules) => session.runTool('ufw-builder', { rules });
    const { error } = await run('22/tcp\n192.168.1.10:6000-6007'), [, advised] = /Line 2: .*Write "(from [^"]*)"/.exec(error) ?? [];
    assert.equal(advised, 'from 192.168.1.10 to any port 6000:6007 proto tcp');
    assert.match((await run(advised)).text, /^ufw allow from 192\.168\.1\.10 to any port 6000:6007 proto tcp$/m);
    assert.match((await run('10.0.0.1:99999')).error, /"99999" is not a port or range/);
  },
}];
