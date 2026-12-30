/**
 * What counts as a secret is said in one module of the library (`frodo.utils.secrets`), and the command line keeps no
 * list of its own. This test reads every source of the command line and fails on a rule for secrets that is not listed
 * here with its reason: a second rule is one that is not corrected when the first one is.
 *
 * It is the tripwire of the library (`SecretRulesGuard.unit.test.ts`) for this repository, not a proof. It reads: a list
 * of names (also one text that is split, or that joins names with `|`), a map whose values are all literals, a regular
 * expression (also one built from a text that the same file declares), a comparison with a name (`===`, `case`) and a name
 * given to `includes`, `startsWith`, `endsWith`, `has` or `indexOf`. A name counts when it is, or ends in, one of the words
 * of {@link SECRET_NAME}.
 *
 * It cannot see: a name that is put together while the code runs, one that comes from a file or from a constant of another
 * file, a name that holds none of those words (`sig`, `otp`), `in`, `hasOwn` and the read of a property, a map whose values
 * are not literals, and the test files.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** The folder `src`. */
const SRC = fileURLToPath(new URL('../../src', import.meta.url));

/** A word that an expression for a secret holds. */
const SECRET_WORD =
  /passw(?:or)?d|passwd|secret|passphrase|credential|token|api_?key|private[-_ ]?key|PRIVATE KEY|eyJ|AAJTSQ|bearer|cookie/i;

/** A text that is the name of a secret: the whole text is one word that is, or ends in, such a name. */
const SECRET_NAME =
  /^[\w.$-]*?(?:password|passwd|secret|passphrase|credentials?|token|api_?-?key|private_?-?key|secret_?-?key|shared_?-?key|access_?-?key|authorization|cookie|csrf|authid|assertion|jwk|jwks|jwkset)$/i;

/** The name of a setting of the request client, which holds no secret. */
const NO_SECRET_NAME = 'withCredentials';

const isSecretName = (text) =>
  text !== NO_SECRET_NAME && SECRET_NAME.test(text);

/**
 * What a source may say although it holds such a name, by the file it stands in, with how often. Do not add to it for a
 * rule that decides whether a value is a secret: that rule belongs in the library.
 */
const ALLOWED = {
  // copies and rules that still have to move into the library
  // the copy of the library's header names, exchange names and value shapes that scrubs what an AI client reads (`McpResultScrub.test.js` holds the header names to the library's)
  'utils/domain/McpResultScrub.ts': {
    'authorization,proxy-authorization,cookie,set-cookie,x-openam-password,x-openidm-password,x-api-key,x-api-secret,api-key,x-auth-token': 1,
    'access_token,id_token,refresh_token,subject_token,actor_token,assertion,client_secret,client_assertion,sso_token': 1,
    "new RegExp( `\\\\b(bearer)(\\\\s+)(eyJ[\\\\w-]{2}[\\\\w-]*\\\\.[\\\\w-]+(?:\\\\.[\\\\w-]*)?|[A-Za-z0-9\\\\-._~+/*]{${MIN_BEARER_VALUE_LENGTH}}[A-Za-z0-9\\\\-._~+/*]*=*)`, 'gi' )": 1,
    '/^(bearer|basic|digest|negotiate|ntlm|dpop|token)\\s+/i': 1,
    '/^(?:(?:bearer|basic|digest|negotiate|ntlm|dpop|token)\\s+)?(?:<redacted>|<frodo:masked>)$/i': 1,
    'getBearerToken,getPfBearerToken,getPassword,getRefreshToken,getIdToken,getLogApiSecret,getAmsterPrivateKey': 1,
    getServiceAccountJwk: 1,
    'access_token,refresh_token': 1,
    '/auth|token|secret|key|password|credential|session|cookie|signature|bearer/i': 1,
  },
  // the first words of the library's notice that it encrypted the secrets of an export: a message, not a rule about values
  'utils/terminal/ExportNotice.ts': {
    '/^(Encrypted \\d+ secrets? of the export|Only that key opens them)/': 1,
  },
  // the members of a connection profile that `conn describe` shows as they are or masked
  'ops/ConnectionProfileOps.ts': {
    logApiKey: 1,
    'password,logApiKey,logApiSecret,svcacctJwk,amsterPrivateKey,defaultCredential': 1,
  },
  // names of arguments, options, environment variables and fields of the program's own screens
  // the flags of the options that are marked secret, held to the command tree by `SecretText.test.js`
  'utils/domain/SecretText.ts': {
    '--basic-password,--client-secret,--log-api-secret,--mcp-auth-token,--passphrase,--password': 1,
  },
  'cli/FrodoCommand.ts': {
    password: 1,
  },
  'cli/ResolveInteractiveInputs.ts': {
    password: 2,
  },
  'cli/conn/conn-save.ts': {
    'logApiKey,logApiSecret': 1,
  },
  'cli/idm/idm-remote-proxy-update.ts': {
    'basicPassword,clientSecret': 1,
  },
  'ops/RemoteProxyOps.ts': {
    Password: 1,
    '--client-secret': 2,
    '--basic-password': 2,
  },
  'ops/RemoteProxyWorkflowOps.ts': {
    clientSecret: 1,
  },
  'utils/interactive/CommandPreview.ts': {
    password: 1,
  },
  'utils/interactive/ConnectionCredentials.ts': {
    privateKey: 1,
    'FRODO_SA_JWK,FRODO_AMSTER_PRIVATE_KEY': 1,
  },
  'utils/interactive/ConnectionPagePrompt.ts': {
    password: 4,
  },
  'utils/interactive/DefaultsStore.ts': {
    rotateSecret: 1,
  },
  // words for a kind of object, a grant type, a paging member, a domain or a reason: none of them decides whether a value is a secret
  'cli/esv/esv-apply.ts': {
    secret: 1,
  },
  'cli/esv/esv-secret-version-prune.ts': {
    secret: 1,
  },
  'cli/mcp/server/server-capabilities.ts': {
    authorization: 1,
  },
  'cli/mcp/server/server-info.ts': {
    authorization: 1,
  },
  'cli/mcp/server/server-tools.ts': {
    authorization: 1,
  },
  'ops/AdminOps.ts': {
    client_credentials: 3,
  },
  // which member of a kept OAuth 2.0 client or SAML provider names a secret label, to warn about its mapping: a reference, not a value
  'ops/ConfigDeletePresetWarnings.ts': {
    '/secret.*(identifier|label)/i': 1,
  },
  'ops/ConfigDeleteResetCore.ts': {
    token: 2,
  },
  'ops/McpServerOps.ts': {
    refresh_token: 1,
    nextPageToken: 2,
  },
  'ops/OAuth2ClientOps.ts': {
    'client_credentials,refresh_token,password': 1,
  },
  'ops/ShellIdmCatalogOps.ts': {
    _pagedResultsCookie: 1,
  },
  'ops/ShellRestOps.ts': {
    authorization: 1,
    cookie: 1,
  },
  'ops/cloud/SecretsOps.ts': {
    Secret: 1,
  },
  'ops/configManager/FrConfigCorsOps.ts': {
    allowCredentials: 1,
  },
  'ops/configManager/FrConfigSecretMappingsOps.ts': {
    '/^realms\\/[^/]+\\/secret-mappings$/': 1,
  },
  'utils/AccessCommandAreas.ts': {
    'sso-cookie': 1,
  },
  'utils/AccessProfileText.ts': {
    'external-token': 1,
  },
  'utils/domain/FormerConfigDeleteLeaves.ts': {
    secret: 2,
  },
};

/** Whether a value is written in the source itself. */
const isLiteral = (node) =>
  ts.isStringLiteralLike(node) ||
  ts.isNumericLiteral(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.kind === ts.SyntaxKind.NullKeyword;

/** The texts that a file declares as constants, by their names. */
function textsOf(source) {
  const texts = new Map();
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      (ts.isStringLiteralLike(node.initializer) ||
        ts.isTemplateExpression(node.initializer))
    ) {
      texts.set(node.name.getText(), node.initializer.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return texts;
}

/** The names of a text that lists them with `|`, or, for one that is split, with blanks or commas. */
const namesOf = (text, between) =>
  text
    .split(between)
    .map((part) => part.trim())
    .filter(isSecretName);

/** The rules for secrets of one source. */
function secretRulesOf(name, text) {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const texts = textsOf(source);
  const found = [];
  const add = (node, written) =>
    found.push({
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      text: written.replace(/\s+/g, ' '),
    });
  /** A name that stands where a text is compared with it. */
  const compared = (node) => {
    if (ts.isStringLiteralLike(node) && isSecretName(node.text)) {
      add(node, node.text);
    }
  };
  const visit = (node) => {
    if (
      ts.isRegularExpressionLiteral(node) &&
      SECRET_WORD.test(node.text.replace(/\\[bsdw]/g, ' '))
    ) {
      add(node, node.text);
    }
    if (
      (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
      node.expression.getText() === 'RegExp'
    ) {
      // with the texts of the constants that it is made of
      const written = node.getText();
      const made = written.replace(
        /[A-Za-z_$][\w$]*/g,
        (word) => texts.get(word) ?? word
      );
      if (SECRET_WORD.test(made)) add(node, written);
    }
    // the list of the arguments that a command leaves out names arguments, not secrets
    if (
      ts.isArrayLiteralExpression(node) &&
      !(
        ts.isNewExpression(node.parent) &&
        /^Frodo(Stub)?Command$/.test(node.parent.expression.getText())
      )
    ) {
      const names = node.elements
        .filter(ts.isStringLiteralLike)
        .map((element) => element.text)
        .filter(isSecretName);
      if (names.length) add(node, names.join(','));
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const method = node.expression.name.text;
      const target = node.expression.expression;
      if (method === 'split' && ts.isStringLiteralLike(target)) {
        const names = namesOf(target.text, /[\s,|]+/);
        if (names.length) add(node, names.join(','));
      }
      if (
        [
          'includes',
          'startsWith',
          'endsWith',
          'has',
          'indexOf',
          'lastIndexOf',
        ].includes(method)
      ) {
        node.arguments.forEach(compared);
      }
    }
    // names that one text joins with `|`, for an expression that is built from it
    if (ts.isStringLiteralLike(node) && node.text.includes('|')) {
      const names = namesOf(node.text, /\|/);
      if (names.length) add(node, names.join(','));
    }
    if (
      ts.isBinaryExpression(node) &&
      ['===', '!==', '==', '!='].includes(node.operatorToken.getText())
    ) {
      compared(node.left);
      compared(node.right);
    }
    if (ts.isCaseClause(node)) compared(node.expression);
    // a map that is written out: every value a literal, and a secret among its names
    if (
      ts.isObjectLiteralExpression(node) &&
      node.properties.every(
        (property) =>
          ts.isPropertyAssignment(property) && isLiteral(property.initializer)
      )
    ) {
      const names = node.properties
        .map((property) => property.name.getText().replace(/['"]/g, ''))
        .filter(isSecretName);
      if (names.length) add(node, names.join(','));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Every source of the command line below a folder, as its path from `src`. */
function sources(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const path = join(folder, item.name);
    const name = relative(SRC, path).split(sep).join('/');
    if (item.isDirectory()) return sources(path);
    return name.endsWith('.ts') &&
      !name.endsWith('.test.ts') &&
      !name.endsWith('.d.ts')
      ? [name]
      : [];
  });
}

/** The findings of a file beyond what it is allowed to say, and what is allowed and no longer there. */
function judge(name, findings, allowed = ALLOWED[name] ?? {}) {
  const left = new Map(Object.entries(allowed));
  const unexpected = [];
  for (const { line, text } of findings) {
    const count = left.get(text) ?? 0;
    if (count > 0) left.set(text, count - 1);
    else unexpected.push(`${name}:${line}: ${text}`);
  }
  const stale = [...left]
    .filter(([, count]) => count > 0)
    .map(([text, count]) => `${name}: ${text} (${count})`);
  return { unexpected, stale };
}

describe('the sources of the command line', () => {
  const names = sources(SRC);
  const judged = names.map((name) =>
    judge(name, secretRulesOf(name, readFileSync(join(SRC, name), 'utf8')))
  );

  test('are read', () => {
    expect(names.length).toBeGreaterThan(200);
    expect(names).toContain('utils/domain/McpResultScrub.ts');
  });

  test('hold no rule for secrets that is not listed with its reason', () => {
    expect(judged.flatMap(({ unexpected }) => unexpected)).toEqual([]);
  });

  test('hold everything that is listed, so that the list only shrinks', () => {
    expect([
      ...judged.flatMap(({ stale }) => stale),
      ...Object.keys(ALLOWED).filter((name) => !names.includes(name)),
    ]).toEqual([]);
  });
});

describe('the reading of a source', () => {
  const texts = (source) =>
    secretRulesOf('made-up.ts', source).map((found) => found.text);

  test.each([
    ["const a = ['password', 'name'];", ['password']],
    ["const b = new Set(['clientSecret']);", ['clientSecret']],
    ["if (key === 'apiKey') hide();", ['apiKey']],
    ['const c = /client_secret=([^&]+)/;', ['/client_secret=([^&]+)/']],
    ["const d = 'password|secret';", ['password,secret']],
    ['const e = { password: true };', ['password']],
  ])('finds the rule of %j', (source, expected) => {
    expect(texts(source)).toEqual(expected);
  });

  test('passes what decides nothing', () => {
    expect(
      texts("state.setPassword(password); const x = { name: 'password one' };")
    ).toEqual([]);
    expect(
      texts("new FrodoCommand('frodo made up', ['username', 'password']);")
    ).toEqual([]);
  });

  test('judges a finding that is listed once, and one that is gone', () => {
    const found = secretRulesOf('a.ts', "if (k === 'token') x(k === 'token');");
    expect(judge('a.ts', found, { token: 1 }).unexpected).toHaveLength(1);
    expect(judge('a.ts', [], { token: 1 }).stale).toEqual(['a.ts: token (1)']);
  });
});
