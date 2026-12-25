// Home network and server tools. Subnet sums from Python's ipaddress, keys checked with ssh-keygen and node:crypto.
import assert from 'node:assert/strict';
import { createHmac, createPrivateKey, createPublicKey } from 'node:crypto';
import { blocks, ini, readIni, yaml } from '../compare.mjs';

const compose = {
  services: {
    app: {
      image: 'nginx:latest',
      container_name: 'app',
      ports: ['8080:80'],
      volumes: ['./site:/usr/share/nginx/html:ro'],
      environment: ['TZ=UTC'],
    },
  },
};
const dockerRun = 'docker run -d --name app -p 8080:80 -v ./site:/usr/share/nginx/html:ro -e TZ=UTC nginx:latest';
const nginx = [
  [
    'server',
    [
      'listen 443 ssl',
      'server_name app.example.local',
      'ssl_certificate /etc/ssl/private/app.example.local.crt',
      'ssl_certificate_key /etc/ssl/private/app.example.local.key',
      [
        'location /',
        [
          'proxy_pass http://127.0.0.1:3000',
          'proxy_set_header Host $host',
          'proxy_set_header X-Real-IP $remote_addr',
          'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for',
          'proxy_set_header X-Forwarded-Proto $scheme',
          'proxy_http_version 1.1',
          'proxy_set_header Upgrade $http_upgrade',
          'proxy_set_header Connection "upgrade"',
        ],
      ],
    ],
  ],
];
const unit = {
  Unit: { Description: 'My LAN service', After: 'network.target' },
  Service: {
    Type: 'simple',
    User: 'www-data',
    WorkingDirectory: '/srv/app',
    Environment: 'NODE_ENV=production',
    ExecStart: '/usr/bin/node /srv/app/server.js',
    Restart: 'on-failure',
  },
  Install: { WantedBy: 'multi-user.target' },
};
const workflow = {
  name: 'CI',
  on: { push: null },
  permissions: { contents: 'read' },
  jobs: {
    build: {
      'runs-on': 'ubuntu-latest',
      steps: [
        { uses: 'actions/checkout@v4' },
        { uses: 'actions/setup-node@v4', with: { 'node-version': 22, cache: 'npm' } },
        { name: 'Run', run: 'npm ci\nnpm test\n' },
      ],
    },
  },
};
const prometheus = {
  global: { scrape_interval: '15s', evaluation_interval: '30s' },
  scrape_configs: [{ job_name: 'node', static_configs: [{ targets: ['localhost:9100'] }] }],
};
const mailRecords = {
  spf: 'v=spf1 include:_spf.google.com ~all',
  dmarc: 'v=DMARC1; p=none; rua=mailto:dmarc@example.local',
};
const mailZone = `example.local. IN TXT "${mailRecords.spf}"\n_dmarc.example.local. IN TXT "${mailRecords.dmarc}"`;
const wakePacket = Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(Buffer.from('001122334455', 'hex'))]);
const publicKey = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkvzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl demo@example';
const faultyKeys = [publicKey.replace('dh2l9GKJl', ''), publicKey.replace('ssh-ed25519', 'ssh-rsa')];
const wireguardPublic = (key) => {
  const header = Buffer.from('302e020100300506032b656e04220420', 'hex');
  const secret = createPrivateKey({ key: Buffer.concat([header, Buffer.from(key, 'base64')]), format: 'der', type: 'pkcs8' });
  return createPublicKey(secret).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
};

export const exact = {
  'compose-analyzer': {
    stats: { Services: '2', Warnings: '4' },
    table: [
      ['app', 'nginx:latest', '8080:80', '—', '0'],
      ['db', 'postgres:16', '—', '—', '0'],
    ],
    text: `Warnings:
- app publishes on all interfaces: 8080:80
- app has no restart policy.
- app uses an unpinned image (nginx:latest).
- db has no restart policy.`,
  },
  'docker-run-builder': { text: dockerRun, files: { 'run.sh': dockerRun + '\n', 'compose.yaml': yaml(compose) } },
  'compose-generator': { text: yaml(compose), files: { 'compose.yaml': yaml(compose), 'run.sh': dockerRun + '\n' } },
  'dockerfile-linter': {
    stats: { Issues: '4' },
    table: [
      ['Line 1', 'Warning', 'Base image is not pinned to a version.'],
      ['Line 3', 'Warning', 'Piping a remote script into a shell or interpreter.'],
      ['File', 'Warning', 'No USER instruction. The container runs as root.'],
      ['File', 'Info', 'No HEALTHCHECK instruction.'],
    ],
  },
  'dockerfile-generator': {
    text: 'FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nRUN npm ci --omit=dev\nEXPOSE 8080\nUSER node\nCMD ["node","server.js"]\n',
  },
  'env-studio': {
    stats: { Entries: '3', Problems: '1' },
    note: /Line 5\b/,
    // The line without a value stays as it is.
    text: ini({ '': { APP_URL: 'https://example.local', DATABASE_URL: 'postgres://localhost/app', EMPTY: '', 'BROKEN LINE': true } }),
  },
  'env-example-generator': {
    stats: { Entries: '2', Problems: '0' },
    text: 'API_KEY=\nDATABASE_URL=\n',
    files: { '.env.example': 'API_KEY=\nDATABASE_URL=\n' },
  },
  'proxy-config-checker': {
    stats: { Issues: '1', 'Server names': '1', Ports: '1' },
    table: [['10', 'Duplicate server_name example.local for 80 (first on line 3)']],
  },
  'systemd-unit-generator': { text: ini(unit), files: { 'myapp.service': ini(unit) } },
  'systemd-hardening-checker': {
    stats: { Present: '2', Missing: '6' },
    table: [
      ['PrivateTmp=true', 'Present'],
      ['NoNewPrivileges=true', 'Present'],
      ...['ProtectSystem=strict', 'ProtectHome=true', 'DynamicUser=true', 'LockPersonality=true', 'RestrictSUIDSGID=true', 'CapabilityBoundingSet='].map((setting) => [setting, 'Missing']),
    ],
  },
  'dns-zone-builder': {
    text: /^app\.example\.local\.?\s+3600\s+IN\s+A\s+192\.168\.1\.20\s*$/,
    files: { 'zone-line.txt': /^app\.example\.local\.?\s+3600\s+IN\s+A\s+192\.168\.1\.20\s*$/ },
  },
  'dig-parser': {
    stats: { Records: '2' },
    table: [
      ['example.local.', 'A', '300', '192.168.1.20'],
      ['example.local.', 'A', '300', '192.168.1.21'],
    ],
  },
  'mail-auth-records': {
    table: [
      ['example.local', 'TXT', mailRecords.spf],
      ['_dmarc.example.local', 'TXT', mailRecords.dmarc],
    ],
    text: mailZone,
    files: { 'mail-auth.txt': new RegExp('^' + mailZone.replace(/[.$()*+?|[\]\\]/g, '\\$&') + '\\n?$') },
  },
  'hosts-file-editor': {
    stats: { Entries: '3', Conflicts: '1' },
    table: [['nas.local', '192.168.1.20 vs 192.168.1.21']],
    text: '127.0.0.1 localhost\n192.168.1.20 nas.local\n192.168.1.21 nas.local # duplicate name\n',
    files: { hosts: '127.0.0.1 localhost\n192.168.1.20 nas.local\n192.168.1.21 nas.local # duplicate name\n' },
  },
  'ssh-config-resolver': {
    // As "ssh -G -F <file> dev" answers.
    stats: { Options: '4' },
    table: [
      ['hostname', '192.168.1.20'],
      ['user', 'ada'],
      ['port', '2222'],
      ['identityfile', '~/.ssh/id_ed25519'],
    ],
  },
  'ssh-host-generator': {
    // ssh names some key files by itself, but not this one.
    input: { port: 2200, identity: '~/.ssh/key_for_nas' },
    async text(text, { save, run }) {
      const path = await save('config', text);
      const options = run('ssh', ['-G', '-F', path, 'nas']).toString().split('\n');
      for (const line of ['hostname 192.168.1.30', 'user ada', 'port 2200', 'identityfile ~/.ssh/key_for_nas'])
        assert.ok(options.includes(line), 'ssh -G has no line ' + line);
    },
    files: { 'ssh_config.snippet': /^Host nas\n(?=[\s\S]*HostName 192\.168\.1\.30)(?=[\s\S]*Port 2200)(?=[\s\S]*IdentityFile ~\/\.ssh\/key_for_nas)/ },
  },
  'authorized-keys-linter': {
    // A good key, one that lost its last ten signs, and one that names another type than it has
    input: { input: [publicKey, ...faultyKeys].join('\n') },
    stats: { Keys: '3' },
    async check({ table }, { save, run }) {
      const fingerprint = async (key) => run('ssh-keygen', ['-l', '-f', await save('key.pub', key + '\n')]).toString().split(' ')[1];
      for (const key of faultyKeys) await assert.rejects(fingerprint(key), 'ssh-keygen takes the faulty key');
      const start = publicKey.split(' ')[1].slice(0, 18) + '…';
      assert.deepEqual(table.map((row) => row.slice(0, 3)), [['ssh-ed25519', start, await fingerprint(publicKey)], ['ssh-ed25519', start, '—'], ['ssh-rsa', start, '—']]);
      assert.deepEqual(table.map((row) => row[3]), [
        'None',
        'Key data is not valid base64. It may be cut off.',
        'Key blob type "ssh-ed25519" does not match the prefix. RSA keys depend on the negotiated signature algorithm; prefer Ed25519.',
      ]);
    },
  },
  'known-hosts-hasher': {
    text(text) {
      const [, salt, hash] = text.trim().match(/^\|1\|([A-Za-z0-9+/]{27}=)\|([A-Za-z0-9+/]{27}=)$/);
      assert.equal(createHmac('sha1', Buffer.from(salt, 'base64')).update('192.168.1.20').digest('base64'), hash);
    },
  },
  'cidr-overlap-analyzer': {
    stats: { Ranges: '4', Overlaps: '1', 'Covered addresses': String(2 ** 24 + 512) },
    table: [['192.168.1.0/24', '192.168.1.128/25', 'Overlap of 128 addresses']],
  },
  'mac-address-generator': {
    check({ table, text }) {
      assert.equal(new Set(table.map(([mac]) => mac)).size, 5);
      assert.deepEqual(text.split('\n'), table.map(([mac]) => mac));
      for (const [mac, address] of table) {
        const bytes = mac.split(':').map((part) => Number.parseInt(part, 16));
        assert.match(mac, /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/);
        assert.equal(bytes[0] & 3, 2, 'A local address for one device');
        const eui = [bytes[0] ^ 2, bytes[1], bytes[2], 0xff, 0xfe, bytes[3], bytes[4], bytes[5]];
        const groups = [0, 2, 4, 6].map((i) => (eui[i] * 256 + eui[i + 1]).toString(16));
        assert.equal(address, new URL(`http://[fe80::${groups.join(':')}]/`).hostname.slice(1, -1));
      }
    },
  },
  'wake-on-lan-builder': {
    stats: { MAC: '00:11:22:33:44:55', 'Packet bytes': '102' },
    text: [...wakePacket].map((byte) => byte.toString(16).padStart(2, '0')).join(' '),
    files: { 'wake-packet.bin': wakePacket },
  },
  'prometheus-config-generator': {
    input: { jobs: 'node', evaluation: '30s' },
    text: yaml(prometheus),
    files: { 'prometheus.yml': yaml(prometheus) },
  },
  'alertmanager-rules-validator': {
    stats: { Alerts: '1', Issues: '0' },
    table: [['InstanceDown', 'critical', 'up == 0']],
    text: 'No issues found by these checks.',
    check: ({ files }, { values }) => assert.equal(files[0].bytes.toString(), values.input ?? values.rules),
  },
  'github-actions-generator': { text: yaml(workflow), files: { 'workflow.yml': yaml(workflow) } },
  'github-actions-linter': {
    stats: { Jobs: '1', Issues: '2' },
    table: [
      ['Workflow', 'No top-level permissions. Add "permissions: contents: read" and grant more only where needed.'],
      ['actions/checkout@v4', 'Action is not pinned to a full commit SHA.'],
    ],
  },
  'ansible-inventory-builder': {
    stats: { Groups: '2', Hosts: '3' },
    text: ini({ web: { 'web1.local': true, 'web2.local': true }, db: { 'db1.local': true } }),
    files: {
      'inventory.ini': ini({ web: { 'web1.local': true, 'web2.local': true }, db: { 'db1.local': true } }),
      'inventory.yml'(bytes) {
        const hosts = /web:[\s\S]*web1\.local[\s\S]*web2\.local[\s\S]*db:[\s\S]*db1\.local/;
        assert.match(bytes.toString(), hosts);
      },
    },
  },
  'network-scan-parser': {
    stats: { Ports: '3', Format: 'nmap' },
    table: [
      ['192.168.1.20', '22/tcp', 'open', 'ssh'],
      ['192.168.1.20', '80/tcp', 'open', 'http'],
      ['192.168.1.20', '443/tcp', 'open', 'https'],
    ],
  },
  'raid-calculator': [
    {
      input: { level: '6', drives: 6, size: 4, spares: 1 },
      stats: {
        'Usable capacity (TB)': 16,
        'Usable capacity (TiB)': 16e12 / 2 ** 40,
        'Drive failures tolerated': '2',
        // 16 of 24 TB
        'Capacity efficiency': '67%',
        'Total drives incl. spares': '7',
      },
    },
    // Without parity, one drive's worth of data, one drive for parity, and pairs
    { input: { level: '0', drives: 3, size: 4 }, stats: { 'Usable capacity (TB)': 12, 'Drive failures tolerated': '0', 'Capacity efficiency': '100%', 'Total drives incl. spares': '3' } },
    { input: { level: '1', drives: 3, size: 4 }, stats: { 'Usable capacity (TB)': 4, 'Drive failures tolerated': '2', 'Capacity efficiency': '33%', 'Total drives incl. spares': '3' } },
    { input: { level: '5', drives: 5, size: 4 }, stats: { 'Usable capacity (TB)': 16, 'Drive failures tolerated': '1', 'Capacity efficiency': '80%', 'Total drives incl. spares': '5' } },
    { input: { level: '10', drives: 6, size: 4 }, stats: { 'Usable capacity (TB)': 12, 'Drive failures tolerated': '1', 'Best case': '3, one in each mirror pair', 'Capacity efficiency': '50%', 'Total drives incl. spares': '6' } },
  ],
  'common-ports-reference': { stats: { Matches: '1' }, table: [['22', 'tcp', 'SSH']] },
  'wireguard-generator': {
    stats: { Peers: '1' },
    check({ files, text }) {
      assert.deepEqual(files.map((file) => file.name), ['wg0.conf', 'laptop.conf']);
      assert.equal(files[1].bytes.toString(), text);
      const [server, peer] = files.map((file) => readIni(file.bytes.toString()));
      const serverKey = wireguardPublic(server.Interface.PrivateKey);
      const peerKey = wireguardPublic(peer.Interface.PrivateKey);
      assert.deepEqual(server.Peer, { PublicKey: peerKey, AllowedIPs: '10.8.0.2/32' });
      assert.deepEqual({ ...server.Interface, PrivateKey: '' }, { PrivateKey: '', Address: '10.8.0.1/24', ListenPort: '51820' });
      assert.deepEqual({ ...peer.Interface, PrivateKey: '' }, { PrivateKey: '', Address: '10.8.0.2/32', DNS: '1.1.1.1' });
      assert.deepEqual(peer.Peer, {
        PublicKey: serverKey,
        Endpoint: 'vpn.example.local:51820',
        AllowedIPs: '0.0.0.0/0, ::/0',
        PersistentKeepalive: '25',
      });
    },
  },
  'fail2ban-builder': {
    stats: { Service: 'sshd' },
    text(text) {
      const { DEFAULT, sshd } = readIni(text);
      assert.deepEqual(DEFAULT, { ignoreip: '127.0.0.1/8 ::1', bantime: '3600', findtime: '600', maxretry: '5' });
      // The name of the log file in jail.conf of Fail2ban
      assert.deepEqual(sshd, { enabled: 'true', port: 'ssh', filter: 'sshd', logpath: '%(sshd_log)s', maxretry: '5' });
    },
  },
  'ufw-builder': {
    stats: { Rules: '3' },
    text: `ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw logging on
ufw --force enable
ufw status verbose`,
  },
  'rsync-builder': { stats: { Flags: '2' }, text: 'rsync -az --progress /home/ada/documents/ ada@nas.local:/volume1/backup/documents/' },
  'reverse-proxy-generator': { text: blocks(nginx), files: { 'nginx.conf.snippet': blocks(nginx) } },
  'nginx-generator': { text: blocks(nginx), files: { 'nginx.conf.snippet': blocks(nginx) } },
  'caddyfile-generator': {
    text: blocks([['app.example.local', ['reverse_proxy 127.0.0.1:3000']]]),
    files: { 'Caddyfile.snippet': blocks([['app.example.local', ['reverse_proxy 127.0.0.1:3000']]]) },
  },
  'battery-runtime-calculator': { stats: { 'Runtime (hours)': 3.75, 'Runtime (pretty)': '3.8 h', 'Effective capacity (Wh)': 450 } },
  'ups-runtime-calculator': {
    input: { load: 90 },
    stats: {
      'Capacity needed (Wh)': 400,
      'Capacity needed (Ah at 12 V)': 400 / 12,
      'Capacity needed (Ah at 24 V)': 400 / 24,
      'Capacity needed (Ah at 48 V)': 400 / 48,
    },
  },
};
