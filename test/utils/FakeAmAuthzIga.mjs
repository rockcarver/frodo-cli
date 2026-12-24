/**
 * The authorization policies, and the writes of the IGA workflows, of the fake tenant (`test/utils/FakeAm.mjs`), which imports
 * this file for its effect.
 *
 * It does nothing unless FAKE_AM_AUTHZ_IGA_TENANT holds, as JSON, `{ "authz"?: { "<realm>": { "policySets"?: [], "policies"?: [],
 * "resourceTypes"?: [] } }, "iga"?: true }` (`/` is the root realm; a realm that is not named holds nothing). It then puts itself
 * in front of the request handler of the fake: the fake still records, fails and answers on demand, and what it would answer
 * `404 {}` (nothing serves it) is served here:
 *
 * - `authz`: the lists `policies`, `applications` and `resourcetypes` (`_queryFilter`, also `applicationName eq "<set>"`), a read
 *   of one (`404` if it is not held), a `PUT` of one (a policy that is not held is created, `201`; a set or a type that is not
 *   held is `404`) and `POST ...?_action=create` of a set or a type (`201`; `409` if held). The next read sees what was written;
 * - `iga`: `PUT /iga/governance/workflow/<id>` and `POST /iga/governance/workflow?_action=publish` answer `200` with what was
 *   sent (the reads are the fake's own).
 *
 * How a tenant answers a create, or a write of an object that it does not hold, is modelled here and not recorded.
 */
import http from 'node:http';

const AUTHZ =
  /\/json\/realms\/root((?:\/realms\/[^/]+)*)\/(policies|applications|resourcetypes)(?:\/([^/]*))?$/;
const WORKFLOW = /^\/iga\/governance\/workflow(?:\/([^/]+))?$/;

/** What each collection is called in the world, and what identifies one of its objects. */
const COLLECTIONS = {
  policies: ['policies', '_id'],
  applications: ['policySets', 'name'],
  resourcetypes: ['resourceTypes', 'uuid'],
};

const problem = (code, reason) => [code, { code, reason, message: reason }];

/** The status and the answer of a request of the authorization configuration of a realm, or undefined for another request. */
function authz(world, method, url, body) {
  const match = url.pathname.match(AUTHZ);
  if (!match) return undefined;
  const [, realms, collection, last] = match;
  const realm =
    realms
      .split('/')
      .filter((_part, at) => at > 0 && at % 2 === 0)
      .map(decodeURIComponent)
      .join('/') || '/';
  const [list, key] = COLLECTIONS[collection];
  world[realm] ??= {};
  const objects = (world[realm][list] ??= []);
  const id = last ? decodeURIComponent(last) : '';
  const at = objects.findIndex((object) => object[key] === id);
  const action = url.searchParams.get('_action');
  if (method === 'POST' && action === 'create' && !id) {
    const posted = JSON.parse(body);
    if (objects.some((object) => object[key] === posted[key])) {
      return problem(409, 'Conflict');
    }
    objects.push(posted);
    return [201, posted];
  }
  const filter = url.searchParams.get('_queryFilter');
  if (method === 'GET' && !id && filter) {
    const set = filter.match(/^applicationName eq "(.*)"$/s)?.[1];
    const wanted = set?.replace(/\\(.)/gs, '$1');
    const result = objects.filter(
      (object) => wanted === undefined || object.applicationName === wanted
    );
    return [
      200,
      {
        result,
        resultCount: result.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'EXACT',
        totalPagedResults: result.length,
        remainingPagedResults: -1,
      },
    ];
  }
  if (!id) return undefined;
  if (method === 'PUT') {
    if (at < 0 && collection !== 'policies') return problem(404, 'Not Found');
    const stored = { ...JSON.parse(body), [key]: id };
    if (at < 0) objects.push(stored);
    else objects[at] = stored;
    return [at < 0 ? 201 : 200, stored];
  }
  if (method !== 'GET') return undefined;
  return at < 0 ? problem(404, 'Not Found') : [200, objects[at]];
}

/** The status and the answer of a write of a workflow, or undefined for another request. */
function workflows(method, url, body) {
  const match = url.pathname.match(WORKFLOW);
  if (!match) return undefined;
  const publish =
    method === 'POST' &&
    !match[1] &&
    url.searchParams.get('_action') === 'publish';
  const put = method === 'PUT' && match[1];
  return publish || put ? [200, JSON.parse(body)] : undefined;
}

if (process.env.FAKE_AM_AUTHZ_IGA_TENANT) {
  const tenant = JSON.parse(process.env.FAKE_AM_AUTHZ_IGA_TENANT);
  const createServer = http.createServer.bind(http);
  http.createServer = (listener) =>
    createServer((req, res) => {
      const url = new URL(req.url, 'http://fake');
      if (!AUTHZ.test(url.pathname) && !WORKFLOW.test(url.pathname)) {
        return listener(req, res);
      }
      // what the fake writes is held back until this file has decided whether to answer in its place
      const held = {
        writeHead(status, headers) {
          this.status = status;
          this.headers = headers;
        },
        end(data) {
          this.data = data;
        },
      };
      let body = '';
      // the listeners of the fake are registered first, so its handler has answered when the one below runs
      listener(req, held);
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        let served;
        if (held.status === 404 && held.data === '{}') {
          try {
            served =
              (tenant.authz && authz(tenant.authz, req.method, url, body)) ||
              (tenant.iga && workflows(req.method, url, body));
          } catch (error) {
            // a request that this file cannot serve is an answer, not the end of the fake: the run that sent it shows it
            served = [500, { code: 500, message: String(error) }];
          }
        }
        if (!served) {
          res.writeHead(held.status, held.headers);
          return res.end(held.data);
        }
        res.writeHead(served[0], { 'content-type': 'application/json' });
        res.end(JSON.stringify(served[1]));
      });
    });
}
