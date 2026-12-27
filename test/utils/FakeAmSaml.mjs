/**
 * The SAML side of the fake tenant (`test/utils/FakeAm.mjs`), which imports this file for its effect.
 *
 * It does nothing unless FAKE_AM_SAML_TENANT holds the SAML configuration of the tenant as JSON:
 * `{ "<realm>": { "providers"?: [ { "location": "hosted" | "remote", "entityId": "<id>", "config"?: { ... }, "metadata"?: "<xml>" } ],
 * "circles"?: [ { "_id": "<id>", ... } ] } }` (`/` is the root realm; a realm that is not named holds nothing, and a test that
 * starts the fake passes the variable in its own environment). It then puts itself in front of the request handler of the fake:
 * the fake still records every SAML request and still fails or answers it on demand (FAKE_AM_FAIL_REQUESTS,
 * FAKE_AM_ANSWER_REQUESTS), and what the fake would answer `404 {}` (nothing serves it) is served here:
 *
 * - `GET .../realm-config/saml2?_queryFilter=true` (or `entityId eq '<id>'`): the stubs `{ _id, _rev, entityId, location, roles }`
 *   of the realm, the `_id` being the unpadded base64url of the entity id;
 * - `GET .../saml2/<location>/<_id>`: `{ _id, _rev, entityId, ...config }` (`404` for another location or an id that is not held);
 *   `PUT` to the same path replaces the config (it never creates a provider);
 * - `POST .../saml2/hosted/?_action=create` adds a hosted provider, and `POST .../saml2/remote/?_action=importEntity` adds a
 *   remote one under the `entityID` of its metadata; both answer `400` for an entity id that the realm holds or that is not text;
 * - `GET /saml2/jsp/exportmetadata.jsp?entityid=<id>&realm=<realm>`: the metadata as XML text (`metadata`, else one element with
 *   the entity id; `''` is an answer without a body);
 * - `GET .../federation/circlesoftrust[?_queryFilter=true|/<id>]`, `POST .../circlesoftrust/?_action=create` (`409` for an id
 *   that the realm holds) and `PUT .../circlesoftrust/<id>` (`404` for one it does not hold).
 */
import http from 'node:http';

const PATHS =
  /\/realm-config\/saml2|\/federation\/circlesoftrust|\/saml2\/jsp\/exportmetadata\.jsp/;

const base64url = (text) => Buffer.from(text).toString('base64url');

/** What the fake wrote as its answer, held back until this file has decided whether to answer instead. */
function heldResponse() {
  return {
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(data) {
      this.data = data;
    },
  };
}

/** The store of one realm, made on the first use. */
function realmStore(world, realm) {
  world[realm] ??= {};
  world[realm].providers ??= [];
  world[realm].circles ??= [];
  for (const provider of world[realm].providers) provider.revision ??= 1;
  return world[realm];
}

const stubOf = (provider) => ({
  _id: base64url(provider.entityId),
  _rev: String(provider.revision),
  entityId: provider.entityId,
  location: provider.location,
  roles: ['serviceProvider', 'identityProvider'].filter(
    (role) => provider.config?.[role]
  ),
});

const providerOf = (provider) => ({
  _id: base64url(provider.entityId),
  _rev: String(provider.revision),
  entityId: provider.entityId,
  ...provider.config,
});

const circleOf = (circle) => ({
  _id: circle._id,
  _rev: '1',
  ...circle,
  _type: { _id: 'circlesoftrust', name: 'Circle of Trust', collection: true },
});

const page = (result) => ({
  result,
  resultCount: result.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'EXACT',
  totalPagedResults: result.length,
  remainingPagedResults: -1,
});

const problem = (code, reason, message) => [code, { code, reason, message }];
const NOT_FOUND = problem(404, 'Not Found', 'Not Found');

/** The status and the answer of a request of the circles of trust of a realm; `id` is what follows the collection. */
function circles(store, method, id, search, body) {
  const at = store.circles.findIndex((circle) => circle._id === id);
  if (method === 'GET' && id === '' && search.has('_queryFilter')) {
    return [200, page(store.circles.map(circleOf))];
  }
  if (method === 'POST' && search.get('_action') === 'create') {
    const posted = JSON.parse(body);
    if (store.circles.some((circle) => circle._id === posted._id)) {
      return problem(
        409,
        'Conflict',
        'Unable to save config: Service already exists'
      );
    }
    store.circles.push(posted);
    return [201, circleOf(posted)];
  }
  if (at < 0) return NOT_FOUND;
  if (method === 'PUT') {
    const { _rev, _type, ...circle } = JSON.parse(body);
    store.circles[at] = circle;
    return [200, circleOf(circle)];
  }
  return method === 'GET' ? [200, circleOf(store.circles[at])] : NOT_FOUND;
}

/** The status and the answer of a request of the SAML providers of a realm; `rest` is what follows the collection. */
function providers(store, method, rest, search, body) {
  const [location, id] = rest;
  if (method === 'GET' && !location && search.has('_queryFilter')) {
    const filter = search.get('_queryFilter');
    const wanted = filter.match(/^entityId eq '(.*)'$/s)?.[1];
    const entityId = wanted?.replace(/\\(.)/gs, '$1');
    return [
      200,
      page(
        store.providers
          .filter((held) => wanted === undefined || held.entityId === entityId)
          .map(stubOf)
      ),
    ];
  }
  const action = search.get('_action');
  if (method === 'POST' && (action === 'create' || action === 'importEntity')) {
    const posted = JSON.parse(body);
    const entityId =
      action === 'create'
        ? posted.entityId
        : Buffer.from(posted.standardMetadata, 'base64url')
            .toString('utf8')
            .match(/entityID="([^"]*)"/)?.[1];
    if (
      typeof entityId !== 'string' ||
      store.providers.some((held) => held.entityId === entityId)
    ) {
      return problem(400, 'Bad Request', 'The entity cannot be created.');
    }
    const { _id, _rev, entityId: ignored, ...config } = posted;
    const created = {
      location,
      entityId,
      config: action === 'create' ? config : {},
      revision: 1,
    };
    store.providers.push(created);
    return [
      201,
      action === 'create'
        ? providerOf(created)
        : { importedEntities: [entityId] },
    ];
  }
  const held = store.providers.find(
    (provider) =>
      base64url(provider.entityId) === id && provider.location === location
  );
  if (!held) return NOT_FOUND;
  if (method === 'PUT') {
    const { _id, _rev, entityId, ...config } = JSON.parse(body);
    held.config = config;
    held.revision += 1;
    return [200, providerOf(held)];
  }
  return method === 'GET' ? [200, providerOf(held)] : NOT_FOUND;
}

/** Answers a SAML request from the store: a status and a JSON value, or a status and a text (the metadata). */
function answer(world, req, body) {
  const url = new URL(req.url, 'http://fake');
  if (url.pathname.endsWith('/saml2/jsp/exportmetadata.jsp')) {
    const entityId = url.searchParams.get('entityid');
    const held = realmStore(
      world,
      url.searchParams.get('realm')
    ).providers.find((provider) => provider.entityId === entityId);
    if (!held) return NOT_FOUND;
    return [
      200,
      held.metadata ?? `<EntityDescriptor entityID="${entityId}"/>`,
      'text',
    ];
  }
  const match = url.pathname.match(
    /\/json\/realms\/root((?:\/realms\/[^/]+)*)\/realm-config\/(saml2|federation\/circlesoftrust)\/?(.*)$/
  );
  if (!match) return NOT_FOUND;
  const realm =
    match[1]
      .split('/')
      .filter((_part, at) => at > 0 && at % 2 === 0)
      .map(decodeURIComponent)
      .join('/') || '/';
  const store = realmStore(world, realm);
  const rest = match[3].split('/').map(decodeURIComponent);
  return match[2] === 'saml2'
    ? providers(store, req.method, rest, url.searchParams, body)
    : circles(store, req.method, rest[0], url.searchParams, body);
}

if (process.env.FAKE_AM_SAML_TENANT) {
  const world = JSON.parse(process.env.FAKE_AM_SAML_TENANT);
  const createServer = http.createServer.bind(http);
  http.createServer = (listener) =>
    createServer((req, res) => {
      if (!PATHS.test(req.url)) return listener(req, res);
      const held = heldResponse();
      let body = '';
      // the fake's own listeners are registered first, so its handler has answered when this one runs at the end of the request
      listener(req, held);
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        if (held.status !== 404 || held.data !== '{}') {
          res.writeHead(held.status, held.headers);
          return res.end(held.data);
        }
        let served;
        try {
          served = answer(world, req, body);
        } catch (error) {
          // a request that this file cannot serve is an answer, not the end of the fake: the run that sent it shows it
          served = problem(500, 'Internal Server Error', String(error));
        }
        const [status, value, format] = served;
        res.writeHead(status, {
          'content-type': format === 'text' ? 'text/xml' : 'application/json',
        });
        res.end(format === 'text' ? value : JSON.stringify(value));
      });
    });
}
