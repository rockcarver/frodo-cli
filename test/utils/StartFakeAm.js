import cp from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const fakeAmPath = fileURLToPath(new URL('./FakeAm.mjs', import.meta.url));

/**
 * Starts test/utils/FakeAm.mjs as a SEPARATE process (a terminal driver that
 * blocks this process's event loop could not be answered by an in-process
 * server) and resolves once it is listening.
 *
 * @param {object} [options]
 * @param {string} [options.recordPath] file the fake appends one JSON line per request to
 * @param {string} [options.journey] `password` for plain login, `service-account` for bearer login (default: the MFA journey)
 * @param {string} [options.grantError] makes the service-account journey refuse other token requests with `invalid_grant` and this description
 * @param {{ issuer?: string, allowedSubjects: string[] }} [options.issuer] what every trusted JWT issuer read answers with
 * @param {object[]} [options.trustedIssuers] OAuth2 trusted JWT issuers (plain shape, `null` for a setting that is not set) the realm-config/agents/TrustedJwtIssuer collection serves, stores and deletes; an empty array is a realm without issuers (default: only what `issuer` answers)
 * @param {Record<string, Record<string, object[]>>} [options.agents] the agents and OAuth2 clients of each realm, as `{ <realm>: { <AgentType>: [ { _id, ...properties } ] } }` (`/` is the root realm), which the fake serves as AM does (the agent type list, the list of a type, a read of one object with every property wrapped in `{ inherited, value }`) and keeps, a `PUT` stores one and a `DELETE` removes one (`404` for a missing id) (default: those routes answer 404, or as `oauth2Clients` does)
 * @param {object[]} [options.aiAgents] AI agents (`_id`, `_type`, settings sections) the realm-config/agents/AIAgent collection serves, stores and deletes; an empty array is a realm without AI agents (default: it answers 404). AM calls only, so log in with `-m classic`
 * @param {{ id: string, status: 'draft' | 'published', mutable?: boolean }[]} [options.igaWorkflows] the Identity Governance workflows of the tenant (one object for the draft and one for the published version of an id; `mutable` is true unless it says false), which makes the tenant an IGA tenant: it serves the governance scope for a service account login, the workflows and the delete of one version, and keeps them in memory (default: no IGA, none of these routes is answered)
 * @param {Record<string, { policies?: object[], policySets?: object[], resourceTypes?: object[] }>} [options.authz] the authorization configuration of each realm (`/` is the root realm): the policies (`_id`, `applicationName`, `resourceTypeUuid`), the policy sets (`name`, `resourceTypeUuids`) and the resource types (`uuid`, `name`), which the fake serves as AM does and keeps in memory; a `DELETE` removes one and answers it (`404` for one it does not hold), and the fake keeps no rule about which object a delete may take (default: the routes answer as any other that nothing serves does)
 * @param {number} [options.sessionTtlSeconds] lifetime of the session of a plain login, from the moment it is looked up (default: it expires in 2099)
 * @param {'refuse' | 'hang'} [options.logout] makes the logout call fail with `400` (`refuse`) or never answer (`hang`); default: it succeeds
 * @param {'refuse'} [options.login] makes every login fail with `401 Login failure` once the credentials are posted; default: it succeeds
 * @param {number} [options.loginDelayMs] holds every authenticate answer for this many milliseconds (default: no delay)
 * @param {number} [options.usersCap] stops the AM users endpoint (not IDM) at this many results, in the list and in the count
 * @param {string[]} [options.oauth2Clients] client ids the OAuth2 client list of the realm answers with (default: it answers 404)
 * @param {string[]} [options.oauthCimdProfiles] ids of the CIMD profiles every realm holds; the realms then offer the agent type CIMDProfile, an empty array is none (default: the type is not offered, its type list answers 404)
 * @param {string[]} [options.oauthIssuers] ids of the OAuth2 trusted JWT issuers every realm holds; an empty array is none (default: the routes answer 404)
 * @param {string[]} [options.scripts] script names the script list of the realm answers with (default: it answers 404)
 * @param {(string | { name: string, language?: string, context?: string, default?: boolean, _id?: string, text?: string })[] | Record<string, (string | object)[]>} [options.scriptStore] scripts (a name, or an object with `language`, `context`, `default`, `_id`, the plain `text` and any other member) that the fake serves as a store a delete or a PUT changes: the list, the lookup by name (which matches either case), `GET`, `PUT` and `DELETE .../scripts/<id>`; an object holds the scripts of each realm by its name (default: only `scripts` answers)
 * @param {string[]} [options.secrets] ids the list of environment secrets answers with (a cloud tenant; default: it answers 404)
 * @param {{ _id: string, description?: string, encoding?: string, useInPlaceholders?: boolean, activeVersion?: string, loadedVersion?: string, loaded?: boolean, lastChangeDate?: string, versions: { version: string, status: string, loaded?: boolean, valueBase64?: string }[] }[]} [options.esvSecrets] the environment secrets of a Cloud tenant as it holds them (the versions newest first), which the fake serves as a store that the writes change: the list, a read of one, the versions (never a value), a `PUT` of a new secret, the create of a version and the delete of a version or of a secret; the request log holds every body; it wins over `secrets` (default: `secrets` answers, or the routes answer 404)
 * @param {string[]} [options.variables] ids the list of environment variables answers with, and a delete removes (a cloud tenant; an empty array is none; default: the routes answer 404)
 * @param {{ _id: string, description?: string, expressionType?: string, valueBase64?: string, loaded?: boolean, lastChangedBy?: string, lastChangeDate?: string }[]} [options.variableStore] the environment variables of a Cloud tenant as it holds them, which the fake serves as a store that a `PUT` changes: the list, a read of one (`404` for an id it does not hold) and a `PUT` (it answers `200` with the variable and `loaded: false`; the `expressionType` is taken on create only); the request log holds every body; it wins over `variables` (default: `variables` answers, or the routes answer 404)
 * @param {string[]} [options.serviceAccounts] ids of the service accounts a cloud tenant answers a read of `/openidm/managed/svcacct/<id>` for, which saving a connection profile with a service account asks for (default: every such read answers 404)
 * @param {string[]} [options.services] ids the list of AM services (realm and global) answers with (default: it answers 404)
 * @param {{ realms: Record<string, { _id: string, body?: object, nextDescendents?: { _id: string, _type: { _id: string } }[] }[]>, global?: { _id: string, singleton?: boolean, nextDescendents?: object[] }[], unavailable?: string[] }} [options.realmServices] the AM services of each realm (`/` is the root realm) and the global ones, as a store that a delete changes: the list, one service, its next descendents, and the delete of a next descendent and of a service; the ids in `unavailable` answer the read of their next descendents with the Cloud `403`; a realm that is not named answers `404` (default: the routes answer as they do with `services`)
 * @param {{ stores: { _id: string, type: string }[], mappings?: Record<string, { secretId: string, aliases?: string[] }[]> }} [options.secretStores] the secret stores of the realm and their mappings (default: they answer 404)
 * @param {Record<string, object>} [options.authnSettings] the authentication settings of each realm (`/` is the root realm), as `{ <realm>: { ...settings } }`, which the fake serves as `GET .../realm-config/authentication`, replaces on a `PUT` and answers with that body; a realm that is not named answers `404`; the request log holds the body of every write (default: the route answers as it did)
 * @param {Record<string, { trees?: object[], nodes?: object[] }>} [options.journeyStore] the journeys of each realm (`/` is the root realm, a sub-realm is `path:<parent>/<child>`), as `{ <realm>: { trees: [tree skeleton], nodes: [node skeleton] } }`, which the fake serves as AM does (the list of the trees, one tree, one node by its type and id; `404` for what it does not hold) and keeps, a `PUT` of a tree or a node stores the body; a `DELETE` is not served; a realm that is not named answers as without the option (default: the routes answer as they do without it)
 * @param {string[]} [options.trees] journey names the journey list of the realm answers with; an empty array is a realm without journeys (default: it answers 404)
 * @param {object[]} [options.users] managed users the fake serves under /openidm/managed/ (`_id`, `userName`, `givenName`, `sn`, `mail`)
 * @param {string[]} [options.managedTypes] managed object type names the fake's config entity answers with (for catalog enrichment)
 * @param {string[]} [options.realms] realm names the realm list answers with (default: it answers 404)
 * @param {{method: string, path: string, nth?: number, echo?: {text: string, padding?: number}}[]} [options.failRequests] requests that answer with HTTP 500 (path is a URL fragment); `nth` makes only the n-th matching request fail (without it every matching request fails); `echo` adds a `detail.echo` of that text, `@PADDING@` in it replaced by `padding` characters
 * @param {boolean} [options.acceptWrites] answers every `PUT`, `POST` and `PATCH` that no route serves with `200` and the body it was sent, so a command that pushes many configurations runs through on a tenant that holds none of them (default: they answer 404); a read that nothing serves still answers 404, so combine it with `emptyCollections` for the lists
 * @param {{method: string, path: string, status?: number, body?: unknown, text?: string, headers?: Record<string, string>, nth?: number}[]} [options.answerRequests] requests (path is a URL fragment) that are answered with the `status` (default 200) and the JSON value `body` (`null` and `[]` included) or the raw `text` (`''` is an answer with no body, `headers` adds response headers to it) instead of what the fake serves; `nth` makes only the n-th matching request get it; `failRequests` is checked first (default: none)
 * @param {object[]} [options.logApiKeys] keys returned by the log API key list
 * @param {{ source: string, timestamp: string, payload: object }[]} [options.logEvents] log events the Log API tail serves (`GET /monitoring/logs/tail`): the first call gets the events of the sources it names, later calls none (default: the route answers 404)
 * @param {string[]} [options.agentTypes] ids the agent type list of the realm answers with; an empty array is a realm that offers no type (default: it answers 404)
 * @param {object[]} [options.cimdProfiles] CIMD profiles in the plain shape the fake serves, stores and deletes (default: the type's endpoints answer 404)
 * @param {boolean} [options.cimdCompleteOnCreate] makes a create of a CIMD profile answer with it completed by defaults, as the server does, while an update stores exactly what it is sent
 * @param {object[]} [options.features] IDM features the registry serves (`_id`, `installedVersion`, `availableVersions`, `validate`: the body the validate action answers with), reads and validate only (default: the registry answers 404)
 * @param {{ managed?: object, 'repo.ds'?: object }} [options.idmConfig] the IDM configuration `config/managed` and `config/repo.ds` answer with on a read; a write to them answers 500, unless `idmConfigWrites` is set (default: they answer 404)
 * @param {boolean} [options.idmConfigWrites] a `PUT` of `config/managed` or `config/repo.ds` replaces what `idmConfig` holds and answers with its body
 * @param {object} [options.cookieDomains] the cookie domains of a Cloud tenant (`{ domains: [...] }`), which the fake serves as `GET /environment/cookie-domains`, replaces with the body of a `PUT` to it and answers with that body; the request log holds the body (default: the route answers 404, and a write only with `acceptWrites`)
 * @param {{ enforced?: object, 'report-only'?: object }} [options.contentSecurityPolicy] the content security policies of a Cloud tenant (each a JSON object), which the fake serves as `GET /environment/content-security-policy/enforced` and `.../report-only` (a policy that the object does not hold answers 404), replaces with the body of a `PUT` to the same path (a `PUT` creates a policy that is not held yet, so `{}` is a tenant that holds none and takes both writes) and answers with that body; the request log holds the body (default: the routes answer 404)
 * @param {string[]} [options.recordHeaders] names of request headers (`content-type`, `accept-api-version`, `if-match`, ...) whose values the request log adds to each line as `headers`, for the requests that carried them (default: the lines hold `method`, `url` and `body` only)
 * @param {Record<string, object>} [options.idmEntities] IDM configuration objects by config id (`sync`, `provisioner.openicf/xyz`, ...) the fake serves on a read, replaces on a write (`_id` taken from the URL) and removes on a delete (it answers the object, `404` for an id it does not hold), and lists as IDM does (`GET /openidm/config?_queryFilter=true` or `_id sw '<prefix>'`, a string prefix that is case sensitive, with an exact total and `_fields` for top-level fields; any other filter answers 400); the request log holds every body (default: they answer 404)
 * @param {boolean} [options.managedObjectsStore] also serves one object of a type of `managedObjects` as a store: `GET /openidm/managed/<type>/<id>` (`404` for one that is not held) and a `PUT` of it, which replaces or creates (`412` when `If-None-Match: *` names one that is held), and lets the list take the filter `name eq '<name>'` (default: those requests are answered by the routes after it)
 * @param {Record<string, Record<string, object>>} [options.idmSchemaProperties] the relationship properties of the managed types, as `{ <type>: { <property>: <definition> } }`, which the fake serves as `GET /openidm/schema/managed/<type>/properties/<property>` and stores as `PUT` (the body replaces the definition; a type and a property that are not there are created; a request without `accept-api-version: resource=2.0` answers 400); `{}` is a tenant that holds none, and without the option the route answers 404, as an IDM below 7.5 does; a write that must fail is one of `failRequests` (default: 404)
 * @param {Record<string, object[]>} [options.managedObjects] managed objects by type name (`alpha_application`, the application records of realm alpha), as `{ <type>: [objects] }`, which the fake serves as `GET /openidm/managed/<type>?_queryFilter=true` with `_pageSize`, `_pagedResultsCookie` (the next offset, `null` on the last page) and `_fields` (the objects reduced to `_id`, `_rev` and those fields; every object is answered with a `_rev`, its own or a hash of its content); any other filter, a page size or a cookie that is not a number answers 400; a read of one object and every write are not served, and a type that is not in the object is answered by the routes after it (the users, then 404) (default: they answer as they do without the option)
 * @param {Record<string, Record<string, string>>} [options.journeys] journeys the fake serves, reads and deletes, as `{ <journey>: { <node id>: <node type> } }` (default: the routes answer 404)
 * @param {{ location: 'hosted' | 'remote', entityId: string, config: object }[]} [options.samlProviders] SAML entity providers served as AM serves them: stubs with the location, reads without a location, a PUT that replaces the config; a path with a wrong location answers 404 (default: the routes answer as they do without the option)
 * @param {boolean} [options.enforceJourneyReferences] makes the delete of a journey answer 400 while an OAuth2 client of `agents` or a SAML provider of `samlProviders` still names it, as Access Management refuses it (default: the delete goes through)
 * @param {boolean} [options.journeyNodeReads] a `GET` of a node of `journeys` by id answers its type (a scripted node with no script), as an export of a journey reads it (default: 404, a tenant whose journeys name nodes that it does not have)
 * @param {Record<string, string>} [options.nodes] nodes that no journey holds (orphaned nodes), as `{ <node id>: <node type> }`, served by node type together with the nodes of `journeys`, and removed by a delete of the node (default: none)
 * @param {string} [options.accessToken] the `access_token` that the service-account journey answers a token request with (default: `fake-service-account-token`)
 * @param {string} [options.sessionToken] the `tokenId` that a plain login ends with (default: `fake-token`)
 * @param {string} [options.tokenScope] the `scope` that the service-account journey answers a token request with, so that the library refuses a request that needs another, as it does with a real token (default: none, and every request is sent)
 * @param {boolean} [options.emptyCollections] answers every collection query the fake has no route for as an empty collection (`GET` with a `_queryFilter`, `POST` with `_action=nextdescendents`: `200` with no result), so a command that reads many kinds of configuration runs through on an empty tenant (default: they answer 404)
 * @param {{ init?: object, apply?: object, abort?: object, states?: object[], info?: object, features?: object[], accountScopes?: string[] }} [options.directConfiguration] makes the fake serve the direct configuration session of a Cloud tenant (init, apply, abort and state, and the service account scopes a login reads): `init`, `apply` and `abort` are what those calls answer (default the status `SESSION_INITIALISING`, `SESSION_APPLYING` and `SESSION_ABORTING`), `states` what the state reads answer one after the other, the last one again after that (default the status `NO_SESSION`), `info` what `GET /environment/info` answers and `features` the entries of `GET /environment/feature` (default: both answer 404), `accountScopes` the scopes of the service account, which makes the token request refuse what the account lacks as the platform does; the request log shows every call (default: the session API answers 404)
 * @param {{ lock?: { result: string, promotionId?: string }, lockId?: string, lockRequest?: 'refuse' | 'refuse-but-lock' | 'conflict', foreignLockId?: string, lockPolls?: number, unlockPolls?: number, onLockRead?: Record<string, { result: string, promotionId?: string }>, unlockRequest?: 'refuse', status?: object | object[], promote?: object[], rollback?: object[] }} [options.promotion] makes the fake serve the environment promotion API of a Cloud tenant as a small state machine (the lock, the promotion status, the promote and rollback requests, and the service account scopes a login reads): the lock before the first request, the id a lock request gets, requests that are refused or that conflict with a lock of somebody else, state polls that answer `locking` or `unlocking` first (they wait for real), a hook that changes the lock just before the n-th state read, the status before any request (one answer, or a list with one per read), and one scripted run (`{ request: 'refuse' }` or `{ statuses: [...] }`) per promote and per rollback request; the request log shows every call and its body (default: the API answers 404). See the header of FakeAm.mjs for the details
 * @param {{ otlp?: object[], splunk?: object[] }} [options.telemetry] the log exporters of a Cloud tenant by category (each `{ id, ...settings }`), which the fake serves as `GET /environment/telemetry` and changes: `DELETE /environment/telemetry/<category>/<id>` removes one and answers it, `404` for one it does not hold; `PUT /environment/telemetry/<category>/<id>` replaces the exporter of that id or adds it and answers it, `404` for a category that the object does not hold (default: the routes answer as any other that nothing serves does)
 * @param {number} [options.telemetryLimit] how many exporters the tenant holds at most, in all categories: a `PUT` of an exporter that it does not hold yet, when it holds that many, answers `409` with the message `maximum number of exporters reached` (default: no limit)
 * @param {{ _id: string, name?: string, description?: string, privileges?: object[] }[]} [options.internalRoles] the internal roles of IDM, which the fake serves as `GET /openidm/internal/role?_queryFilter=true` in IDM's page shape (`_pageSize`, `_pagedResultsCookie`, `_fields`; every role with a `_rev`) and changes: `DELETE /openidm/internal/role/<id>` removes one and answers it, `404` for one it does not hold, and `PUT /openidm/internal/role/<id>` replaces one or creates it (`_id` taken from the URL; the request log holds every body); the built-in roles are served and deleted like the others, so the request log shows exactly what a command sent (default: the routes answer as any other that nothing serves does)
 * @param {Record<string, { _id: string, trustedProviders?: string[], status?: string }[]>} [options.circlesOfTrust] the SAML circles of trust of each realm (`/` is the root realm), as `{ <realm>: [circle] }`, which the fake serves as `GET .../realm-config/federation/circlesoftrust?_queryFilter=true` (every circle with a `_rev` and its `_type`) and `GET .../circlesoftrust/<id>`, and changes: `DELETE .../circlesoftrust/<id>` removes one and answers it with `200`, `404` for one the realm does not hold; a circle is deleted whatever providers it lists, and the SAML entity providers are not touched, so the request log shows exactly what a command sent; a `DELETE` of a SAML provider (`options.samlProviders`) removes its entry from the circles of the realm of the request, so that a circle lists what a run could not delete (default: the routes answer as any other that nothing serves does)
 * @param {boolean} [options.cimdRootDenied] makes the root realm answer the type list and the profiles with the Cloud `403` "This operation is not available in PingOne Advanced Identity Cloud."
 * @returns {Promise<{ port: number, stop: () => void }>}
 */
export async function startFakeAm({
  recordPath,
  journey,
  realms,
  grantError,
  issuer,
  trustedIssuers,
  aiAgents,
  igaWorkflows,
  authz,
  agents,
  users,
  managedTypes,
  oauth2Clients,
  oauthCimdProfiles,
  oauthIssuers,
  scripts,
  scriptStore,
  secrets,
  esvSecrets,
  variables,
  variableStore,
  serviceAccounts,
  services,
  realmServices,
  secretStores,
  authnSettings,
  trees,
  journeyStore,
  usersCap,
  sessionTtlSeconds,
  logout,
  login,
  loginDelayMs,
  failRequests,
  answerRequests,
  logApiKeys,
  logEvents,
  agentTypes,
  cimdProfiles,
  cimdCompleteOnCreate,
  cimdRootDenied,
  features,
  idmConfig,
  idmConfigWrites,
  idmEntities,
  cookieDomains,
  telemetry,
  telemetryLimit,
  contentSecurityPolicy,
  internalRoles,
  circlesOfTrust,
  recordHeaders,
  idmSchemaProperties,
  managedObjects,
  managedObjectsStore,
  emptyCollections,
  acceptWrites,
  journeys,
  enforceJourneyReferences,
  journeyNodeReads,
  nodes,
  samlProviders,
  accessToken,
  sessionToken,
  tokenScope,
  directConfiguration,
  promotion,
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-am-'));
  const written = (name, data) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const child = cp.spawn(process.execPath, [fakeAmPath], {
    env: {
      ...process.env,
      ...(recordPath ? { FAKE_AM_RECORD: recordPath } : {}),
      ...(journey ? { FAKE_AM_JOURNEY: journey } : {}),
      ...(realms ? { FAKE_AM_REALMS: realms.join(',') } : {}),
      ...(grantError ? { FAKE_AM_GRANT_ERROR: grantError } : {}),
      ...(issuer
        ? { FAKE_AM_ISSUER_FILE: written('issuer.json', issuer) }
        : {}),
      ...(trustedIssuers
        ? {
            FAKE_AM_TRUSTED_ISSUERS_FILE: written(
              'trusted-issuers.json',
              trustedIssuers
            ),
          }
        : {}),
      ...(aiAgents
        ? { FAKE_AM_AI_AGENTS_FILE: written('ai-agents.json', aiAgents) }
        : {}),
      ...(igaWorkflows
        ? {
            FAKE_AM_IGA_WORKFLOWS_FILE: written(
              'iga-workflows.json',
              igaWorkflows
            ),
          }
        : {}),
      ...(authz ? { FAKE_AM_AUTHZ_FILE: written('authz.json', authz) } : {}),
      ...(agents
        ? { FAKE_AM_AGENTS_FILE: written('agents.json', agents) }
        : {}),
      ...(users ? { FAKE_AM_USERS_FILE: written('users.json', users) } : {}),
      ...(managedTypes
        ? { FAKE_AM_MANAGED_TYPES: managedTypes.join(',') }
        : {}),
      ...(oauth2Clients
        ? { FAKE_AM_OAUTH2_CLIENTS: oauth2Clients.join(',') }
        : {}),
      ...(oauthCimdProfiles
        ? { FAKE_AM_OAUTH_CIMD_PROFILES: oauthCimdProfiles.join(',') }
        : {}),
      ...(oauthIssuers
        ? { FAKE_AM_OAUTH_ISSUERS: oauthIssuers.join(',') }
        : {}),
      ...(scripts ? { FAKE_AM_SCRIPTS: scripts.join(',') } : {}),
      ...(scriptStore
        ? { FAKE_AM_SCRIPTS_FILE: written('script-store.json', scriptStore) }
        : {}),
      ...(secrets ? { FAKE_AM_SECRETS: secrets.join(',') } : {}),
      ...(esvSecrets
        ? { FAKE_AM_ESV_SECRETS_FILE: written('esv-secrets.json', esvSecrets) }
        : {}),
      ...(variables ? { FAKE_AM_VARIABLES: variables.join(',') } : {}),
      ...(variableStore
        ? {
            FAKE_AM_VARIABLES_FILE: written('variable-store.json', variableStore),
          }
        : {}),
      ...(services ? { FAKE_AM_SERVICES: services.join(',') } : {}),
      ...(realmServices
        ? {
            FAKE_AM_SERVICES_FILE: written(
              'realm-services.json',
              realmServices
            ),
          }
        : {}),
      ...(serviceAccounts
        ? { FAKE_AM_SERVICE_ACCOUNTS: serviceAccounts.join(',') }
        : {}),
      ...(secretStores
        ? {
            FAKE_AM_SECRET_STORES_FILE: written(
              'secret-stores.json',
              secretStores
            ),
          }
        : {}),
      ...(authnSettings
        ? {
            FAKE_AM_AUTHN_SETTINGS_FILE: written(
              'authn-settings.json',
              authnSettings
            ),
          }
        : {}),
      ...(trees ? { FAKE_AM_TREES: trees.join(',') } : {}),
      ...(journeyStore
        ? {
            FAKE_AM_JOURNEY_STORE_FILE: written(
              'journey-store.json',
              journeyStore
            ),
          }
        : {}),
      ...(usersCap ? { FAKE_AM_USERS_CAP: String(usersCap) } : {}),
      ...(sessionTtlSeconds
        ? { FAKE_AM_SESSION_TTL_SECONDS: String(sessionTtlSeconds) }
        : {}),
      ...(logout ? { FAKE_AM_LOGOUT: logout } : {}),
      ...(login ? { FAKE_AM_LOGIN: login } : {}),
      ...(loginDelayMs ? { FAKE_AM_LOGIN_DELAY_MS: String(loginDelayMs) } : {}),
      ...(failRequests
        ? { FAKE_AM_FAIL_REQUESTS: JSON.stringify(failRequests) }
        : {}),
      ...(answerRequests
        ? { FAKE_AM_ANSWER_REQUESTS: JSON.stringify(answerRequests) }
        : {}),
      ...(logApiKeys
        ? { FAKE_AM_LOG_API_KEYS_FILE: written('log-keys.json', logApiKeys) }
        : {}),
      ...(logEvents
        ? { FAKE_AM_LOG_EVENTS_FILE: written('log-events.json', logEvents) }
        : {}),
      ...(agentTypes ? { FAKE_AM_AGENT_TYPES: agentTypes.join(',') } : {}),
      ...(cimdProfiles
        ? {
            FAKE_AM_CIMD_PROFILES_FILE: written(
              'cimd-profiles.json',
              cimdProfiles
            ),
          }
        : {}),
      ...(cimdCompleteOnCreate ? { FAKE_AM_CIMD_COMPLETE_ON_CREATE: '1' } : {}),
      ...(promotion
        ? {
            FAKE_AM_PROMOTION_FILE: written('promotion.json', promotion),
          }
        : {}),
      ...(cimdRootDenied ? { FAKE_AM_CIMD_ROOT_DENIED: '1' } : {}),
      ...(features
        ? { FAKE_AM_FEATURES_FILE: written('features.json', features) }
        : {}),
      ...(idmConfig
        ? { FAKE_AM_IDM_CONFIG_FILE: written('idm-config.json', idmConfig) }
        : {}),
      ...(idmEntities
        ? {
            FAKE_AM_IDM_ENTITIES_FILE: written(
              'idm-entities.json',
              idmEntities
            ),
          }
        : {}),
      ...(cookieDomains !== undefined
        ? {
            FAKE_AM_COOKIE_DOMAINS_FILE: written(
              'cookie-domains.json',
              cookieDomains
            ),
          }
        : {}),
      ...(telemetry
        ? { FAKE_AM_TELEMETRY_FILE: written('telemetry.json', telemetry) }
        : {}),
      ...(telemetryLimit
        ? { FAKE_AM_TELEMETRY_LIMIT: String(telemetryLimit) }
        : {}),
      ...(contentSecurityPolicy
        ? {
            FAKE_AM_CSP_FILE: written(
              'content-security-policy.json',
              contentSecurityPolicy
            ),
          }
        : {}),
      ...(internalRoles
        ? {
            FAKE_AM_INTERNAL_ROLES_FILE: written(
              'internal-roles.json',
              internalRoles
            ),
          }
        : {}),
      ...(circlesOfTrust
        ? {
            FAKE_AM_CIRCLES_OF_TRUST_FILE: written(
              'circles-of-trust.json',
              circlesOfTrust
            ),
          }
        : {}),
      ...(recordHeaders && recordHeaders.length > 0
        ? { FAKE_AM_RECORD_HEADERS: recordHeaders.join(',') }
        : {}),
      ...(idmSchemaProperties
        ? {
            FAKE_AM_IDM_SCHEMA_PROPERTIES_FILE: written(
              'idm-schema-properties.json',
              idmSchemaProperties
            ),
          }
        : {}),
      ...(managedObjects
        ? {
            FAKE_AM_MANAGED_OBJECTS_FILE: written(
              'managed-objects.json',
              managedObjects
            ),
          }
        : {}),
      ...(managedObjectsStore ? { FAKE_AM_MANAGED_OBJECTS_STORE: '1' } : {}),
      ...(emptyCollections ? { FAKE_AM_EMPTY_COLLECTIONS: '1' } : {}),
      ...(acceptWrites ? { FAKE_AM_ACCEPT_WRITES: '1' } : {}),
      ...(idmConfigWrites ? { FAKE_AM_IDM_CONFIG_WRITES: '1' } : {}),
      ...(nodes ? { FAKE_AM_NODES_FILE: written('nodes.json', nodes) } : {}),
      ...(samlProviders
        ? { FAKE_AM_SAML_FILE: written('saml.json', samlProviders) }
        : {}),
      ...(journeys
        ? { FAKE_AM_JOURNEYS_FILE: written('journeys.json', journeys) }
        : {}),
      ...(enforceJourneyReferences
        ? { FAKE_AM_ENFORCE_JOURNEY_REFERENCES: '1' }
        : {}),
      ...(journeyNodeReads ? { FAKE_AM_JOURNEY_NODE_READS: '1' } : {}),
      ...(accessToken ? { FAKE_AM_ACCESS_TOKEN: accessToken } : {}),
      ...(sessionToken ? { FAKE_AM_SESSION_TOKEN: sessionToken } : {}),
      ...(tokenScope ? { FAKE_AM_TOKEN_SCOPE: tokenScope } : {}),
      ...(directConfiguration
        ? {
            FAKE_AM_DIRECT_CONFIGURATION_FILE: written(
              'direct-configuration.json',
              directConfiguration
            ),
          }
        : {}),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const port = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const match = out.match(/PORT=(\d+)/);
      if (match) resolve(Number(match[1]));
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      reject(new Error(`fake AM exited early with code ${code}`))
    );
  });
  return {
    port,
    stop: () => {
      child.kill('SIGTERM');
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
