/**
 * The key set of an object in the agent files that `config-manager` writes (decision record
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md).
 * What is private or secret key material, and what stands in its place, are the library's
 * (`frodo.utils.secrets.replaceKeySets`, which has its own tests for every form of a key set); the command line says
 * what was done.
 */
import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const printMessage = jest.fn();
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
}));

const { writableKeySets } = await import('../../src/ops/AgentKeySets.ts');

const jwks = (...keys) => JSON.stringify({ keys });
const publicRsa = { kty: 'RSA', n: 'modulus', e: 'AQAB' };
const secretSet = jwks({ ...publicRsa, d: 'CANARY-private-part' });
// a throwaway key, made when the test process starts
const PEM = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
}).privateKey.export({ type: 'pkcs8', format: 'pem' });

const write = (config) =>
  writableKeySets(config, 'OAuth2Client', 'zion-client', 'alpha');
const warnings = () => printMessage.mock.calls;

beforeEach(() => printMessage.mockReset());

describe('writableKeySets', () => {
  it('writes the placeholder of the variable in the place of a key set with private key material, and says so', () => {
    const config = {
      _id: 'zion-client',
      signEncOAuth2ClientConfig: { jwkSet: secretSet, other: 1 },
    };

    expect(write(config)).toEqual({
      _id: 'zion-client',
      signEncOAuth2ClientConfig: {
        jwkSet: '${ZION_CLIENT_JWKSET}',
        other: 1,
      },
    });
    expect(warnings()).toEqual([
      [
        "OAuth2Client 'zion-client' of realm 'alpha' holds private or secret key material in signEncOAuth2ClientConfig.jwkSet: it is not written. The file has ${ZION_CLIENT_JWKSET} in its place; set that variable to the key set when you push.",
        'warn',
      ],
    ]);
  });

  it.each([
    [
      'the private part of a post-quantum key (priv)',
      { kty: 'AKP', alg: 'ML-DSA-65', pub: 'public', priv: 'CANARY-priv' },
    ],
    [
      'the further primes of an RSA key (oth)',
      { ...publicRsa, oth: [{ r: 'CANARY-r', d: 'CANARY-d', t: 'CANARY-t' }] },
    ],
  ])('writes the placeholder for a key set that holds %s', (_what, key) => {
    expect(write({ jwkSet: jwks(key) }).jwkSet).toBe('${ZION_CLIENT_JWKSET}');
    expect(JSON.stringify(warnings())).not.toContain('CANARY');
  });

  it('leaves the object that it was given as it was', () => {
    const config = { jwkSet: secretSet };

    write(config);

    expect(config.jwkSet).toBe(secretSet);
  });

  it.each([
    ['a PEM private key', PEM],
    ['a text that is no JSON', '{"keys": [{"kty": "RSA", "d": "CANARY"'],
  ])(
    'writes the placeholder for %s, which cannot be read as a key set',
    (_what, jwkSet) => {
      const written = write({ jwkSet });

      expect(written.jwkSet).toBe('${ZION_CLIENT_JWKSET}');
      expect(JSON.stringify(warnings())).not.toContain('CANARY');
      expect(JSON.stringify(warnings())).not.toContain(PEM.split('\n')[1]);
      expect(warnings()).toHaveLength(1);
      expect(warnings()[0][1]).toBe('warn');
    }
  );

  it('says that a key set cannot be read when that is why it is not written', () => {
    write({ jwkSet: 'not a key set' });

    expect(warnings()).toEqual([
      [
        "OAuth2Client 'zion-client' of realm 'alpha' has a key set in jwkSet that cannot be read, so it may hold a private key: it is not written. The file has ${ZION_CLIENT_JWKSET} in its place; set that variable to the key set when you push.",
        'warn',
      ],
    ]);
  });

  it('gives a second key set of one object a variable of its own', () => {
    const written = write({
      jwkSet: secretSet,
      signEncOAuth2ClientConfig: { jwkSet: secretSet },
    });

    expect(written.jwkSet).toBe('${ZION_CLIENT_JWKSET}');
    expect(written.signEncOAuth2ClientConfig.jwkSet).toBe(
      '${ZION_CLIENT_JWKSET_2}'
    );
    expect(warnings()).toHaveLength(2);
  });

  it.each([
    ['public keys', { jwkSet: jwks(publicRsa) }],
    ['no key set', { issuer: 'https://zion.example.com' }],
    ['a placeholder', { jwkSet: '${ZION_CLIENT_JWKSET}' }],
  ])('writes an object with %s as it is, and says nothing', (_what, config) => {
    expect(write(config)).toEqual(config);
    expect(warnings()).toEqual([]);
  });
});
