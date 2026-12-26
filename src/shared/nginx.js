// Reading an nginx configuration, or a part of one, and the checks of Proxy Config Checker. No page access.

// Directives of nginx and of common modules: whole names, and the beginnings that families of names share.
// A word on a later line that is one of these starts a new statement, so a ; is missing before it.
const names = new Set('absolute_redirect accesskey aio alias allow ancient_browser api autoindex break brotli charset chunkin connections daemon degradation degrade default_type deny directio env etag events expires f4f flv geo gunzip gzip hash health_check hls http http2 http3 if image_filter imap include index internal ip_hash keepalive least_conn least_time listen load_module location lock_file mail map master_process match max_ranges mirror modern_browser modsecurity mp4 ntlm pagespeed pcre_jit perl pid protocol proxy queue random random_index resolver return rewrite root satisfy secure_link sendfile server server_name server_name_in_redirect server_tokens session_log set slice split_clients ssi ssl starttls state status sticky stream sub_filter timer_resolution try_files types upstream use user userid valid_referers xclient zone zstd'.split(' '));
const families = /^(?:accept|acceptex|access|accesskey|add|addition|aio|ancient|auth|autoindex|balancer|body|brotli|charset|chunked|chunkin|client|connection_pool|content|create_full_put|dav|debug|devpoll|directio|disable|empty|epoll|error|eventport|f4f|fastcgi|geoip|geoip2|google|grpc|gunzip|gzip|hash|header|health_check|hls|http2|http3|if_modified|ignore_invalid|image_filter|imap|index|init|iocp|js|keepalive|kqueue|large_client|limit|lingering|log|lua|map_hash|memcached|merge|min_delete|mirror|modern_browser|modsecurity|more|mp4|msie|multi|mysql|on|open|optimize|output|override|passenger|perl|pop3|port_in|post|postpone|preread|proxy|push|quic|rails|random_index|read|real_ip|recursive|redis|redis2|referer_hash|request_pool|reset|resolver|rewrite|rtsig|satisfy|scgi|secure_link|send|sendfile|server_names_hash|session_log|set_real_ip|smtp|source|spdy|ssi|ssl|status|sticky|stub|sub_filter|tcp|thread|types_hash|underscores_in|uninitialized|upstream|userid|uwsgi|variables_hash|vhost_traffic_status|worker|working|xml|xslt|zstd)_[a-z0-9_]+$/;
// These may stand before ; without a value. Any other name alone before ; is the last value of the line above.
const alone = new Set('break empty_gif flv health_check hls internal ip_hash least_conn mp4 ntlm random stub_status'.split(' '));
// The most values that directives take which are often followed by another line. listen takes these words.
const most = new Map();
for (const [count, list] of [
  [1, 'alias client_max_body_size default_type fastcgi_pass grpc_pass gzip gzip_vary include memcached_pass pid proxy_buffering proxy_connect_timeout proxy_http_version proxy_pass proxy_read_timeout proxy_send_timeout root scgi_pass sendfile server_tokens ssl_certificate ssl_certificate_key ssl_ciphers ssl_client_certificate ssl_dhparam ssl_session_timeout ssl_trusted_certificate tcp_nodelay tcp_nopush uwsgi_pass worker_connections worker_processes'],
  [2, 'error_log expires keepalive_timeout proxy_redirect proxy_set_header return set user'],
  [3, 'add_header fastcgi_param rewrite scgi_param uwsgi_param'],
]) for (const name of list.split(' ')) most.set(name, count);
const listenWords = /^(?:default_server|default|ssl|http2|http3|quic|spdy|proxy_protocol|deferred|bind|reuseport|udp|multipath)$|=/;

// Whether the word at `at`, which stands on a new line, starts a statement after the one that starts at `from`.
// `end` is what follows the last word.
function startsStatement(words, from, at, end) {
  const word = words[at], next = words[at + 1], head = words[from].value;
  if (word.quoted) return false;
  const onSameLine = next?.line === word.line ? next.value : '';
  // After a rewrite with at most two values, break is its flag.
  if (head === 'rewrite' && word.value === 'break' && at - from <= 3) return false;
  // A format of log_format goes on with text in quotes or with variables, after its name.
  if (head === 'log_format' && (at < from + 2 || onSameLine[0] === '$')) return false;
  // listen has a fixed set of words, so anything else is a new statement.
  if (head === 'listen') return at > from + 1 && (!listenWords.test(word.value) || /^(?:on|off)$/.test(onSameLine));
  if (!/^[a-z_][a-z0-9_]*$/.test(word.value)) return false;
  const known = names.has(word.value) || families.test(word.value);
  // mail or my_app before mail.example.com are host names of a long server_name. include and known names with a _
  // are directives.
  if (head === 'server_name' && word.value !== 'include' && !(known && word.value.includes('_')) && /^\*?\.?[\w-]+(?:\.[\w*-]+)+$/.test(onSameLine)) return false;
  // Host names and file names have no _ or value of their own, so this is a directive of some other module.
  if ((head === 'server_name' || head === 'index') && onSameLine && (/^(?:on|off)$/.test(onSameLine) || /[a-z0-9]_[a-z0-9]/.test(word.value))) return true;
  if (head === 'random' || !known) return false;
  // A directive has its first value on the same line. Without one, the word is a value, as in a long server_name.
  return Boolean(onSameLine) || !next && end === '{' || alone.has(word.value);
}

// The words of one statement, split where a ; was forgotten.
function splitStatements(words, end) {
  const parts = [];
  let from = 0;
  for (let k = 1; k < words.length; k++) {
    if (words[k].line === words[k - 1].line || !startsStatement(words, from, k, end)) continue;
    parts.push(words.slice(from, k));
    from = k;
  }
  parts.push(words.slice(from));
  // A directive with more values than it takes has run into the next line.
  return parts.flatMap(part => {
    const found = [];
    for (let start = 0;;) {
      const limit = most.get(part[start]?.value);
      let k = limit === undefined ? start : Math.min(start + limit + 1, part.length - 1);
      while (k > start + 1 && (part[k].line === part[k - 1].line || part[k].quoted)) k--;
      if (k <= start + 1 || part.length - start - 1 <= limit) { found.push(part.slice(start)); return found; }
      found.push(part.slice(start, k));
      start = k;
    }
  });
}

// In these blocks a line is an entry and not a directive. An entry of the first kind is two words, and a
// parameter such as volatile or ranges is one.
const pairs = new Set(['charset_map', 'geo', 'map', 'split_clients']), tables = new Set([...pairs, 'match', 'types']);
const parameters = /^(?:hostnames|volatile|ranges|proxy_recursive)$/;

// The end of the Lua code of a *_by_lua_block that starts after its {.
function luaEnd(source, from) {
  const signs = /--(?:\[(=*)\[)?|\[(=*)\[|["'{}]/g, quoted = { '"': /"(?:[^"\\\n]|\\[^])*("?)/y, "'": /'(?:[^'\\\n]|\\[^])*('?)/y };
  // Where one text or bracket has no end, those that begin in it have none either.
  const open = { '"': 0, "'": 0 }, unclosed = new Set();
  signs.lastIndex = from;
  for (let depth = 1, match; (match = signs.exec(source));) {
    const { 0: sign, 1: comment, 2: bracket = comment, index } = match;
    if (sign === '{') depth++;
    else if (sign === '}') { if (!--depth) return index; }
    else if (quoted[sign]) {
      if (index < open[sign]) continue;
      quoted[sign].lastIndex = index;
      if (quoted[sign].exec(source)[1]) signs.lastIndex = quoted[sign].lastIndex; else open[sign] = quoted[sign].lastIndex;
    } else {
      const end = bracket === undefined || unclosed.has(bracket) ? -1 : source.indexOf(`]${bracket}]`, signs.lastIndex);
      if (end >= 0) signs.lastIndex = end + bracket.length + 2;
      else {
        if (bracket !== undefined) unclosed.add(bracket);
        if (sign[0] === '[') signs.lastIndex = index + 1;
        else { const line = source.indexOf('\n', index); if (line < 0) break; signs.lastIndex = line; }
      }
    }
  }
  return source.length;
}

/** The words, ; { and } of a configuration as { type, value, line }, plus what cannot be read in `problems`. */
export function nginxTokens(source) {
  const tokens = [], problems = [], text = source.replace(/\r\n?/g, '\n');
  let line = 1, first = null, i = 0;
  const push = (type, value, quoted) => { tokens.push({ type, value, line, quoted }); first = type === 'word' ? first ?? value : null; };
  const count = (from, to) => { for (let at = from; at < to; at++) if (text[at] === '\n') line++; };
  while (i < text.length) {
    const char = text[i];
    if (char === '\n') { line++; i++; }
    else if (/\s/.test(char)) i++;
    else if (char === '#') while (i < text.length && text[i] !== '\n') i++;
    else if (char === '{' && /_by_lua_block$/.test(first || '')) {
      push('{', '{');
      const end = luaEnd(text, i + 1);
      count(i, end); i = end;
    } else if (';{}'.includes(char)) { push(char, char); i++; }
    else if (char === '"' || char === "'") {
      let end = i + 1;
      while (end < text.length && text[end] !== char) end += text[end] === '\\' ? 2 : 1;
      if (end >= text.length) { problems.push([line, `The quote that opens here is never closed.`]); return { tokens, problems, cut: true }; }
      push('word', text.slice(i + 1, end), true);
      count(i, end); i = end + 1;
      if (i < text.length && !/[\s;{)]/.test(text[i])) problems.push([line, `"${text[i]}" stands directly after a closing quote. Put a space or ; between them.`]);
    } else {
      let end = i;
      while (end < text.length && !/[\s;{}]/.test(text[end])) {
        if (text[end] === '\\') end += 2;
        else if (text.startsWith('${', end)) { const close = text.indexOf('}', end); end = close < 0 ? text.length : close + 1; }
        else end++;
      }
      // A regular expression with {2,4} needs quotes, because nginx reads { as the start of a block.
      const braces = end > i && /^\{\d*(?!\d),?\d*\}[^\s;{}]*/.exec(text.slice(end, end + 200))?.[0];
      if (braces && /\d/.test(braces)) { problems.push([line, 'Put quotes around a regular expression that has { } in it.']); end += braces.length; }
      push('word', text.slice(i, end));
      i = end;
    }
  }
  return { tokens, problems };
}

// A listen value as address and port: 80, *:80, 127.0.0.1, [::]:443 or unix:/path. Without a port, nginx takes 80.
function listenAt([, value = '', ...flags]) {
  let address = value, port = '';
  if (!/^unix:/i.test(value)) {
    if (/^\d+(?:-\d+)?$/.test(value)) [address, port] = ['*', value];
    else {
      const [, host, given] = /^(\[[^\]]*\]|[^:]*)(?::(.*))?$/.exec(value) || [, value];
      [address, port] = [host === '0.0.0.0' ? '*' : host.toLowerCase(), given || '80'];
    }
  }
  // UDP and TCP on one port are two addresses. QUIC runs over UDP, beside the TCP listener of the same port.
  const over = flags.includes('quic') ? ' quic' : flags.includes('udp') ? ' udp' : '';
  return { key: (port ? `${address}:${port}` : address) + over, port, label: (port ? (address === '*' ? port : `${address}:${port}`) : address) + (over === ' udp' ? ' udp' : ''), isDefault: flags.includes('default_server') || flags.includes('default') };
}

/** The findings of Proxy Config Checker as [line or 'File', message], with the server names and ports. `empty` is true for a text without any directive. */
export function checkNginx(source) {
  const { tokens, problems, cut } = nginxTokens(source);
  const issues = [...problems], servers = [], stack = [];
  const semicolon = line => issues.push([line, 'Directive may be missing a semicolon.']);
  let words = [];
  const context = () => stack.at(-1)?.words[0] || '';
  // Splits where a ; was forgotten and hands each statement to the server block it stands in.
  const statement = end => {
    let found = [];
    if (pairs.has(context())) {
      let from = 0;
      for (let size; words.length - from > 2; from += size) {
        size = parameters.test(words[from].value) ? 1 : 2;
        found.push(words.slice(from, from + size));
      }
      found.push(words.slice(from));
    } else found = tables.has(context()) ? [words] : splitStatements(words, end);
    for (const part of found.slice(0, -1)) semicolon(part.at(-1).line);
    return found;
  };
  const read = list => {
    const server = stack.at(-1)?.server;
    if (!server || !list.length) return;
    const values = list.map(word => word.value);
    if (values[0] === 'listen') server.listens.push({ ...listenAt(values), line: list[0].line });
    if (values[0] === 'server_name') for (const [at, value] of values.entries()) if (at) server.names.push({ name: value.toLowerCase(), line: list[0].line });
    if (values[0] === 'server_name') server.named = true;
  };
  for (const token of tokens) {
    if (token.type === 'word') words.push(token);
    else if (token.type === ';') {
      if (!words.length) issues.push([token.line, 'This ; has nothing before it. nginx refuses it.']);
      else statement(';').forEach(read);
      words = [];
    } else if (token.type === '{') {
      const parts = statement('{'), header = parts.pop();
      parts.forEach(read);
      if (!header.length) issues.push([token.line, 'This { has no name before it.']);
      const block = { words: header.map(word => word.value), line: header[0]?.line || token.line };
      if (block.words.length === 1 && block.words[0] === 'server') {
        block.server = { listens: [], names: [], named: false, line: block.line, context: stack.find(one => /^(?:http|stream|mail)$/.test(one.words[0]))?.words[0] || 'http' };
        servers.push(block.server);
      }
      stack.push(block);
      words = [];
    } else {
      if (words.length) { const parts = statement('}'); semicolon(words.at(-1).line); parts.forEach(read); words = []; }
      if (!stack.pop()) issues.push([token.line, 'Unbalanced braces: this } has no { before it.']);
    }
  }
  if (!cut) {
    if (words.length) { const parts = statement(''); semicolon(words.at(-1).line); parts.forEach(read); }
    for (const block of stack) issues.push([block.line, 'Unbalanced braces: the block that opens here is never closed.']);
  }

  // Two server blocks may share a name, or an address and port, but not both.
  const taken = new Map(), defaults = new Map(), used = new Set(), allNames = new Set(), ports = new Set();
  for (const server of servers) {
    const listens = server.listens.length ? server.listens : [{ ...listenAt(['listen', '80']), line: server.line }];
    const own = new Set();
    for (const listen of listens) {
      if (listen.port) ports.add(listen.port);
      if (own.has(listen.key)) { issues.push([listen.line, `listen ${listen.label} is repeated in this server block. nginx refuses it.`]); continue; }
      own.add(listen.key);
      const at = server.context + ' ' + listen.key;
      if (listen.isDefault) {
        if (defaults.has(at)) issues.push([listen.line, `A second default_server for ${listen.label} (first on line ${defaults.get(at)}). nginx refuses it.`]);
        else defaults.set(at, listen.line);
      }
      if (!server.named && !listen.isDefault && used.has(at)) issues.push([server.line, `This server block has no server_name and is not the default_server, so requests to ${listen.label} go to another block.`]);
      used.add(at);
    }
    const reported = new Set();
    for (const { name, line } of server.names) {
      allNames.add(name);
      for (const listen of listens) {
        const key = `${server.context} ${listen.key} ${name}`;
        if (!taken.has(key)) taken.set(key, line);
        else if (!reported.has(name)) { reported.add(name); issues.push([line, `Duplicate server_name ${name || '""'} for ${listen.label} (first on line ${taken.get(key)})`]); }
      }
    }
  }
  return { issues: issues.sort((a, b) => a[0] - b[0]), names: allNames.size, ports: ports.size, empty: !tokens.length && !problems.length };
}
