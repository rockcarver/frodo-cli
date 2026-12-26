import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';

/**
 * Private and secret key material in agent files (record 0055, core record 0013): a
 * pull replaces a key set that holds a private or symmetric key by the placeholder of a
 * variable, and a push fills the variable from the key set as it is. The module has no
 * import of the library; the fill of a placeholder is the library's, and the last cases
 * hold the pinned one to what a push relies on.
 */
const {
  holdsSecretKeyMaterial,
  keySetVariable,
  redactKeySets,
  redactedKeySetMessage,
} = await import('../../src/ops/AgentKeySets.ts');

const jwks = (...keys) => JSON.stringify({ keys });
const publicRsa = {
  kty: 'RSA',
  kid: 'k1',
  use: 'sig',
  n: 'modulus',
  e: 'AQAB',
};

describe('holdsSecretKeyMaterial', () => {
  it.each([
    ['an RSA private key (d)', { kty: 'RSA', n: 'x', e: 'AQAB', d: 'priv' }],
    [
      'an RSA private key (p, q, dp, dq, qi)',
      { kty: 'RSA', p: 'a', q: 'b', dp: 'c', dq: 'd', qi: 'e' },
    ],
    ['an RSA multi-prime key (oth)', { kty: 'RSA', oth: [{ r: 'a' }] }],
    [
      'an EC private key (d)',
      { kty: 'EC', crv: 'P-256', x: 'a', y: 'b', d: 'priv' },
    ],
    [
      'an OKP private key (d)',
      { kty: 'OKP', crv: 'Ed25519', x: 'a', d: 'priv' },
    ],
    ['a symmetric key (k)', { kty: 'oct', k: 'secret' }],
  ])('is true for %s', (_what, key) => {
    expect(holdsSecretKeyMaterial(jwks(key))).toBe(true);
  });

  it.each([
    ['an RSA public key', publicRsa],
    ['an EC public key', { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' }],
    ['an OKP public key', { kty: 'OKP', crv: 'Ed25519', x: 'a' }],
    ['a certificate chain', { kty: 'RSA', n: 'x', e: 'AQAB', x5c: ['MIIB'] }],
  ])('is false for %s', (_what, key) => {
    expect(holdsSecretKeyMaterial(jwks(key))).toBe(false);
  });

  it('is true when one key of several is private', () => {
    expect(
      holdsSecretKeyMaterial(jwks(publicRsa, { kty: 'oct', k: 'x' }))
    ).toBe(true);
  });

  it('reads a wrapped value, an object, a single JWK and a string', () => {
    const secret = { kty: 'oct', k: 'x' };
    expect(
      holdsSecretKeyMaterial({ inherited: false, value: jwks(secret) })
    ).toBe(true);
    expect(holdsSecretKeyMaterial({ keys: [secret] })).toBe(true);
    expect(holdsSecretKeyMaterial(JSON.stringify(secret))).toBe(true);
  });

  it('is false for what is not a key set', () => {
    for (const value of [
      undefined,
      null,
      '',
      'not json',
      '"text"',
      '5',
      {},
      { inherited: false },
      '${ZION_ISSUER_JWKSET}',
    ]) {
      expect(holdsSecretKeyMaterial(value)).toBe(false);
    }
  });
});

describe('keySetVariable', () => {
  it('is the id in upper case, a dash as an underscore, and _JWKSET', () => {
    expect(keySetVariable('zion-issuer')).toBe('ZION_ISSUER_JWKSET');
    expect(keySetVariable('Neo')).toBe('NEO_JWKSET');
  });

  it('turns every character that a variable name cannot have into an underscore', () => {
    expect(keySetVariable('zion.issuer:1/a b')).toBe(
      'ZION_ISSUER_1_A_B_JWKSET'
    );
  });
});

describe('redactKeySets', () => {
  const secretSet = jwks({ kty: 'RSA', n: 'x', e: 'AQAB', d: 'private-part' });

  it('replaces a key set with private key material by the placeholder of its variable', () => {
    const config = {
      _id: 'zion-issuer',
      issuer: 'https://zion.example.com',
      jwkSet: secretSet,
    };

    const redacted = redactKeySets(config, 'zion-issuer');

    expect(redacted).toEqual([
      { field: 'jwkSet', variable: 'ZION_ISSUER_JWKSET' },
    ]);
    expect(config).toEqual({
      _id: 'zion-issuer',
      issuer: 'https://zion.example.com',
      jwkSet: '${ZION_ISSUER_JWKSET}',
    });
  });

  it('replaces the whole value when one key among public ones is private', () => {
    const config = {
      jwkSet: jwks(publicRsa, { kty: 'oct', k: 'secret-part' }),
    };

    redactKeySets(config, 'zion-issuer');

    expect(config.jwkSet).toBe('${ZION_ISSUER_JWKSET}');
    expect(JSON.stringify(config)).not.toContain('modulus');
  });

  it('finds the key set of an OAuth2 client in its signing and encryption group', () => {
    const config = {
      signEncOAuth2ClientConfig: { jwkSet: secretSet, other: 1 },
    };

    const redacted = redactKeySets(config, 'zion-client');

    expect(redacted).toEqual([
      {
        field: 'signEncOAuth2ClientConfig.jwkSet',
        variable: 'ZION_CLIENT_JWKSET',
      },
    ]);
    expect(config.signEncOAuth2ClientConfig).toEqual({
      jwkSet: '${ZION_CLIENT_JWKSET}',
      other: 1,
    });
  });

  it('gives a second key set of one object a variable of its own', () => {
    const config = {
      jwkSet: secretSet,
      signEncOAuth2ClientConfig: { jwkSet: secretSet },
    };

    const redacted = redactKeySets(config, 'zion');

    expect(redacted.map(({ variable }) => variable)).toEqual([
      'ZION_JWKSET',
      'ZION_JWKSET_2',
    ]);
  });

  it('uses the variable that a kind with its own naming asks for, and numbers a second key set from it', () => {
    const config = {
      jwkSet: secretSet,
      signEncOAuth2ClientConfig: { jwkSet: secretSet },
    };

    const redacted = redactKeySets(config, 'zion', 'APP_ZION_PORTAL_JWKSET');

    expect(redacted.map(({ variable }) => variable)).toEqual([
      'APP_ZION_PORTAL_JWKSET',
      'APP_ZION_PORTAL_JWKSET_2',
    ]);
    expect(config.jwkSet).toBe('${APP_ZION_PORTAL_JWKSET}');
    expect(config.signEncOAuth2ClientConfig.jwkSet).toBe(
      '${APP_ZION_PORTAL_JWKSET_2}'
    );
  });

  it('names the variable after the id when no variable is asked for', () => {
    const config = { jwkSet: secretSet };

    expect(redactKeySets(config, 'zion-issuer')).toEqual([
      { field: 'jwkSet', variable: 'ZION_ISSUER_JWKSET' },
    ]);
  });

  it('leaves a key set with public keys, an unset one and a placeholder alone', () => {
    for (const jwkSet of [
      jwks(publicRsa),
      undefined,
      null,
      '${MY_OWN_VARIABLE}',
    ]) {
      const config = { jwkSet };
      expect(redactKeySets(config, 'zion-issuer')).toEqual([]);
      expect(config.jwkSet).toBe(jwkSet);
    }
    expect(redactKeySets({}, 'zion-issuer')).toEqual([]);
    expect(redactKeySets({ signEncOAuth2ClientConfig: null }, 'zion')).toEqual(
      []
    );
  });
});

describe('redactedKeySetMessage', () => {
  it('names the object, the realm, the property and the variable, and no part of the key', () => {
    const message = redactedKeySetMessage(
      'trusted JWT issuer',
      'zion-issuer',
      'alpha',
      {
        field: 'jwkSet',
        variable: 'ZION_ISSUER_JWKSET',
      }
    );

    expect(message).toBe(
      "Trusted JWT issuer 'zion-issuer' of realm 'alpha' holds private or secret key material in jwkSet: it is not written. The file has ${ZION_ISSUER_JWKSET} in its place; set that variable to the key set when you push."
    );
  });
});

// what the push relies on in the pinned library: a key set in a variable fills its placeholder as the string it is
describe('the library fills a key set from a variable into an agent file', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-key-sets-'));
  });
  afterEach(() => {
    state.setEnvs({}, true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const read = (value) => {
    const file = path.join(dir, 'zion-issuer.json');
    fs.writeFileSync(
      file,
      '{ "_id": "zion-issuer", "jwkSet": "${ZION_ISSUER_JWKSET}" }'
    );
    state.setEnv('ZION_ISSUER_JWKSET', value);
    return frodo.utils.readJsonFile(file);
  };

  it('puts it into the file as the string it is', () => {
    const keySet = jwks({
      kty: 'RSA',
      n: 'x',
      e: 'AQAB',
      d: 'private-"part"\\n',
    });

    expect(read(keySet).jwkSet).toBe(keySet);
  });

  it('reads one that somebody escaped by hand as escaped', () => {
    expect(read('{\\"keys\\":[]}').jwkSet).toBe('{"keys":[]}');
  });
});
