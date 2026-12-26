/**
 * What no recording may hold: any secret. A copy of the rules of frodo-lib's
 * record mode, with the types taken out: `src/utils/RecordingSecrets.ts` and the
 * lists of `src/utils/SensitiveDataUtils.ts` that it uses. Change them there
 * and copy them again. The check of the committed recordings
 * (test/unit/RecordingSecrets.test.js) uses this copy.
 */
import { Buffer } from 'buffer';
import zlib from 'zlib';

/** The text that takes the place of a value that must not be printed. */
const REDACTED = '<redacted>';
/**
 * Header names, in lower case, whose values are credentials. Header names are
 * case-insensitive, so every comparison lowers the name first. The names of the
 * header overrides a caller configured are not listed here: they are user-defined
 * and are added at the call site (see `isSensitiveHeaderName`).
 *
 * frodo-cli keeps a deliberate copy of this list, of the names of the fields of an
 * authorization exchange and of the rules for bearer values, JSON web tokens and
 * the user info of URLs in its `src/utils/McpResultScrub.ts` (`SENSITIVE_HEADER_NAMES`,
 * `EXCHANGE_NAMES`): a change to one of them here is made there too.
 */
const SENSITIVE_HEADER_NAMES = [
    'authorization',
    'proxy-authorization',
    'cookie',
    'set-cookie',
    'x-openam-password',
    'x-openidm-password',
    'x-api-key',
    'x-api-secret',
    'api-key',
    'ocp-apim-subscription-key',
    'x-auth-token',
    // AM accepts the session token in a header that is named like the session
    // cookie (logout, session validation); the default name is listed, the name of
    // a deployment is added at the call site with the other user-defined names
    'iplanetdirectorypro',
];
/**
 * Field names, in lower case, whose values are credentials when they appear in a
 * request body: as a JSON property or as a name of a form-encoded body.
 */
const SENSITIVE_FIELD_NAMES = [
    'password',
    'userpassword',
    'newpassword',
    'oldpassword',
    'currentpassword',
    'secret',
    'client_secret',
    'clientsecret',
    'assertion',
    'access_token',
    'id_token',
    'refresh_token',
    'subject_token',
    'actor_token',
    'tokenid',
    // the session token, sent as the csrf field of the authorization request
    'csrf',
    'accesskey',
    // the state of an authentication flow, sent back with every answer to it
    'authid',
    'code_verifier',
    'valuebase64',
    // the other spellings of a credential that a body, a configuration or a form may use
    // the same names written with a separator, which a text is read for as it is written
    'user_password',
    'new_password',
    'old_password',
    'current_password',
    'access_key',
    'token_id',
    'auth_id',
    'token',
    'session_token',
    'api_key',
    'private_key',
    'secret_key',
    'password_hash',
    'passphrase',
    'passwd',
    'pwd',
    'pass',
    'jwt',
    'bearer',
    'credential',
    'credentials',
    // compound names of a secret that does not end in one of the words of `SECRET_NAME_ENDINGS`
    // (the names that end in `token` or `key` stay exact: `nextPageToken` and `sortKey` are no secrets)
    'password_confirm',
    'github_token',
    'gitlab_token',
    'auth_token',
    'api_token',
    'slack_token',
    'bearer_token',
    'secret_access_key',
    'aws_secret_access_key',
    // the other spellings of the repeated password and of the short forms of a password
    'password_confirmation',
    'password_repeat',
    'password_retype',
    'db_pass',
    'root_pass',
    'admin_pass',
    'user_pass',
    // a secret that is a value, a token or a key, by its name
    'secret_value',
    'client_secret_value',
    'password_value',
    'secret_token',
    'api_secret_key',
    'client_secret_key',
    'reset_token',
    'invite_token',
    'verification_token',
    'personal_access_token',
    'oauth_token',
    'csrf_token',
    'authorization_token',
    'signing_key',
    'hmac_key',
    'encryption_key',
    'master_key',
    'private_key_pem',
    'license_key',
    'otp',
    'pin',
    // the names of {@link SECRET_MEMBER_NAMES} that no word of `SECRET_NAME_ENDINGS`
    // and no name above covers
    'shared_key',
    'custom_sensitive_configuration',
    'oauth_refresh_token',
    'admin_api_key',
    'aic_client_private_key',
    'jwt_key',
    'jwt_pem',
    'tools_inventory_url',
];
/** The names of {@link SECRET_MEMBER_NAMES} that hold a secret whatever their value is. */
const FIRST_SECRET_MEMBER_NAMES = [
    'key',
    'secret',
    'password',
    'sharedkey',
    'clientsecret',
    'apikey',
    'accesstoken',
    'bindpassword',
    'keystorepassword',
    'ldappassword',
    'privatekey',
    'token',
];
/**
 * The names of {@link SECRET_MEMBER_NAMES} that were added to the first ones, whose value is a secret only when it is or holds
 * a text or a number. A pull that refuses an object for a secret takes a boolean and a list or an object that holds no text
 * and no number at them, and refuses any value of one of the first names that is not nothing, a reference or an encrypted
 * value.
 */
const ADDED_SECRET_MEMBER_NAMES = new Set([
    // passwords of a proxy, a store, a key and a certificate
    'proxypassword',
    'httpproxypassword',
    'truststorepassword',
    'alternatekeystorepassword',
    'clientcertpassword',
    'domainconnectpassword',
    'keypassword',
    'passphrase',
    // other confidential properties of connectors
    'credentials',
    'customsensitiveconfiguration',
    'secretkey',
    'secretaccesskey',
    'refreshtoken',
    'authtoken',
    'bearertoken',
    'oauthclientsecret',
    'oauthrefreshtoken',
    'adminapikey',
    'aicclientprivatekey',
    'jwtkey',
    'jwtpem',
    'toolsinventoryurl',
]);
/**
 * The names of the members that hold a secret, in the form that a name is compared in: lower case, with no `_` and no `-`. So
 * `key`, `Key` and `k_e_y` are one name, and so are `sharedKey`, `shared_key` and `shared-key`. The names are `key`, `secret`,
 * `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`,
 * `privateKey` and `token`; `proxyPassword`, `httpProxyPassword`, `trustStorePassword`, `alternateKeyStorePassword`,
 * `clientCertPassword`, `domainConnectPassword`, `keyPassword`, `passphrase`, `credentials`, `customSensitiveConfiguration`,
 * `secretKey`, `secretAccessKey`, `refreshToken`, `authToken`, `bearerToken`, `oauthClientSecret`, `oauthRefreshToken`,
 * `adminApiKey`, `aicClientPrivateKey`, `jwtKey`, `jwtPem` and `toolsInventoryUrl`. The second group are the names of the
 * confidential properties (guarded strings) of the connectors in the connector reference of the platform, and `keyPassword` and
 * `trustStorePassword`, which hold a secret by what they are called. A certificate is public and is not in the list, although
 * the reference types two of them as confidential (`jwtCert`, `x509certificate`). A name that only holds one of these names
 * (`headerPassword`, `tokenEndpoint`, `privateKeyId`) is not in the list: a member is looked at by its whole name, and never by
 * a part of it.
 */
const SECRET_MEMBER_NAMES = new Set([
    ...FIRST_SECRET_MEMBER_NAMES,
    ...ADDED_SECRET_MEMBER_NAMES,
]);
/**
 * The words that a name of a secret may end in, in the form that {@link normalizeName} writes:
 * `dbPassword`, `DB_PASSWORD`, `PGPASSWORD`, `webhookSecret`, `apiPassphrase`, `bindCredentials`
 * and `smtp.password` are names of a secret. The other names are compared exactly (with the
 * compound names that are listed above), so that `nextPageToken` and `sortKey` stay visible. The
 * names are matched by a list and an ending rule: they are not exhaustive.
 */
const SECRET_NAME_ENDINGS = [
    'password',
    'passwd',
    'pwd',
    'secret',
    'passphrase',
    'credentials',
];
/**
 * Whether a normalized name ends in one of the words of a secret.
 * @param {string} key a name, as {@link normalizeName} writes it
 * @returns {boolean} true if the name is the name of a secret
 */
function endsInSecretWord(key) {
    return SECRET_NAME_ENDINGS.some((ending) => key.endsWith(ending));
}
/**
 * A name as it is compared: in lower case, without hyphens, underscores, dots
 * and blanks, so that `accessToken`, `access-token`, `access_token` and
 * `ACCESS_TOKEN` are one name. This is the one function that the headers, the
 * fields of a body and the view of an error compare names with.
 * @param {string} name a header name, a field name or a key
 * @returns {string} the name to compare
 */
function normalizeName(name) {
    return String(name)
        .toLowerCase()
        .replace(/[-_.\s]/g, '');
}
const normalizedLists = new WeakMap();
/** The names of a list, normalized; read again when the list changed. */
function normalizedNames(list) {
    const known = normalizedLists.get(list);
    if (known && known.size === list.length && known.last === list.at(-1)) {
        return known.names;
    }
    const names = new Set(list.map(normalizeName));
    normalizedLists.set(list, { size: list.length, last: list.at(-1), names });
    return names;
}
/**
 * Whether the value of a header is a credential.
 * @param {string} name header name, in any case
 * @param {readonly string[]} extraNames more header names to treat as sensitive,
 * for example the names of the header overrides in the state
 * @returns {boolean} true if the value must not be printed
 */
function isSensitiveHeaderName(name, extraNames = []) {
    const key = normalizeName(name);
    return (normalizedNames(SENSITIVE_HEADER_NAMES).has(key) ||
        endsInSecretWord(key) ||
        extraNames.some((extra) => normalizeName(extra) === key));
}
/**
 * Whether the value of a body field is a credential.
 * @param {string} name field name, in any case, with or without hyphens and underscores
 * @returns {boolean} true if the value must not be printed
 */
function isSensitiveFieldName(name) {
    const key = normalizeName(name);
    return (normalizedNames(SENSITIVE_FIELD_NAMES).has(key) || endsInSecretWord(key));
}
/**
 * The members of the entries of a list that are credentials by their place and not by their name, by the normalized name of
 * the list: the key of a remote connector server. `key` alone is too common (a map of attributes, a list of settings) to be in
 * the list of names.
 */
const SECRET_ENTRY_MEMBERS = new Map([
    ['remoteconnectorservers', new Set(['key'])],
]);
/**
 * Replace, in the entries of a list that is written, the members that are credentials by their place (see
 * {@link SECRET_ENTRY_MEMBERS}). A member that holds nothing (`null`, a boolean, an empty text) stays.
 * @param {string} listName the name of the member that holds the list, in any case, with or without hyphens and underscores
 * @param {unknown} list the list as it is
 * @param {unknown} written the list as it is written so far; it is not changed
 * @param {(value: unknown) => unknown} replace what stands for a value that is a credential
 * @returns {unknown} `written` for a list that holds no such member by its place, else a copy of it with each one replaced
 */
function hideByPlace(listName, list, written, replace) {
    const members = SECRET_ENTRY_MEMBERS.get(normalizeName(listName));
    if (!members || !Array.isArray(list) || !Array.isArray(written)) {
        return written;
    }
    return written.map((entry, place) => {
        const original = list[place];
        if (!isPlainObject(original) || !isPlainObject(entry))
            return entry;
        const result = { ...entry };
        for (const [name, value] of Object.entries(original)) {
            if (members.has(normalizeName(name)) &&
                value !== null &&
                typeof value !== 'boolean' &&
                value !== '') {
                result[name] = replace(value);
            }
        }
        return result;
    });
}
function isPlainObject(value) {
    if (value === null || typeof value !== 'object')
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
/** The password of the user info of a URL, wherever the URL stands in a text. */
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s/?#:@'"<>]{0,256}:)([^\s/?#@'"<>]{1,256})@/gi;
/** What stands for a value that is filled in later (`&{esv.name}`, `${NAME}`, `{password}`): no value. */
const LATER_PLACEHOLDER = /^[&$]?\{[^{}]*\}$/;
/**
 * Replaces the password of every URL that stands in a text
 * (`https://user:<redacted>@host`).
 * @param {string} text the text
 * @param {(value: string) => void} onSecret told every password that is replaced
 * @returns {string} the text with these passwords replaced
 */
function redactUrlPasswords(text, onSecret = () => { }) {
    return text.replace(URL_PASSWORD, (match, start, password) => {
        if (LATER_PLACEHOLDER.test(password))
            return match;
        onSecret(password);
        return `${start}${REDACTED}@`;
    });
}
// ---- the rules of RecordingSecrets.ts ----
// An AM session value, as it is or percent-encoded: a first part, then `.*`,
// then a part that starts with `AAJTSQ`, up to the closing `*`. The lookbehind
// lets a match start only at the start of a run of characters: without it every
// position of a long run is tried again, which takes minutes on a large body.
const SESSION_VALUE = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+\.(?:\*|%2A)AAJTSQ(?:[A-Za-z0-9+/=_.-]|%(?!2A)[0-9A-F]{2})*(?:\*|%2A)?/gi;
// the characters of a JSON web token, its dots included
const TOKEN_RUN = /[A-Za-z0-9_.-]+/g;
// a bearer value written into a text, for one into a script
const BEARER_IN_TEXT = /\b(bearer)[ \t]+[A-Za-z0-9._~+/=-]{16,}/gi;
// a parameter of a URL, of its fragment or of a form
const PARAMETER = /(^|[?&#])([A-Za-z0-9_.%-]{1,64})=([^&#\s"'<>\\]+)/g;
/** Names, as {@link normalizeName} writes them, that the lists of the library lack. */
const OTHER_SECRET_NAMES = new Set([
    'idtokenhint',
    'clientassertion',
    'ssotoken',
    'amsterprivatekey',
    'subscriptionkey',
    'connectionstring',
]);
// `password1`, `secret2`: a numbered one of several
const NUMBERED_SECRET_NAME = /(password|passwd|pwd|secret)[0-9]+$/;
// the signature of a shared access link: a parameter of a URL only
const SECRET_PARAMETERS = new Set(['sig', 'sas']);
// The one-time authorization code, spent or not. Only where a URL is one that a
// sign-in redirects to, or in a posted form: elsewhere `code` names other things.
const CODE_PARAMETER = new Set(['code']);
/** The request headers that the library sets and that hold no secret. */
const PLAIN_REQUEST_HEADERS = new Set([
    'accept',
    'accept-api-version',
    'accept-encoding',
    'accept-language',
    'cache-control',
    'connection',
    'content-encoding',
    'content-length',
    'content-type',
    'expect',
    'host',
    'if-match',
    'if-none-match',
    'origin',
    'referer',
    'transfer-encoding',
    'user-agent',
    'x-forgerock-transactionid',
    // a name, and record mode replaces it
    'x-openam-username',
    'x-requested-with',
    'x-xsrf-header',
].map(normalizeName));
// a header of a setting whose name says that it holds a credential
const SECRET_HEADER_WORD = /token|secret|key|auth|password|cookie|credential/i;
/** Headers, as {@link normalizeName} writes their names, whose value is a token or a password. */
const CREDENTIAL_HEADERS = new Set([
    'authorization',
    'proxyauthorization',
    'xopenampassword',
    'xopenidmpassword',
    'xauthtoken',
    'iplanetdirectorypro',
]);
// what stands for a value that code reads as base64
const BASE64_REDACTED = Buffer.from(REDACTED).toString('base64');
// what stands where a value was, or is filled in later: no value
const PLACEHOLDER = /^(|true|false|null|redacted|<[^<>]*>|[&$]?\{[^{}]*\})$/i;
// the value of an Authorization header that the recorder has written
const AUTHORIZATION_PLACEHOLDER = /^(?:(?:bearer|basic|digest|dpop|token) )?<[^<>]*>$/i;
const AUTHORIZATION_SCHEME = /^(bearer|basic|digest|dpop|token)[ \t]+\S/i;
const PLACEHOLDER_LOGIN = Buffer.from('username:password').toString('base64');
// the start and the end of a PEM private key
const PEM_BEGIN = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----/g;
const PEM_END = '-----END ';
// a PEM file in base64
const PEM_IN_BASE64 = /LS0tLS1CRUdJTi[A-Za-z0-9+/]{40,}={0,2}/g;
const EMPTY_PEM_KEY = /^\s*-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[^A-Za-z0-9+/]*-----END [A-Z ]{0,30}PRIVATE KEY-----\s*$/;
// the private members of a JSON web key, and one written into a text
const JWK_PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'k'];
const JWK_MEMBER_IN_TEXT = /(["'](?:d|p|q|dp|dq|qi)["'][ \t]*:[ \t]*["'])[A-Za-z0-9_-]{40,}/g;
const NONE = new Set();
// The value of an ESV variable is configuration and no secret: an answer about
// variables keeps it, as a replayed push compares it with what it is given.
const VARIABLE_MEMBERS = new Set(['valuebase64']);
const VARIABLES_PATH = /\/environment\/variables(\/|\?|$)/;
// A script that reads the values of secrets back, or that decrypts them,
// answers with the values, whatever their members are named.
const SECRET_READ_SCRIPT = /identityServer\.getProperty|openidm\.decrypt/;
/** Replaces every text of an answer of the script that reads secrets. */
function redactEveryText(node, where, found) {
    if (!node || typeof node !== 'object')
        return;
    for (const [name, value] of Object.entries(node)) {
        if (typeof value === 'string') {
            if (name !== '_id' && !PLACEHOLDER.test(value)) {
                node[name] = REDACTED;
                found.push(`${where}: value read by a script`);
            }
        }
        else {
            redactEveryText(value, where, found);
        }
    }
}
function isSecretName(name) {
    const key = normalizeName(name);
    return (isSensitiveFieldName(name) ||
        // `key` alone is a map of attributes or a list of settings far more often
        (key !== 'key' && SECRET_MEMBER_NAMES.has(key)) ||
        OTHER_SECRET_NAMES.has(key) ||
        NUMBERED_SECRET_NAME.test(key));
}
// Some members say password and hold none: `headerPassword` names a property,
// the members of a `treeMapping` name journeys, a translated user interface has
// its English words as the members of its `overrides`
// (`"Password": "Mot de passe"`), and the passwords of a key store secret store
// are the names of the secrets that hold them.
function isLabel(holder, parent, name) {
    if (parent === 'treeMapping' || name === 'headerPassword')
        return true;
    if (name === 'storePassword' || name === 'keyEntryPassword') {
        return 'storetype' in holder || 'file' in holder;
    }
    return parent === 'overrides' && /^[A-Z]/.test(name);
}
function isValue(value) {
    if (PLACEHOLDER.test(value) || value === BASE64_REDACTED)
        return false;
    // the two lines of a key with nothing of a key between them
    return !EMPTY_PEM_KEY.test(value.replace(/\\[rn]|<redacted>/g, ''));
}
function placeholderFor(name) {
    return normalizeName(name) === 'valuebase64' ? BASE64_REDACTED : REDACTED;
}
/**
 * Replaces what stands between the begin and the end line of every PEM private
 * key. The lines stay, so that code that looks for a key still finds one. A
 * text with nothing of a key between them, as a form shows, is left as it is.
 */
function redactPemKeys(text) {
    if (!text.includes('PRIVATE KEY-----'))
        return text;
    let written = '';
    let kept = 0;
    PEM_BEGIN.lastIndex = 0;
    for (let begin = PEM_BEGIN.exec(text); begin; begin = PEM_BEGIN.exec(text)) {
        const from = PEM_BEGIN.lastIndex;
        const end = text.indexOf(PEM_END, from);
        const to = end === -1 ? text.length : end;
        const material = text
            .slice(from, to)
            .replace(/\\[rn]|[^A-Za-z0-9+/=]/g, '');
        if (material.length >= 16) {
            written += `${text.slice(kept, from)}\n${REDACTED}\n`;
            kept = to;
        }
        PEM_BEGIN.lastIndex = to;
    }
    return written + text.slice(kept);
}
function redactKeys(text) {
    return redactPemKeys(text)
        .replace(PEM_IN_BASE64, (encoded) => Buffer.from(encoded, 'base64').toString('latin1').includes('PRIVATE KEY')
        ? BASE64_REDACTED
        : encoded)
        .replace(JWK_MEMBER_IN_TEXT, `$1${REDACTED}`);
}
function decoded(part) {
    const text = Buffer.from(part, 'base64url').toString('utf8');
    if (!text.trimEnd().endsWith('}'))
        return undefined;
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
}
/**
 * Replaces the tokens of a run that are written as JSON web tokens: the
 * encrypted ones, and the signed ones that expire, as access, id and refresh
 * tokens and assertions do. A signed one without an expiry is left: the link of
 * a picture carries such a one.
 */
function redactWebTokens(run) {
    if (!run.includes('eyJ'))
        return run;
    const parts = run.split('.');
    let changed = false;
    for (let index = 0; index + 2 < parts.length; index++) {
        const at = parts[index].indexOf('eyJ');
        if (at === -1)
            continue;
        const header = decoded(parts[index].slice(at));
        if (!header)
            continue;
        if (!header.enc) {
            const claims = decoded(parts[index + 1]);
            if (claims && claims.exp === undefined)
                continue;
        }
        parts.splice(index, header.enc ? 5 : 3, `${parts[index].slice(0, at)}${REDACTED}`);
        changed = true;
    }
    return changed ? parts.join('.') : run;
}
// a signed JSON web token without an expiry
function isLinkToken(value) {
    const [header, claims] = value.split('.').map(decoded);
    return !!header && !header.enc && !!claims && claims.exp === undefined;
}
function redactShapes(text, where, found, parameters = NONE) {
    const step = (next, kind, previous) => {
        if (next !== previous)
            found.push(`${where}: ${kind}`);
        return next;
    };
    let result = step(text.replace(SESSION_VALUE, '<token id>'), 'session value', text);
    result = step(result.replace(TOKEN_RUN, redactWebTokens), 'JSON web token', result);
    result = step(result.replace(BEARER_IN_TEXT, '$1 <bearer token>'), 'bearer value', result);
    result = step(redactUrlPasswords(result), 'password of a URL', result);
    result = step(redactKeys(result), 'private key', result);
    return result.replace(PARAMETER, (match, separator, name, value) => {
        if (!(isSecretName(name) ||
            SECRET_PARAMETERS.has(name.toLowerCase()) ||
            parameters.has(name.toLowerCase())) ||
            !isValue(value)) {
            return match;
        }
        // the signed link of a picture, which `redactWebTokens` leaves too
        if (value.startsWith('eyJ') && isLinkToken(value))
            return match;
        found.push(`${where}: parameter ${name}`);
        return `${separator}${name}=${REDACTED}`;
    });
}
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
/** Replaces the value of one member if it is a secret by the name given. */
function redactValue(holder, member, name, where, found, kind) {
    const value = holder[member];
    if ((typeof value === 'string' && isValue(value)) ||
        typeof value === 'number') {
        // a PEM key keeps its lines, so that code that looks for one finds it
        const lines = typeof value === 'string' ? redactPemKeys(value) : value;
        holder[member] = lines !== value ? lines : placeholderFor(name);
        found.push(`${where}: ${kind}`);
        return true;
    }
    return false;
}
/**
 * The values of a `headers` member of a body: those of an exporter (it has an
 * endpoint) are all secrets, of others those of a header whose name says so.
 */
function redactHeadersMember(headers, exporter, where, found) {
    for (const header of Object.keys(headers)) {
        if (exporter ||
            (!PLAIN_REQUEST_HEADERS.has(normalizeName(header)) &&
                (isSensitiveHeaderName(header) || SECRET_HEADER_WORD.test(header)))) {
            redactValue(headers, header, header, where, found, `header ${header}`);
        }
    }
}
/** Replaces the secrets of a parsed JSON value in place. */
function redactMembers(node, where, found, parent = '', plain = NONE) {
    if (!node || typeof node !== 'object')
        return;
    if (typeof node.type === 'string' &&
        /passwordcallback$/i.test(node.type) &&
        Array.isArray(node.input)) {
        for (const input of node.input) {
            if (typeof input?.value === 'string' && isValue(input.value)) {
                input.value = REDACTED;
                found.push(`${where}: answer to a password callback`);
            }
        }
    }
    if (typeof node.kty === 'string') {
        for (const member of JWK_PRIVATE_MEMBERS) {
            if (typeof node[member] === 'string' && !PLACEHOLDER.test(node[member])) {
                node[member] = REDACTED;
                found.push(`${where}: private member of a JSON web key`);
            }
        }
    }
    // a header or a setting written as its name and its value
    if (typeof node.name === 'string' && typeof node.value === 'string') {
        if (isSensitiveHeaderName(node.name) || isSecretName(node.name)) {
            redactValue(node, 'value', node.name, where, found, `value of ${node.name}`);
        }
    }
    for (const [name, value] of Object.entries(node)) {
        const secret = !Array.isArray(node) &&
            !plain.has(normalizeName(name)) &&
            !isLabel(node, parent, name) &&
            isSecretName(name);
        if (secret &&
            redactValue(node, name, name, where, found, `member ${name}`)) {
            continue;
        }
        if (secret && Array.isArray(value)) {
            value.forEach((_item, index) => redactValue(value, String(index), name, where, found, `member ${name}`));
        }
        if (/^headers$/i.test(name) && isObject(node[name])) {
            redactHeadersMember(node[name], 'endpoint' in node, where, found);
        }
        // the key of a remote connector server, a secret by its place
        node[name] = hideByPlace(name, node[name], node[name], (hidden) => {
            if (typeof hidden === 'string' && PLACEHOLDER.test(hidden))
                return hidden;
            found.push(`${where}: key of a connector server`);
            return REDACTED;
        });
        if (typeof node[name] === 'string') {
            node[name] = redactString(node[name], where, found, plain);
        }
        else {
            // the entries of a list are members of the object that names the list
            redactMembers(node[name], where, found, Array.isArray(node) ? parent : name, plain);
        }
    }
}
function redactString(text, where, found, plain = NONE) {
    if (/^\s*[{[]/.test(text)) {
        let parsed;
        try {
            parsed = JSON.parse(text);
        }
        catch {
            return redactShapes(text, where, found);
        }
        const before = found.length;
        redactMembers(parsed, where, found, '', plain);
        return found.length > before ? JSON.stringify(parsed) : text;
    }
    return redactShapes(text, where, found);
}
function redactHeader(header, where, found) {
    if (Array.isArray(header.value)) {
        header.value = header.value.map((value) => {
            const one = { name: header.name, value };
            redactHeader(one, where, found);
            return one.value;
        });
        return;
    }
    if (typeof header.value !== 'string')
        return;
    const name = normalizeName(header.name);
    const value = header.value;
    if (CREDENTIAL_HEADERS.has(name)) {
        const written = name.endsWith('authorization') &&
            (AUTHORIZATION_PLACEHOLDER.test(value) || value === PLACEHOLDER_LOGIN);
        if (!written && !PLACEHOLDER.test(value)) {
            const scheme = AUTHORIZATION_SCHEME.exec(value);
            header.value = scheme ? `${scheme[1]} ${REDACTED}` : REDACTED;
            found.push(`${where} ${header.name.toLowerCase()}`);
        }
        return;
    }
    if (name !== 'cookie' &&
        name !== 'setcookie' &&
        (where.startsWith('request')
            ? !PLAIN_REQUEST_HEADERS.has(name)
            : isSensitiveHeaderName(header.name))) {
        if (!PLACEHOLDER.test(value)) {
            header.value = REDACTED;
            found.push(`${where} ${header.name.toLowerCase()}`);
        }
        return;
    }
    let result = value;
    if (name === 'cookie' || name === 'setcookie') {
        result = result.replace(/(iPlanetDirectoryPro=)([^;<"]+)/gi, (_match, start) => `${start}<cookie>`);
        if (result !== value)
            found.push(`${where} ${header.name.toLowerCase()}`);
    }
    const place = `${where} ${header.name.toLowerCase()}`;
    header.value =
        name === 'location'
            ? redactShapes(result, place, found, CODE_PARAMETER)
            : redactString(result, place, found);
}
/**
 * The text of a response body and the way to write a changed one back in the
 * same form: a recording keeps a compressed body as chunks in base64.
 */
export function openContent(content, headers = []) {
    const plain = {
        text: content.text,
        write: (text) => {
            content.text = text;
        },
    };
    if (content.encoding !== 'base64')
        return plain;
    let chunks = [content.text];
    let listed = false;
    try {
        const parsed = JSON.parse(content.text);
        if (Array.isArray(parsed)) {
            chunks = parsed;
            listed = true;
        }
    }
    catch {
        // one chunk that is not written as a list
    }
    const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c, 'base64')));
    const encoding = headers.find((h) => h.name.toLowerCase() === 'content-encoding')?.value;
    const codec = {
        br: [zlib.brotliDecompressSync, zlib.brotliCompressSync],
        gzip: [zlib.gunzipSync, zlib.gzipSync],
        deflate: [zlib.inflateSync, zlib.deflateSync],
    }[encoding];
    let text;
    try {
        text = (codec ? codec[0](bytes) : bytes).toString('utf8');
    }
    catch {
        return plain;
    }
    return {
        text,
        write: (next) => {
            const buffer = Buffer.from(next, 'utf8');
            const chunk = (codec ? codec[1](buffer) : buffer).toString('base64');
            content.text = listed ? JSON.stringify([chunk]) : chunk;
        },
    };
}
/**
 * Replaces, in place, every token, session value and password of one entry of
 * a recording: in the headers, the cookies, the URL, the query, the redirect
 * URL and the bodies of the request and of the response.
 * @param {any} entry an entry of a HAR document
 * @returns {string[]} where something was replaced, and what kind; never a value
 */
export function redactRecordedSecrets(entry) {
    const found = [];
    const request = entry?.request;
    const response = entry?.response;
    if (typeof request?.url === 'string') {
        request.url = redactShapes(request.url, 'request url', found, CODE_PARAMETER);
    }
    for (const parameter of request?.queryString ?? []) {
        const name = String(parameter.name);
        const value = redactString(String(parameter.value), 'request query', found);
        if ((isSecretName(name) || CODE_PARAMETER.has(name)) && isValue(value)) {
            parameter.value = REDACTED;
            found.push(`request query: parameter ${name}`);
        }
        else {
            parameter.value = value;
        }
    }
    for (const [message, side] of [
        [request, 'request'],
        [response, 'response'],
    ]) {
        for (const header of message?.headers ?? []) {
            redactHeader(header, `${side} header`, found);
        }
        for (const cookie of message?.cookies ?? []) {
            if (typeof cookie.value !== 'string')
                continue;
            if (/^iPlanetDirectoryPro$/i.test(cookie.name) &&
                !PLACEHOLDER.test(cookie.value)) {
                cookie.value = '<cookie>';
                found.push(`${side} cookie ${cookie.name}`);
            }
            else {
                cookie.value = redactShapes(cookie.value, `${side} cookie`, found);
            }
        }
    }
    if (typeof request?.postData?.text === 'string') {
        const form = String(request.postData.mimeType).startsWith('application/x-www-form-urlencoded');
        request.postData.text = form
            ? redactShapes(request.postData.text, 'request body', found, CODE_PARAMETER)
            : redactString(request.postData.text, 'request body', found);
    }
    for (const parameter of request?.postData?.params ?? []) {
        if (typeof parameter.value === 'string') {
            parameter.value = redactString(parameter.value, 'request body', found);
        }
    }
    if (typeof response?.redirectURL === 'string') {
        response.redirectURL = redactShapes(response.redirectURL, 'response redirect URL', found, CODE_PARAMETER);
    }
    if (typeof response?.content?.text === 'string') {
        const content = openContent(response.content, response.headers);
        let next = content.text;
        const script = /\/openidm\/script\b/.test(String(request?.url)) &&
            SECRET_READ_SCRIPT.test(String(request?.postData?.text));
        if (script) {
            try {
                const answer = JSON.parse(next);
                const before = found.length;
                redactEveryText(answer, 'response body', found);
                if (found.length > before)
                    next = JSON.stringify(answer);
            }
            catch {
                // no JSON: the rules below read it
            }
        }
        next = redactString(next, 'response body', found, VARIABLES_PATH.test(String(request?.url)) ? VARIABLE_MEMBERS : NONE);
        if (next !== content.text)
            content.write(next);
    }
    return found;
}
