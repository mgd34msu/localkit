// Tells whether an address, a header or the body of a request holds a password, a key or a token. All tools that write or
// send requests ask here. No page access, and small, because it also runs while a draft is saved.
//
//   addressHasLogin(url)                      user:password@host, ?api_key=..., #access_token=..., the token in a webhook
//   textHasLogin(text)                        a login field with a value, in JSON, a form, XML or plain text
//   requestHasLogin({ url, headers, body })   any of them; `headers` holds [name, value] pairs
//
// A field with a login name counts whatever its value is, unless that is empty or a placeholder such as <token>.

const wordsOf = name => name.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1_$2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1_$2').toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean);
const loginWord = /^(?:pass|pw|pwd|pswd|psk|token|jwt|bearer|secret|credentials?|creds|auth|authorization|authentication|cookies?|session|sid|sig|signature|hmac|otp|totp|pin|apikey|authkey|accesskey|secretkey|privatekey|licensekey|sessionid|phpsessid|jsessionid|keyid)$|(?:password|passwd|passwort|passphrase|passcode|kennwort|contraseña|contrasena|senha|wachtwoord|motdepasse|secret|apikey|(?:access|refresh|auth|id|api|bearer|session|csrf|xsrf|bot|user|login)token)\d*$/u;
// "token_count", "password_hint" and "session_length" say something about a login and hold none.
const about = /^(?:count|counts|length|limit|size|type|expiry|expires|expiration|ttl|hint|url|uri|endpoint|policy|required|enabled|field|label|name|status|algorithm|method|timeout|duration|version|format|min|max|total)$/;
const keyOwner = /^(?:api|access|secret|private|encryption|encrypt|master|signing|sign|auth|shared|preshared|account|app|application|service|storage|session|deploy|license|licence|crypto|aes|hmac|jwt|cipher|subscription|functions|client|consumer|server|admin|user|x)$/;
// A "key" alone names a login only when its value looks like one: long enough, with letters and digits.
const looksLikeKey = value => value.length >= 6 && /\d/.test(value) && /\p{L}/u.test(value) && !/\s/.test(value);
function isLoginName(name, value) {
  const words = wordsOf(name);
  while (words.length > 1 && /^(?:\d+|old|new|current|confirm|confirmation|repeat|value|raw|plain)$/.test(words.at(-1))) words.pop();
  const last = words.at(-1) ?? '';
  if (about.test(last)) return false;
  if (last === 'key') return keyOwner.test(words.at(-2) ?? '') || looksLikeKey(value);
  if (last === 'id') return /^(?:session|sess|sid)$/.test(words.at(-2) ?? '');
  return loginWord.test(last) || loginWord.test(words.join('')) || /(?:api|access|secret|private|auth)key$/.test(last);
}
// Nothing, a word that is no value, a place to fill in, or a row of stars.
const isBlank = value => /^(?:null|undefined|none|true|false|\*+|•+|x{3,}|\.{3}|…|[<{[(].*[>}\])]|\$\{.*|%[A-Z_]+%|\$[A-Z_][A-Z\d_]*|:[a-z]\w*)?$/i.test(value.trim());

// Keys and tokens that are known by their form, whatever the field is called.
const knownForms = new RegExp([
  String.raw`-----BEGIN [A-Z\d ]{0,40}PRIVATE KEY`, String.raw`\beyJ[\w-]{8,1000}\.[\w-]{8}`, String.raw`\b(?:gh[pousr]_|github_pat_|glpat-|xox[abeoprs]-|npm_|hf_|dckr_pat_|shpat_)[\w-]{10}`,
  String.raw`\b(?:sk|rk|pk)[-_](?:live|test|proj|ant|or)[-_][\w-]{8}`, String.raw`\bsk-[A-Za-z\d]{20}`, String.raw`\b(?:AKIA|ASIA)[A-Z\d]{16}\b`, String.raw`\bAIza[\w-]{30}`, String.raw`\bya29\.[\w-]{10}`, String.raw`\bSG\.[\w-]{10,100}\.[\w-]{10}`,
  String.raw`\b(?:Bearer|Basic|Digest)\s{1,5}(?=[\w+/.~=-]{0,400}[\d=A-Z])[\w+/.~=-]{6}`,
  // The path of a webhook or bot is its password.
  String.raw`hooks\.slack\.com/(?:services|workflows|triggers)/\w`, String.raw`\bdiscord(?:app)?\.com/api/(?:v\d+/)?webhooks/\d+/[\w-]`, String.raw`api\.telegram\.org/(?:file/)?bot\d+:[\w-]`,
].join('|'));
// user:password@ after the scheme of an address. The address of an input field may lack the scheme.
const userInfo = /\b[a-z][a-z\d+.-]{0,30}:\/\/[^\s/?#"'<>\\@:]{0,300}:([^\s/?#"'<>\\]{1,300})@/gi, bareUserInfo = /^(?!mailto:|sip:|tel:|urn:)[^\s/?#@:]+:([^\s/?#]+)@[^\s@]/i;
// A long name without a password, such as https://4f1c...@sentry.example/3, is a key.
const keyAsUser = /:\/\/((?=[a-z_-]{0,300}\d)[a-z\d_-]{20,300})@/i;

// Without percent signs, also where an address stands inside another one.
function decoded(text) {
  const forms = [text];
  for (let i = 0; i < 3 && /%[\da-f]{2}/i.test(forms.at(-1)); i++) {
    const next = forms.at(-1).replace(/(?:%[\da-f]{2})+/gi, part => { try { return decodeURIComponent(part); } catch { return part; } });
    if (next === forms.at(-1)) break;
    forms.push(next);
  }
  return forms;
}
const hasUserInfo = (text, address) => [...text.matchAll(userInfo)].some(([, password]) => !isBlank(password)) || keyAsUser.test(text) || address && !isBlank(bareUserInfo.exec(text)?.[1] ?? '');
// name=value and name: value in a form, in GraphQL and in any other text, <name>value</name>, and two forms that keep the
// name and the value apart: <param name="password" value="..."> and the parts of a multipart form.
const patterns = [
  /(?<![\p{L}\d_$.[\]-])([\p{L}_$][\p{L}\d_$.[\]-]{0,100})["'\\]{0,3}\s{0,20}[=:]\s{0,20}["'\\]{0,3}(<[^<>\n]{0,100}>|[^\s&;,"'<>\\]+)/gu,
  /<(?:[\p{L}\d_.-]{1,60}:)?([\p{L}_][\p{L}\d_.-]{0,100})(?:\s[^<>]{0,300})?>\s*(?:<!\[CDATA\[)?([^<\s][^<]{0,200})/gu,
  /\b(?:name|key|id)=["']([^"'\n]{1,100})["'][^<>]{0,200}?(?:\bvalue=["']([^"']+)|>\s*([^<\s][^<]{0,200}))/giu,
  /\bname="?([^"\r\n;]{1,100})"?[^\n]{0,300}\r?\n(?:[^\r\n]+\r?\n){0,5}\r?\n([^\r\n]+)/giu,
];
const inPatterns = text => patterns.some(pattern => [...text.matchAll(pattern)].some(([, name, ...values]) => { const value = values.find(Boolean) ?? ''; return !isBlank(value) && isLoginName(name, value); }));
function inData(data) {
  // The values still to look at, with the name that each belongs to. A list of its own, because data can be nested deeply.
  const open = [['', data]];
  while (open.length) {
    const [name, value] = open.pop();
    if (value !== null && typeof value === 'object') {
      // { "name": "password", "value": "..." }
      const title = Array.isArray(value) ? name : [value.name, value.key, value.id, value.field].find(item => typeof item === 'string');
      for (const [key, item] of Object.entries(value)) open.push([Array.isArray(value) || key !== 'value' ? Array.isArray(value) || isLoginName(name, '') ? name : key : title ?? key, item]);
    } else if (!['', null, true, false].includes(value) && (!isBlank(String(value)) && isLoginName(name, String(value)) || typeof value === 'string' && textHasLogin(value))) return true;
  }
  return false;
}
function hasLoginField(text) {
  if (/^\s*[[{"]/.test(text)) try { return inData(JSON.parse(text)); } catch { /* Read as other text. */ }
  return inPatterns(text);
}

export const textHasLogin = text => decoded(String(text ?? '')).some(form => knownForms.test(form) || hasUserInfo(form) || hasLoginField(form));
export function addressHasLogin(url) {
  const address = String(url ?? '').trim(), query = address.search(/[?#]/);
  return decoded(address).some(form => knownForms.test(form) || hasUserInfo(form, true))
    // The parts between ?, &, ; and #, also of an address without one of its parts.
    || query >= 0 && address.slice(query + 1).split(/[?&;#]/).some(part => {
      const at = part.indexOf('='), [name, value] = [part.slice(0, at), part.slice(at + 1)].map(text => decoded(text.replaceAll('+', ' ')).at(-1));
      return at > 0 && !isBlank(value) && (isLoginName(name, value) || textHasLogin(value));
    });
}
// A header that identifies the sender, whatever its value looks like.
const loginHeader = /auth|cookie|token|secret|password|key|session|credential|signature/i;
export const requestHasLogin = ({ url = '', headers = [], body = '' }) => addressHasLogin(url) || textHasLogin(body)
  || headers.some(([name, value]) => loginHeader.test(name) || textHasLogin(value) || addressHasLogin(value));
