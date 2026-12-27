/**
 * Which ESVs a place uses, and which `frodo config delete` keeps
 * (src/ops/ConfigDeleteEsvUses.ts). Pure: the places are data, so a test needs
 * no tenant.
 */
const { esvKeeps, esvNamesIn, placesLeft, standingKey } = await import(
  '../../src/ops/ConfigDeleteEsvUses.ts'
);

const idsIn = (data) => [...esvNamesIn(data).ids].sort();
const prefixesIn = (data) => [...esvNamesIn(data).prefixes].sort();
const base64 = (text) => Buffer.from(text, 'utf8').toString('base64');

describe('the forms in which an ESV is named', () => {
  test.each([
    ['a placeholder', 'smtp://&{esv.smtp.host}:25', 'esv-smtp-host'],
    ['a placeholder with a default', '&{esv.smtp.host|x}', 'esv-smtp-host'],
    ['a script that reads it', "systemEnv.getProperty('esv.a.b')", 'esv-a-b'],
    ['a script of IDM', 'identityServer.getProperty("esv.a.b")', 'esv-a-b'],
    ['an id, as a secret mapping holds it', 'esv-client-secret', 'esv-client-secret'],
    ['an id with an underscore', 'esv-a_b', 'esv-a_b'],
    ['a name in capitals', '&{ESV.Smtp.Host}', 'esv-smtp-host'],
    ['a name at the end of a sentence', 'set esv.smtp.host.', 'esv-smtp-host'],
  ])('%s', (_what, text, id) => {
    expect(idsIn(text)).toContain(id);
  });

  test('a name is the whole token: a shorter or a longer one is another ESV', () => {
    expect(idsIn('&{esv.a.bc}')).toEqual(['esv-a-bc']);
    expect(idsIn('esv-a-b-c')).toEqual(['esv-a-b-c']);
    expect(idsIn('myesv-a and xesv.b')).toEqual([]);
  });

  test('values and member names are read at any depth, and what a base64 text holds', () => {
    const data = {
      '&{esv.key.name}': true,
      list: [1, null, { $bool: '&{esv.flag}' }],
      script: base64("var x = systemEnv.getProperty('esv.in.script');"),
    };

    expect(idsIn(data)).toEqual(['esv-flag', 'esv-in-script', 'esv-key-name']);
  });

  test.each([
    ["'esv.kyc.' + env", 'esv-kyc-'],
    ['"esv.kyc." + env', 'esv-kyc-'],
    ['`esv.kyc.${env}`', 'esv-kyc-'],
    ['"esv.kyc.$env"', 'esv-kyc-'],
    ["'esv.kyc'.concat(suffix)", 'esv-kyc'],
    ["systemEnv.getProperty('esv.' + name)", 'esv-'],
    ["var P = 'esv.myapp.';\nsystemEnv.getProperty(P + 'secret')", 'esv-myapp-'],
    ['def PREFIX = "esv.myapp."', 'esv-myapp-'],
    ["name.startsWith('esv.myapp-')", 'esv-myapp-'],
    ['String.format("esv.%s.key", env)', 'esv-'],
    ['MessageFormat.format("esv.kyc.{0}", env)', 'esv-kyc-'],
  ])(
    'a name that is completed at run time (%s) is a start of names',
    (text, prefix) => {
      expect(prefixesIn(text)).toEqual([prefix]);
    }
  );

  test('a name that is passed as it is starts nothing', () => {
    expect(prefixesIn("get('esv.a.b') + '/x'")).toEqual([]);
    expect(prefixesIn('&{esv.a.b}+1')).toEqual([]);
    expect(prefixesIn("get('esv.a.b')")).toEqual([]);
    expect(prefixesIn('%esv.a.b%')).toEqual([]);
    // a sentence that ends, and a text that ends
    expect(prefixesIn('set esv.smtp.host.')).toEqual([]);
    expect(prefixesIn('set esv.smtp.host. Then go on.')).toEqual([]);
    expect(prefixesIn('esv.')).toEqual([]);
  });
});

describe('data of an awkward shape', () => {
  test('data of any depth is read, and a cycle ends', () => {
    let deep = '&{esv.bottom}';
    for (let level = 0; level < 50000; level += 1) deep = { next: deep };
    const loop = { a: 'esv-loop' };
    loop.self = loop;

    expect(idsIn(deep)).toEqual(['esv-bottom']);
    expect(idsIn(loop)).toEqual(['esv-loop']);
  });

  test('only own members are read, and what holds no text names nothing', () => {
    const inherited = Object.create({ secret: 'esv-inherited' });
    inherited.own = 'esv-own';

    expect(idsIn([inherited, 7, null, undefined, true])).toEqual(['esv-own']);
    expect(idsIn(new Array(3))).toEqual([]);
  });
});

const variables = (...entries) =>
  entries.map((entry) =>
    typeof entry === 'string' ? { id: entry, value: 'plain' } : entry
  );
const place = (label, data, more = {}) => ({ label, data, ...more });
const reasonOf = (keeps, id) => keeps.get(id)?.reason;

describe('what is kept', () => {
  test('an ESV that a place uses is kept with the place, and one that none uses is not', () => {
    const keeps = esvKeeps({
      variables: variables('esv-a', 'esv-b'),
      secrets: [],
      places: [place("script 'x'", '&{esv.a}')],
      unread: [],
    });

    expect(keeps.get('esv-a')).toEqual({
      reason: "used by script 'x'",
      doubt: false,
    });
    expect(keeps.has('esv-b')).toBe(false);
  });

  test('a reason names the first place and counts the others once each', () => {
    const keeps = esvKeeps({
      variables: variables('esv-a'),
      secrets: [],
      places: [
        place('one', ['esv-a', 'esv-a']),
        place('two', 'esv.a'),
        place('three', 'esv-a'),
      ],
      unread: [],
    });

    expect(reasonOf(keeps, 'esv-a')).toBe('used by one and 2 more places');
  });

  test('the value of a kept variable keeps what it names, a secret included, at any length', () => {
    const keeps = esvKeeps({
      variables: variables(
        { id: 'esv-a', value: 'https://&{esv.b}/' },
        { id: 'esv-b', value: '&{esv.the.secret}' },
        { id: 'esv-unused', value: '&{esv.also.unused}' },
        'esv-also-unused'
      ),
      secrets: [{ id: 'esv-the-secret' }],
      places: [place('one', 'esv-a')],
      unread: [],
    });

    expect([...keeps.keys()].sort()).toEqual([
      'esv-a',
      'esv-b',
      'esv-the-secret',
    ]);
    expect(reasonOf(keeps, 'esv-b')).toBe(
      "used by the value of environment variable 'esv-a'"
    );
  });

  test('a value that names its own variable keeps nothing and is no second place', () => {
    const facts = {
      variables: variables({ id: 'esv-a', value: '&{esv.a}' }),
      secrets: [],
      unread: [],
    };

    expect(esvKeeps({ ...facts, places: [] }).size).toBe(0);
    expect(
      reasonOf(esvKeeps({ ...facts, places: [place('one', 'esv-a')] }), 'esv-a')
    ).toBe('used by one');
  });

  test('an id is found however it is written', () => {
    const keeps = esvKeeps({
      variables: variables('esv-Mixed'),
      secrets: [],
      places: [place('one', '&{esv.mixed}')],
      unread: [],
    });

    expect([...keeps.keys()]).toEqual(['esv-Mixed']);
  });

  test('a name completed at run time keeps every ESV that starts so, and says it', () => {
    const keeps = esvKeeps({
      variables: variables('esv-kyc-dev', 'esv-kyc-prod', 'esv-other'),
      secrets: [],
      places: [place("script 'x'", "getProperty('esv.kyc.' + env)")],
      unread: [],
    });

    expect([...keeps.keys()].sort()).toEqual(['esv-kyc-dev', 'esv-kyc-prod']);
    expect(reasonOf(keeps, 'esv-kyc-dev')).toBe(
      "used by script 'x', which builds ESV names at run time"
    );
  });

  test('a place that could not be read keeps, on doubt, every ESV that is not known to be used', () => {
    const keeps = esvKeeps({
      variables: variables('esv-used', 'esv-a'),
      secrets: [{ id: 'esv-s' }],
      places: [place('one', 'esv-used')],
      unread: [
        { label: "the services of realm 'alpha'", why: '500' },
        { label: 'the scripts', why: '500' },
      ],
    });

    expect(keeps.get('esv-used').doubt).toBe(false);
    expect(keeps.get('esv-a')).toEqual({
      reason:
        "it may be used by the services of realm 'alpha' or by 1 more of what could not be read",
      doubt: true,
    });
    expect(keeps.get('esv-s').doubt).toBe(true);
  });

  test('a secret store mapping that could not be read keeps the secrets and no variable', () => {
    const keeps = esvKeeps({
      variables: variables('esv-a'),
      secrets: [{ id: 'esv-s' }],
      places: [],
      unread: [{ label: 'the mappings', why: '500', secretsOnly: true }],
    });

    expect([...keeps.keys()]).toEqual(['esv-s']);
    expect(reasonOf(keeps, 'esv-s')).toBe(
      'it may be used by the mappings, which could not be read'
    );
  });
});

describe('what a plan believes is left', () => {
  const standing = ({ emptied = [], stays = [], reset = [] } = {}) => ({
    emptied: new Set(emptied),
    stays: new Set(stays),
    reset: new Set(reset),
  });
  const labels = (places, facts) =>
    placesLeft(places, standing(facts)).map((left) => left.label);
  const script = place('script', 'x', {
    removedBy: [{ step: 'scripts', realm: 'alpha', ids: ['s1'] }],
  });
  const node = place('node', 'x', {
    removedBy: [{ step: 'journeys', realm: 'alpha', ids: ['J1', 'J2'] }],
  });

  test('an object of a step that does not run, or did not delete all it found, is left', () => {
    expect(labels([script])).toEqual(['script']);
    expect(
      labels([script], { emptied: [standingKey('bravo', 'scripts')] })
    ).toEqual(['script']);
  });

  test('an object of a step that deleted all it found is gone, unless the step keeps it', () => {
    const emptied = [standingKey('alpha', 'scripts')];

    expect(labels([script], { emptied })).toEqual([]);
    expect(
      labels([script], { emptied, stays: ['alpha/scripts:s1'] })
    ).toEqual(['script']);
  });

  test('a node stays with any of the journeys that hold it', () => {
    const emptied = ['alpha/journeys'];

    expect(labels([node], { emptied })).toEqual([]);
    expect(
      labels([node], { emptied, stays: ['alpha/journeys:J2'] })
    ).toEqual(['node']);
  });

  test('a settings object that the run resets holds nothing of what it held', () => {
    const email = place('email', 'esv-a', {
      setting: { type: 'email-provider' },
    });

    expect(labels([email])).toEqual(['email']);
    expect(labels([email], { reset: ['/email-provider'] })).toEqual([]);
  });

  test('an object that one of several steps removes is gone', () => {
    const connector = place('connector', 'x', {
      removedBy: [{ step: 'connectors' }, { step: 'apps', realm: 'alpha' }],
    });

    expect(labels([connector], { emptied: ['alpha/apps'] })).toEqual([]);
    expect(labels([connector])).toEqual(['connector']);
  });

  test('a step that removes a part of an object leaves the rest of it', () => {
    const entity = place('entity', { a: 'esv-a', b: 'esv-b' });
    entity.trimmed = () => ({ b: 'esv-b' });

    expect(placesLeft([entity], standing())[0].data).toEqual({ b: 'esv-b' });
  });
});
