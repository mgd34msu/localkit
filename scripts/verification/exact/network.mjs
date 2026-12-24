// Tools that ask other servers. The run starts one that answers without letting pages read it and keeps a closed port.
import assert from 'node:assert/strict';

export const exact = {
  'http-client': {
    stats: { Status: '200 OK' },
    table: [['content-type', 'text/plain']],
    text: 'answer to GET',
    check: ({ stats }, { localServer }) => assert.equal(stats.URL, localServer.origin + '/open'),
  },
  'url-status-batch': {
    varies: [/Time \(ms\)/],
    check({ table }, { origin, localServer }) {
      assert.deepEqual(
        table.map(([address, status]) => [address, status]),
        [
          [origin + '/healthz', '200'],
          [localServer.origin + '/', 'Reachable (status hidden)'],
          [localServer.closed + '/', 'Unreachable'],
        ],
      );
      for (const [, , time] of table) assert.match(time, /^\d+$/);
    },
  },
};
