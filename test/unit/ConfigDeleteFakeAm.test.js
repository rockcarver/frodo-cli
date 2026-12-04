import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The routes that the fake tenant (test/utils/FakeAm.mjs) serves for
 * `frodo config delete`: the circles of trust with the one rule about what a
 * circle lists, and the workflows of an IGA tenant. The fake is asked over HTTP,
 * as the library asks it, so a test of the command can rely on what these
 * routes do.
 */
const idOf = (entityId) => Buffer.from(entityId).toString('base64url');
const SP = {
  location: 'remote',
  entityId: 'urn:zion:sp',
  config: { serviceProvider: {} },
};
const HOSTED = {
  location: 'hosted',
  entityId: 'urn:zion:hosted',
  config: { serviceProvider: {} },
};
const ALPHA = '/am/json/realms/root/realms/alpha';
const BRAVO = '/am/json/realms/root/realms/bravo';
const ROOT = '/am/json/realms/root';

let fake;
afterEach(() => {
  fake?.stop();
  fake = undefined;
});

const call = async (method, pathname) => {
  const response = await fetch(`http://127.0.0.1:${fake.port}${pathname}`, {
    method,
  });
  return {
    status: response.status,
    body: await response.json().catch(() => undefined),
  };
};
const listed = async (realm) =>
  Object.fromEntries(
    (
      await call(
        'GET',
        `${realm}/realm-config/federation/circlesoftrust?_queryFilter=true`
      )
    ).body.result.map((circle) => [circle._id, circle.trustedProviders])
  );

describe('the circles of trust of the fake tenant', () => {
  const start = (options = {}) =>
    startFakeAm({
      samlProviders: [SP, HOSTED],
      circlesOfTrust: {
        alpha: [
          {
            _id: 'both',
            trustedProviders: ['urn:zion:sp|saml2', 'urn:zion:hosted|saml2'],
          },
          { _id: 'only-sp', trustedProviders: ['urn:zion:sp|saml2'] },
          { _id: 'dangling', trustedProviders: ['urn:other|saml2'] },
        ],
        bravo: [{ _id: 'in-bravo', trustedProviders: ['urn:zion:sp|saml2'] }],
        '/': [{ _id: 'in-root', trustedProviders: ['urn:zion:sp|saml2'] }],
      },
      ...options,
    });

  test('lists the circles of a realm with what they list, and answers 404 for a circle that it does not hold', async () => {
    fake = await start();

    expect(await listed(ALPHA)).toEqual({
      both: ['urn:zion:sp|saml2', 'urn:zion:hosted|saml2'],
      'only-sp': ['urn:zion:sp|saml2'],
      dangling: ['urn:other|saml2'],
    });
    expect(
      (await call('GET', `${ALPHA}/realm-config/federation/circlesoftrust/x`))
        .status
    ).toBe(404);
  });

  test('a delete of a provider removes it from the circles of the realm of the request and from no other realm', async () => {
    fake = await start();

    const deleted = await call(
      'DELETE',
      `${ALPHA}/realm-config/saml2/remote/${idOf('urn:zion:sp')}`
    );

    expect(deleted.status).toBe(200);
    expect(await listed(ALPHA)).toEqual({
      both: ['urn:zion:hosted|saml2'],
      'only-sp': [],
      dangling: ['urn:other|saml2'],
    });
    // the other realms keep what they list: the rule is the realm of the request
    expect(await listed(BRAVO)).toEqual({ 'in-bravo': ['urn:zion:sp|saml2'] });
    expect(await listed(ROOT)).toEqual({ 'in-root': ['urn:zion:sp|saml2'] });
  });

  test('a delete in the root realm removes it from the circles of the root realm', async () => {
    fake = await start();

    await call(
      'DELETE',
      `${ROOT}/realm-config/saml2/remote/${idOf('urn:zion:sp')}`
    );

    expect(await listed(ROOT)).toEqual({ 'in-root': [] });
    expect((await listed(ALPHA)).both).toContain('urn:zion:sp|saml2');
  });

  test('a delete of a provider that fails leaves the entry in the circles that list it', async () => {
    fake = await start({
      failRequests: [{ method: 'DELETE', path: '/realm-config/saml2/hosted/' }],
    });

    const failed = await call(
      'DELETE',
      `${ALPHA}/realm-config/saml2/hosted/${idOf('urn:zion:hosted')}`
    );

    expect(failed.status).toBe(500);
    expect((await listed(ALPHA)).both).toEqual([
      'urn:zion:sp|saml2',
      'urn:zion:hosted|saml2',
    ]);
  });

  test('has no rule about what a delete may take: a circle that lists a provider that is still there is deleted, and a provider that a circle lists is deleted', async () => {
    fake = await start();

    const circle = await call(
      'DELETE',
      `${ALPHA}/realm-config/federation/circlesoftrust/both`
    );
    const provider = await call(
      'DELETE',
      `${ALPHA}/realm-config/saml2/hosted/${idOf('urn:zion:hosted')}`
    );

    expect(circle.status).toBe(200);
    expect(provider.status).toBe(200);
    expect(Object.keys(await listed(ALPHA))).toEqual(['only-sp', 'dangling']);
    expect(
      (
        await call(
          'DELETE',
          `${ALPHA}/realm-config/federation/circlesoftrust/both`
        )
      ).status
    ).toBe(404);
  });

  test('an entry that names a provider that the realm does not hold stays as it is', async () => {
    fake = await start();

    await call(
      'DELETE',
      `${ALPHA}/realm-config/saml2/remote/${idOf('urn:zion:sp')}`
    );

    expect((await listed(ALPHA)).dangling).toEqual(['urn:other|saml2']);
  });
});

describe('the workflows of an IGA tenant of the fake', () => {
  const HOST = '';
  const scopes = () => call('GET', `${HOST}/environment/scopes/service-accounts`);
  const workflows = () =>
    call(
      'GET',
      `${HOST}/iga/governance/workflow?_queryString=&_pageSize=10000&_pagedResultsOffset=0`
    );

  test('serves the governance scope, the workflows as one page, and no request form assignment', async () => {
    fake = await startFakeAm({
      igaWorkflows: [
        { id: 'wf-a', status: 'draft', mutable: true },
        { id: 'sys-1', status: 'published', mutable: false },
      ],
    });

    expect((await scopes()).body.map(({ scope }) => scope)).toEqual([
      'fr:iga:*',
    ]);
    const page = (await workflows()).body;
    expect(page.resultCount).toBe(2);
    expect(page.totalCount).toBe(2);
    expect(page.result.map(({ id }) => id)).toEqual(['wf-a', 'sys-1']);
    expect(
      (
        await call(
          'GET',
          `${HOST}/iga/governance/requestFormAssignments?_queryFilter=true`
        )
      ).body.result
    ).toEqual([]);
  });

  test('deletes one version at a time, and answers 404 for a version that it does not hold', async () => {
    fake = await startFakeAm({
      igaWorkflows: [
        { id: 'wf-a', status: 'draft' },
        { id: 'wf-a', status: 'published' },
      ],
    });

    expect(
      (await call('DELETE', `${HOST}/iga/governance/workflow/wf-a/draft`)).status
    ).toBe(200);
    expect((await workflows()).body.result).toEqual([
      { id: 'wf-a', status: 'published' },
    ]);
    expect(
      (await call('DELETE', `${HOST}/iga/governance/workflow/wf-a/draft`)).status
    ).toBe(404);
    expect(
      (await call('DELETE', `${HOST}/iga/governance/workflow/zz/published`))
        .status
    ).toBe(404);
  });

  test('without the option the tenant has no IGA: none of these routes is answered', async () => {
    fake = await startFakeAm({});

    expect((await scopes()).status).toBe(404);
    expect((await workflows()).status).toBe(404);
  });
});
