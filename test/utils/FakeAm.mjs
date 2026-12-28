#!/usr/bin/env node
/**
 * A minimal fake ForgeRock AM for driving the REAL frodo CLI through a
 * terminal in tests: it answers the few endpoints a username/password login
 * with an MFA code step touches, and records every request to a file.
 *
 * Run it as a SEPARATE process (`node test/utils/FakeAm.mjs`): the PTY
 * driver blocks the test's event loop, so an in-process server could not
 * answer. It prints `PORT=<n>` on stdout once it listens, and appends one
 * JSON line per request (`{ method, url, body }`) to the file named by
 * FAKE_AM_RECORD.
 *
 * The scripted journey (`POST .../authenticate`):
 *   1. no callbacks posted -> NameCallback "User Name" + PasswordCallback
 *   2. credentials posted  -> NameCallback "Enter verification code"
 *   3. the code posted     -> a session token
 * The session lookup that follows is answered with 401 on purpose: the
 * tests are about the prompt, and a deterministic failure afterwards keeps
 * the CLI's last words stable.
 *
 * FAKE_AM_REALMS=alpha,bravo makes the realm list endpoint answer with those
 * realms (otherwise it answers 404, as every unknown path does): a system with
 * more than one realm is what makes the CLI offer its realm picker.
 *
 * FAKE_AM_JOURNEY=password selects a plain login instead (no code step,
 * and the session lookup succeeds), for tests that need a command to get
 * past login without anyone typing: step 2 returns the session token and
 * everything after it is answered 404, so a command that goes on to write
 * something fails deterministically on its first write.
 *
 * FAKE_AM_JOURNEY=service-account also answers the token endpoint, so a
 * service-account login can reach post-auth realm selection and commands.
 * FAKE_AM_GRANT_ERROR=<text> makes that endpoint refuse every request that
 * is not the service-account login itself (`client_id=service-account`) with
 * `400 invalid_grant` and the text as its description, like AM does for an
 * RFC7523 assertion it does not accept.
 *
 * FAKE_AM_ISSUER_FILE=<path> names a JSON file `{ issuer?, allowedSubjects }`
 * the fake answers every trusted JWT issuer read with. FAKE_AM_USERS_FILE=<path>
 * names a JSON array of managed users (`_id`, `userName`, `givenName`, `sn`,
 * `mail`) the fake serves under `/openidm/managed/`, with IDM's `_queryFilter`
 * reduced to what the frodo user picker sends: `true`, and `or`-ed
 * `field sw|co|eq "text"` terms (an `and` group counts as `or`; `cn` is the
 * first and last name, `uid` the user name).
 * `_pageSize=0` answers the count. The same users are served by the AM users
 * endpoint (`.../json/realms/root/realms/<realm>/users`, which a classic
 * deployment has instead of IDM): AM's shape, with the attributes as lists and
 * the username filtered as `uid`. FAKE_AM_USERS_CAP=<n> makes that endpoint
 * stop at n results, in the list and in the count, as AM does at the data
 * store's maximum results (1000 by default).
 * FAKE_AM_TRUSTED_ISSUERS_FILE=<path> names a JSON array of OAuth2 trusted JWT
 * issuers in the plain shape (a setting that is not set is `null`) the fake
 * serves as a collection (`.../realm-config/agents/TrustedJwtIssuer`), the way
 * AM does: the query answers the issuers as they are, a read by id answers one
 * with every setting wrapped in `{ inherited, value }` (no `value` for a setting
 * that is not set) or `404`, `PUT` stores one (`201` for a new id, `200`
 * otherwise; `400 Invalid attribute specified.` for a body with `_rev`, which AM
 * refuses) and `DELETE` removes one (`404` for a missing id). The issuers are
 * kept in memory for the life of the process, whatever the realm of the URL.
 * It wins over FAKE_AM_ISSUER_FILE when both are set. An empty array is a realm
 * without issuers.
 * FAKE_AM_AI_AGENTS_FILE=<path> names a JSON array of AI agents (objects with `_id`,
 * `_type` and the settings sections AM holds, e.g. `coreOAuth2ClientConfig`) the fake
 * serves as a collection (`.../realm-config/agents/AIAgent`): the query (`_queryFilter=true`
 * or `_id eq '<id>'`) and a read by id answer the agents as they are (`404` for a missing id), `PUT` stores one (`201` for a
 * new id, `200` otherwise) and `DELETE` removes one (`404` for a missing id). The agents
 * are kept in memory for the life of the process, whatever the realm of the URL. An empty
 * array is a realm without AI agents. Only the AM calls are served, so use a classic
 * login (`-m classic`): a cloud login reads the agent identities from IDM as well.
 * FAKE_AM_AGENTS_FILE=<path> names a JSON object `{ "<realm>": { "<AgentType>": [ { "_id": ..., ...properties } ] } }`
 * (`/` is the root realm) of the agents and OAuth2 clients of each realm, which the fake serves the way
 * AM does and keeps in memory: the agent type list of the realm (`POST .../realm-config/agents?_action=getAllTypes`
 * answers the types the realm holds, and `AIAgent` too when FAKE_AM_AI_AGENTS_FILE is set), the list of one type (`GET .../agents/<AgentType>?_queryFilter=true`, the
 * objects as they are; `_pageSize=<n>` with `_pagedResultsCookie`, the offset of the next page, for one page of it), a read of one (`GET .../agents/<AgentType>/<id>`, every property wrapped in
 * `{ inherited, value }`, `404` for a missing id), a `PUT` (the body is stored without `_rev`; `201` for a
 * new id, `200` otherwise) and a `DELETE` of one (it removes the object and answers it, `404` for a missing id).
 * A realm or a type that the object does not name is answered by the routes after
 * it (`404`). It is checked before FAKE_AM_OAUTH2_CLIENTS, so the OAuth2 clients can be served in full.
 * FAKE_AM_AUTHZ_FILE=<path> names a JSON object `{ "<realm>": { policies?: [ { _id, applicationName?, resourceTypeUuid? } ],
 * policySets?: [ { name, resourceTypeUuids? } ], resourceTypes?: [ { uuid, name } ] } }` (`/` is the root realm) of the authorization
 * configuration of each realm, which the fake serves the way AM does and keeps in memory: the policies (`GET .../policies?_queryFilter=true`,
 * or `applicationName eq "<set>"`, and `GET`/`DELETE .../policies/<_id>`), the policy sets (`GET .../applications?_queryFilter=...`, which
 * leaves out `sunAMDelegationService` as the library's own filter does, and `GET`/`DELETE .../applications/<name>`) and the resource types
 * (`GET .../resourcetypes?_queryFilter=...`, which leaves out `Delegation Service`, and `GET`/`DELETE .../resourcetypes/<uuid>`). A
 * `DELETE` answers the object (`404` for one it does not hold). The fake keeps no rule of its own about which object a delete may take: a
 * policy set that still holds policies and a resource type that a policy names are deleted like any other, so that the request log shows
 * the order in which a command sent its deletes. A realm that the object does not name is answered by the routes after it. A failing read or
 * delete is made with FAKE_AM_FAIL_REQUESTS.
 * FAKE_AM_IGA_WORKFLOWS_FILE=<path> names a JSON array of the Identity Governance workflows of the tenant, one object for the draft and
 * one for the published version of an id (`{ "id": ..., "status": "draft" | "published", "mutable"?: false, ...}`, `mutable` is true
 * unless it says false), which makes the fake an IGA tenant and serves, the way the tenant does: the list of the service account
 * scopes with the governance scope (`GET /environment/scopes/service-accounts`, which is how a service account login finds out that
 * the tenant has IGA), the workflows (`GET /iga/governance/workflow?_queryString=...&_pageSize=...&_pagedResultsOffset=...`, one page
 * with `result`, `resultCount` and `totalCount`), the delete of one version (`DELETE /iga/governance/workflow/<id>/draft` or
 * `/published`: `200` with a message, `404` for one the tenant does not hold) and the request form assignments that a delete looks for
 * afterwards (`GET /iga/governance/requestFormAssignments`: none). The orchestration routes that a forced delete takes are not served.
 * A failing read or delete is made with FAKE_AM_FAIL_REQUESTS. Without the option the tenant has no IGA and none of these routes is
 * answered.
 * FAKE_AM_OAUTH2_CLIENTS=<id,id,...> makes the OAuth2 client list of the realm
 * (`.../realm-config/agents/OAuth2Client`) answer with those client ids, the way
 * the OAuth2 client picker of the admin commands reads it.
 * FAKE_AM_OAUTH_CIMD_PROFILES=<id,id,...> makes every realm offer the agent type
 * CIMDProfile (the agent type list `.../realm-config/agents?_action=getAllTypes`
 * lists it; without the variable the list answers 404, a deployment that does not
 * have the type) and hold CIMD profiles of those ids (an empty value: none). The
 * profiles are the same in every realm and live as long as the fake: the list
 * (`.../agents/CIMDProfile?_queryFilter=true`) answers with them in the plain
 * shape, a `GET` of one id (`.../agents/CIMDProfile/<id>`, ignoring case, as AM
 * does; `404` when missing) answers in the wrapped shape (`{ inherited, value }`
 * per property, as AM answers a read by id), a `PUT` stores the body (`201` for a new id, which the server completes
 * with a default group the body lacks, `200` for an existing one, which stores
 * exactly the body; ids are matched ignoring case, as AM does) and refuses a `_rev` in it with `400
 * Invalid attribute specified`, and a `DELETE` removes one (`404` when missing).
 * FAKE_AM_OAUTH_ISSUERS=<id,id,...> makes every realm hold OAuth2 trusted JWT
 * issuers of those ids (an empty value: none; without the variable the routes
 * answer 404). The issuers are the same in every realm and live as long as the
 * fake: the list (`.../agents/TrustedJwtIssuer?_queryFilter=true`) answers with
 * them in the plain shape (ids only matter), the single read answers with every
 * property wrapped as `{ inherited, value }`, a `PUT` stores the body (`201` for a
 * new id, which the server completes with a default property the body lacks,
 * `200` for an existing one, which stores exactly the body; a `_rev` in it is
 * refused with `400 Invalid attribute specified.`, and so is a top-level
 * attribute that AM does not know, which AM answers with the attributes it
 * accepts in `detail.validAttributes`, the way the library's retry reads it) and
 * a `DELETE` removes one (`404` when missing). Ids are matched exactly.
 * FAKE_AM_SCRIPTS=<name,name,...> makes the script list of the realm
 * (`.../scripts`) answer with scripts of those names, the way the script
 * picker of the script commands reads it.
 * FAKE_AM_SCRIPTS_FILE=<path> names a JSON array of scripts, each a name or an object `{ name,
 * language, context, default, _id, text }` (the defaults are `JAVASCRIPT`, a social IdP profile
 * transformation, not a default script, a generated id and the text `// nothing`; any other
 * member is kept as it stands), which the fake serves as a store that a delete or a PUT changes:
 * the list of the realm (`.../scripts`), the lookup by name
 * (`?_queryFilter=name eq "<name>"`, answered with every script whose name is that one in either
 * case, as a server that does not compare exactly), `GET .../scripts/<id>` and `DELETE
 * .../scripts/<id>` (`404` when the id is not there, `200` with the script otherwise) and `PUT
 * .../scripts/<id>` (stores and answers the body). An object `{ <realm>: [scripts] }` (`/` is the
 * root realm) holds the scripts of each realm; a realm that it does not name answers as without
 * the store. Without the file only FAKE_AM_SCRIPTS answers.
 * FAKE_AM_SECRETS=<id,id,...> makes the list of environment secrets
 * (`/environment/secrets`, a cloud tenant) answer with secrets of those ids; an
 * empty value is a tenant without secrets. Without it the list answers 404. The
 * calls that delete a secret or add a version to one are answered `200`, and
 * reading one of them answers its skeleton.
 * A delete of a secret removes it from the list, as on a tenant, so a list that is read again no longer has it.
 * FAKE_AM_ESV_SECRETS_FILE=<path> names a JSON array of environment secrets as the tenant holds them (`{ _id, description, encoding,
 * useInPlaceholders, activeVersion, loadedVersion, loaded, lastChangeDate, versions: [{ version, status, loaded, valueBase64? }] }`,
 * the versions newest first, as the tenant lists them), which the fake serves as a store that the writes change: the list
 * (`GET /environment/secrets`, in the page shape of the tenant) and a read of one (`GET /environment/secrets/<id>`, `404` for
 * an id that it does not hold), both without the versions; the versions (`GET .../<id>/versions`, without their values, and
 * `GET .../<id>/versions/<number>`); a `PUT` of a secret (creates it with version 1; `400` when it is held already, as a tenant
 * answers); `POST .../<id>/versions?_action=create` (answers the active version when the value is the one of it, as a tenant
 * does for a value that it holds as the newest already, and else a new version that is active); and a `DELETE` of a version
 * (marks it destroyed; `400` for the active one) or of a secret. A value is never answered. It wins over FAKE_AM_SECRETS.
 * FAKE_AM_VARIABLES=<id,id,...> does the same for the environment variables (`/environment/variables`, a cloud tenant): the
 * list answers with variables of those ids (an empty value: none; without it the routes answer 404), a read of one answers its
 * skeleton, and `DELETE /environment/variables/<id>` removes it.
 * FAKE_AM_VARIABLES_FILE=<path> names a JSON array of environment variables as the tenant holds them (`{ _id, description,
 * expressionType, valueBase64, loaded, lastChangedBy, lastChangeDate }`), which the fake serves as a store that a `PUT`
 * changes: the list (`GET /environment/variables`, in the page shape of the tenant, `remainingPagedResults -1`), a read of one
 * (`GET /environment/variables/<id>`, `404` for an id that it does not hold), a `PUT` (the body is `{ valueBase64, description,
 * expressionType }`; it answers `200` with the variable, `loaded: false` as a tenant does for a value that is not applied yet, the
 * `expressionType` of the body only when the variable is new, as the tenant takes it on create only) and the action `POST /environment/variables/<id>?_action=setDescription` (the body
 * is `{ description }`; it answers `200` with an empty text). A `DELETE` removes a variable and answers it (`404` for an id it
 * does not hold). It wins over FAKE_AM_VARIABLES when both are set. The request log holds every
 * body, so a test sees what a command sent and in which order. A failing request is one of FAKE_AM_FAIL_REQUESTS.
 * FAKE_AM_SERVICE_ACCOUNTS=<id,id,...> makes the read of one service account of
 * a cloud tenant (`GET /openidm/managed/svcacct/<id>`, what saving a connection
 * profile with a service account asks for) answer with an account of that id;
 * any other id answers 404. Without it every such read answers 404.
 * FAKE_AM_SERVICES=<id,id,...> makes the list of the AM services of the realm
 * and of the global ones (`.../services?_action=nextdescendents`) answer with
 * services of those ids; an empty value is a realm without services. Without it
 * the list answers 404. Deleting one is answered `200`.
 * FAKE_AM_SERVICES_FILE=<path> names a JSON object `{ realms: { "<realm>": [service, ...] },
 * global?: [service, ...], unavailable?: [id, ...] }` the fake serves as the AM services of
 * each realm (`/` is the root realm) and the global ones, as a store that a delete changes
 * (it answers every request for the services of a realm or the global ones, so FAKE_AM_SERVICES
 * is not used with it). A service is `{ _id, singleton?, body?, nextDescendents?: [{ _id, _type: { _id } }] }` (`body` is
 * what a read of the service answers with besides `_id: ""`, `_rev` and `_type`, which it may also replace). The list
 * (`POST .../services?_action=nextdescendents`), one service (`GET .../services/<id>`, which
 * answers `_id: ""` as AM does) and its next descendents (`POST .../services/<id>?_action=nextdescendents`)
 * are served; `DELETE .../services/<id>/<type>/<descendent id>` removes a next descendent and
 * `DELETE .../services/<id>` the service with the ones it still has (`400 The singleton resource
 * cannot be deleted` for a service with `singleton: true`, as AM answers for the global
 * CorsService); `404` for an id that is not held and for a realm that the file does not name. The ids in `unavailable` answer the
 * read of their next descendents with the Cloud `403` "This operation is not available in
 * PingOne Advanced Identity Cloud.". A service whose id has a slash in it is read and deleted by
 * the whole rest of the path. The store lives as long as the fake; the request log shows
 * every call. A failing read or delete is made with FAKE_AM_FAIL_REQUESTS.
 * FAKE_AM_SECRET_STORES_FILE=<path> names a JSON file `{ stores: [{ _id, type }],
 * mappings: { <store id>: [{ secretId, aliases }] } }` the fake serves the secret
 * stores of the realm (`.../secrets/stores?_action=nextdescendents`) and their
 * mappings from; creating or replacing a mapping is answered `200`, and a `DELETE`
 * of one mapping removes it (`404` for an id that the store does not hold; ids are
 * matched exactly); a `GET` of one store (`.../stores/<type>/<id>`) answers it, `404` for a
 * type or an id that is not listed; a `DELETE` of any other path under a store is answered `404`
 * like every path the fake does not know.
 * FAKE_AM_AUTHN_SETTINGS_FILE=<path> names a JSON object `{ "<realm>": { ...the authentication settings of the realm } }`
 * (`/` is the root realm) the fake serves as `GET .../realm-config/authentication` of that realm, `404` for a realm that the object
 * does not name, and takes `PUT .../realm-config/authentication` for: the body replaces the settings of the realm (a realm that
 * is not held yet is created) and is answered with `200`. The request log holds the body of every write. Without the file the
 * route answers as it did (the fixed answer of FAKE_AM_JOURNEYS_FILE, or `404`).
 * FAKE_AM_TREES=<name,name,...> makes the journey list of the realm
 * (`.../authenticationtrees/trees`) answer with trees of those names; an empty
 * value is a realm without journeys. Without it the list answers 404. The
 * trees themselves are not served, so a command that reads one fails on it.
 * FAKE_AM_JOURNEYS_FILE=<path> names a JSON object `{ "<journey>": { "<node id>": "<node type>" } }`
 * the fake serves as journeys that can be read and deleted: a read of one
 * (`.../authenticationtrees/trees/<journey>`) answers it with its nodes (`404` once it was
 * deleted), `DELETE` of it removes it and answers it as AM does (`200`, with its nodes),
 * and `DELETE .../authenticationtrees/nodes/<type>/<id>` answers `200`; with FAKE_AM_JOURNEY_NODE_READS=1 a `GET` of
 * a node by id answers its type (a scripted node with no script). The journeys are
 * listed too (`GET .../authenticationtrees/trees`, unless FAKE_AM_TREES answers the list).
 * FAKE_AM_NODES_FILE=<path> names a JSON object `{ "<node id>": "<node type>" }` of nodes that
 * no journey holds (orphaned nodes), served with the nodes of the journeys by node type
 * (`POST .../authenticationtrees/nodes?_action=getAllTypes`, `GET .../nodes/<type>`);
 * `DELETE .../nodes/<type>/<id>` removes one of them. The authentication settings of the realm
 * (`GET .../realm-config/authentication`) answer with `ldapService` as the default journeys.
 * FAKE_AM_JOURNEY_STORE_FILE=<path> names a JSON object `{ "<realm>": { trees?: [tree], nodes?: [node] } }` (`/` is the root realm, a
 * sub-realm is `path:<parent>/<child>`) of the journeys of each realm, as `GET` answers them from a tenant: a tree is a tree skeleton
 * (`_id`, `entryNodeId`, `nodes`, `staticNodes`, ...), a node is a node skeleton (`_id`, `_type: { _id }`, ...; an inner node of a page
 * node is a node too). The fake serves them as AM does and keeps them in memory: the list of the trees of the realm
 * (`GET .../authenticationtrees/trees?_queryFilter=true`), one tree (`GET .../trees/<id>`, `404` for an id that is not held), one node
 * (`GET .../authenticationtrees/nodes/<type>[/<version>]/<id>`, `404` for a type or an id that is not held), and `PUT` of either, which
 * stores the body (the `_id` of the path wins) and answers it with `200`. A `DELETE` is not served (`404`), so that a test that must never
 * delete says so with a pattern. A realm that the object does not name answers as without the store. It is checked before
 * FAKE_AM_JOURNEYS_FILE and FAKE_AM_TREES. A failing read or write is made with FAKE_AM_FAIL_REQUESTS.
 * FAKE_AM_ENFORCE_JOURNEY_REFERENCES=1 makes the delete of a journey (`DELETE .../authenticationtrees/trees/<journey>`)
 * answer `400` while an OAuth2 client of the realm of the request in FAKE_AM_AGENTS_FILE
 * (`advancedOAuth2ClientConfig.treeName`) or a SAML provider of FAKE_AM_SAML_FILE
 * (`serviceProvider.advanced.treeConfiguration.treeName`, or the redirect tree) still names it, as Access
 * Management refuses it: a delete in the wrong order (journeys before the objects that name them) then fails the run and
 * not only the order test. An AI agent never refuses it, as observed: the agent can only no longer be changed. The journey stays.
 * With it an OAuth2 client of FAKE_AM_AGENTS_FILE is also read by id as AM answers it, every setting of a section wrapped
 * as `{ inherited, value }` (`advancedOAuth2ClientConfig.treeName.value`), so that a command that clears the journey of a client
 * finds the name where it looks for it.
 * FAKE_AM_SAML_FILE=<path> names a JSON array `[{ "location": "hosted" | "remote", "entityId": "<id>",
 * "config": { ... } }]` of SAML entity providers, served the way AM serves them (the shape of the
 * recorded reads): the stubs (`GET .../realm-config/saml2?_queryFilter=true`, or `entityId eq '<id>'`)
 * are `{ _id, _rev, entityId, location, roles }`, with the unpadded base64 of the entity id as `_id`;
 * `GET .../saml2/<location>/<_id>` answers `{ _id, _rev, entityId, ...config }` and has no
 * `entityLocation`; `PUT` to the same path REPLACES the config by the body (without `_id`, `_rev` and
 * `entityId`) and answers with the provider and a new `_rev`. A path with another location, or an id
 * that is not one (`.../saml2/undefined/<_id>`), answers `404`. `DELETE` to the same path removes the provider
 * (it answers it with `200`; the provider is then gone for every realm, as the fake does not tell them apart).
 * The providers are kept in memory.
 * The failing answers come from FAKE_AM_FAIL_REQUESTS.
 * FAKE_AM_TOKEN_SCOPE=<scopes> is the `scope` that the token endpoint of the service-account journey answers with, as AM
 * does: the library then refuses, without sending it, a request that needs a scope that is not in the list (without the
 * option the answer names none, and every request is sent).
 * FAKE_AM_ACCESS_TOKEN=<text> is the `access_token` that the token endpoint of the service-account
 * journey answers with (default: `fake-service-account-token`). FAKE_AM_SESSION_TOKEN=<text> is
 * the `tokenId` that a plain login ends with (default: `fake-token`).
 * FAKE_AM_SESSION_TTL_SECONDS=<n> gives the session of a plain login a lifetime
 * of n seconds from the lookup (default: it expires in 2099).
 * The logout call (`POST .../sessions?_action=logout`) is answered like AM
 * answers it; every request is recorded, so a test counts the logouts in the
 * request log. FAKE_AM_LOGOUT=refuse makes AM refuse it (`400`), and
 * FAKE_AM_LOGOUT=hang makes it never answer.
 * FAKE_AM_LOGIN=refuse makes AM refuse the credentials of every login: the
 * authenticate call that carries callbacks is answered `401 Login failure`, as
 * AM answers a wrong password. A login is one authenticate call without
 * callbacks (it starts the journey), so a test counts the logins in the
 * request log by counting those.
 * FAKE_AM_LOGIN_DELAY_MS=<n> holds every authenticate answer for n ms, so a
 * terminal test can see what the CLI shows while a login is running.
 * FAKE_AM_FAIL_REQUESTS='[{"method":"GET","path":"/realm-config/authentication"}]'
 * makes every request with that method whose URL contains that path answer
 * `500` with the message `fake tenant operation failed`. It is checked before
 * every other route, after the request was recorded, so a test sees the failing
 * request in the request log and the CLI sees a failed operation behind a login
 * that worked. An entry that has `"echo": {"text": "...@PADDING@...", "padding": 70000}`
 * answers with a `detail.echo` of that text, `@PADDING@` replaced by that many `x`
 * (the answer of a tenant that echoes what it was sent; it is too long for the
 * environment, so the fake writes it).
 * An entry that has `"nth": 2` fails only the second request that matches it (the first and the third
 * and every later one are answered as if the entry were not there): a test that needs the second
 * write of a run to be refused and the others to go through. Without `nth` every matching request fails.
 * FAKE_AM_FEATURES_FILE=<path> names a JSON array of IDM tenant-configuration features
 * (`_id`, `installedVersion`, `availableVersions`, and `validate`, the body the validate
 * action answers with: default `{ status: 200, success: true, message: 'Validate
 * complete.', failures: [] }`) the fake serves as the feature registry of a Cloud tenant
 * (`GET /openidm/feature`, `GET /openidm/feature/<id>` and `POST ...?_action=validate`;
 * an id that is not listed answers `404`; the install action is not served). Without it
 * the registry answers 404.
 * FAKE_AM_IDM_CONFIG_FILE=<path> names a JSON object `{ managed, "repo.ds" }` the fake
 * serves as `GET /openidm/config/managed` and `GET /openidm/config/repo.ds`. Only reads
 * are answered: a write to them is answered `500`, so a test that must not change the
 * tenant sees it in the request log.
 * FAKE_AM_IDM_ENTITIES_FILE=<path> names a JSON object `{ "<config id>": { ...the object IDM serves } }`
 * (for example `sync` or `provisioner.openicf/xyz`) the fake serves as `GET /openidm/config/<id>`
 * and takes `PUT /openidm/config/<id>` for: the body replaces the entity (with `_id` taken
 * from the URL, as IDM does) and is answered with `200`. The request log holds the body of
 * every write. An id that is not in the object answers `404`; `managed` and `repo.ds` stay
 * with FAKE_AM_IDM_CONFIG_FILE above when that one is given. The same objects are listed as IDM
 * lists configuration: `GET /openidm/config?_queryFilter=true` answers all of them, and
 * `?_queryFilter=_id sw '<prefix>'` those whose id starts with the prefix (a string prefix, as
 * in IDM: `mapping` also finds `mappingFoo`; the match is case sensitive, which is the fake's
 * choice and was not checked against IDM), in the order the fake holds them, as IDM answers a
 * configuration list: `{ result, resultCount, pagedResultsCookie: null,
 * totalPagedResultsPolicy: 'EXACT', totalPagedResults: <the count>, remainingPagedResults: -1 }`.
 * `_fields=<name,name>` reduces each object to its `_id` and the top-level fields named (a
 * field that the object does not have is not made up); `_fields=*` and JSON pointers such as
 * `a/b` are NOT honoured and select nothing. An object that was written with a `PUT` is listed
 * and one that was deleted is not. Any other filter answers `400` with a message, because an
 * empty list would read as "nothing is there"; a paging or sorting parameter that the fake does
 * not know is ignored silently (what IDM does with it was not checked). `DELETE
 * /openidm/config/<id>` removes the object and answers it with `200`, as IDM does, and `404` for an
 * id that is not there. Only `GET` lists and only `DELETE` deletes: any other method is answered
 * as it was before. A request for which a test needs a failure is answered by FAKE_AM_FAIL_REQUESTS
 * above: `{ "method": "DELETE", "path": "/openidm/config/provisioner.openicf/zion" }` fails that one
 * delete and no other (the path is a fragment, so give the whole id). The list answers only
 * when this file is given; the request without a `_queryFilter` is answered as it was before.
 * FAKE_AM_MANAGED_OBJECTS_FILE=<path> names a JSON object `{ "<managed type name>": [objects] }`
 * (for example `alpha_application`, the application records of realm alpha) the fake serves as
 * `GET /openidm/managed/<type>?_queryFilter=true`: `_pageSize=<n>` (a positive number; without it
 * all objects) with `_pagedResultsCookie` (the offset of the next page as a string, `null` in the
 * answer of the last page; the cookie of IDM is opaque), and `_fields=<name,name>`, which reduces
 * each object to its `_id`, its `_rev` and the top-level fields named (a field that the object
 * does not have is not made up; `_fields=*` and JSON pointers are NOT honoured). Every object is
 * answered with a `_rev`, as IDM does: the one it holds, else a hash of its content. The totals
 * are `NONE`, `-1` and `-1`, as recorded for a managed list. Any other filter, or a page size or
 * cookie that is not a number the fake understands, answers `400`; a paging or sorting parameter
 * that the fake does not know is ignored silently. The objects are read only: one object of the
 * type (`.../<type>/<id>`) and every write are not served, and a type that the object does not
 * hold is answered by the routes that follow (the users of FAKE_AM_USERS_FILE, then `404`).
 * FAKE_AM_IDM_SCHEMA_PROPERTIES_FILE=<path> names a JSON object `{ "<managed type>": { "<property>": { ...the definition } } }`
 * (the relationship properties that the IDM v2 schema API holds; `{}` is a tenant that holds none) the fake serves as
 * `GET /openidm/schema/managed/<type>/properties/<property>` (the definition, `404` for a property it does not hold) and
 * takes `PUT` for: the body replaces the definition of that property, whatever it holds (a type and a property that are
 * not in the object are created), and is answered with `200` and the body. The query is ignored (`waitForCompletion`).
 * The route is the v2 API of IDM 7.5 or later: a request without the header `accept-api-version: resource=2.0` is
 * answered `400`, so a test that sees a write succeed has seen the header. The request log holds the body of every write.
 * Without the option every request for this route answers `404`, as an IDM below 7.5 does, which is how a test sees a
 * tenant without the endpoint. A write that must fail is made to fail by FAKE_AM_FAIL_REQUESTS: `{ "method": "PUT",
 * "path": "/properties/<property>" }` fails that one property and no other. The managed configuration itself is served,
 * stored and changed by FAKE_AM_IDM_ENTITIES_FILE above (`managed`, and `repo.ds` for a pull).
 * FAKE_AM_DIRECT_CONFIGURATION_FILE=<path> names a JSON object `{ init?, apply?, abort?, states?, info?, features?, accountScopes? }` that makes the
 * fake serve the direct configuration session of a Cloud tenant, and the list of service account
 * scopes that a service account login reads (`GET /environment/scopes/service-accounts`, which
 * names the scopes of the session API). The answers have the shape of the tenant,
 * `{ percentComplete, status }`, with no `editable`: `PUT /environment/direct-configuration/session/init`
 * answers `init` (default `SESSION_INITIALISING`), `.../apply` answers `apply` (default
 * `SESSION_APPLYING`) and `.../abort` answers `abort` (default `SESSION_ABORTING`); `GET .../state`
 * answers the next entry of `states` (default `[{ percentComplete: 100, status: 'NO_SESSION' }]`)
 * and then the last one again, so a test scripts the statuses a wait polls through. `GET /environment/info` answers `info` and
 * `GET /environment/feature` answers `{ result: features }` when they are given (a tenant without
 * them answers 404). `accountScopes` is the list of scopes of the service account: the token
 * request of a service account is then answered as the platform answers it, `400 invalid_scope`
 * with the scopes that the account lacks, or the token with the scopes that were asked for (a
 * token that was asked for with `fr:idc:feature:read` ends with `.feature-read`, so a test sees
 * which request used which; one without `fr:am:*` ends with `.no-am`, and the server version,
 * which needs a session, is refused to it with `403`). The request log holds every call. Without the option the whole
 * session API answers 404.
 * FAKE_AM_PROMOTION_FILE=<path> names a JSON object that makes the fake serve the environment promotion API of
 * a Cloud tenant (`/environment/promotion/...`, and the service account scopes that a service account login
 * reads) as a small state machine: the lock (`GET .../lock/state`, `POST .../lock`, `DELETE .../lock/<id>`), the
 * promotion status (`GET .../promote`) and the requests that start work (`POST .../promote`, `POST .../rollback`).
 * A lock request takes the lock at once and answers `locking`, so the first read of the state says `locked`
 * (`lockPolls: n` makes the next n reads say `locking` first); an unlock request frees it at once and answers
 * `unlocking`, so the first read says `unlocked` (`unlockPolls: n` makes the next n reads say `unlocking` first).
 * Without those two members there is no waiting in the fake, and a command that waits for either goes round no
 * sleeping loop: the library sleeps 10 seconds between two polls, so a test that sets them waits for real. What is
 * taken from the recordings of the platform: the paths, the status codes (202), the answers `locking`, `locked`,
 * `unlocking` and `unlocked`, and the shapes of the status. What is INVENTED, so that nobody reads it as a fact
 * about the platform: the `409` for a second lock request (and a lock request that conflicts: `lockRequest:
 * 'conflict'`, below), the `409` for an unlock with the id of another lock, and that every read answers
 * the state of the moment (the platform may answer a state read differently while it works). An unlock request
 * for any other id than the one of the lock is answered `409` and changes nothing. The object has these members,
 * all optional:
 * `lock` (the state before the first request: `{ result, promotionId }`, default `{ result: 'unlocked' }`),
 * `lockId` (the id that a lock request gets), `lockRequest` (`refuse` answers it `500` and takes no lock,
 * `refuse-but-lock` answers `500` and takes the lock, `conflict` answers `409` and leaves the lock of somebody
 * else, `foreignLockId`, held), `onLockRead` (`{ "<n>": { result, promotionId } }`: the lock becomes that just
 * before the n-th state read is answered, which is somebody else locking between two reads of one command),
 * `unlockRequest` (`refuse` answers `500` and keeps the lock), `status` (the status that the reads answer before
 * any promote or rollback request, default `READY`; an array answers one entry per read, the last one again) and
 * `promote` and `rollback`: one entry per request of that kind, in order (a request with no entry left is
 * answered `409`). An entry is `{ request: 'refuse' }` (answered `500`, no work starts) or `{ statuses: [...] }`:
 * the statuses that the reads after the request answer one after the other, the last one again after that. A
 * status is the object of the platform with the members the script leaves out filled in (`globalLock`,
 * `promotionId` = the id of the lock, `type`, `timeStamp`, `blockingError`). The request log holds every call and
 * its body. Without the option the whole API answers 404.
 * FAKE_AM_COOKIE_DOMAINS_FILE=<path> names a JSON object (the cookie domains of a Cloud tenant, `{ "domains": [...] }`) that the
 * fake serves as `GET /environment/cookie-domains`, replaces with the body of a `PUT` to the same path and answers with
 * that body. Any JSON value is taken as the body of a `PUT` (a body that is not JSON answers `400`), so a test sees what
 * a command sent in the request log. Without the option the route answers as any other that nothing serves does (a read
 * `404`; a write only with FAKE_AM_ACCEPT_WRITES). A write that must fail is one of FAKE_AM_FAIL_REQUESTS.
 * FAKE_AM_TELEMETRY_FILE=<path> names a JSON object `{ "otlp": [ { "id": ..., ...settings } ], "splunk": [ ... ] }`
 * (the log exporters of a Cloud tenant, by category) that the fake serves as `GET /environment/telemetry` (the object as it
 * is) and changes: `DELETE /environment/telemetry/<category>/<id>` removes the exporter and answers it (`404` for a category
 * or an id that it does not hold), so a test sees what a delete changed in the request log and in the next read. The
 * exporters are kept in memory for the life of the process. Without the option the routes answer as any other that nothing
 * serves does. A delete that must fail is one of FAKE_AM_FAIL_REQUESTS. `PUT /environment/telemetry/<category>/<id>` (the body is the
 * exporter) replaces the exporter of that id or adds it and answers `200` with the body; a category that the object does not hold
 * answers `404`. FAKE_AM_TELEMETRY_LIMIT=<n> makes the tenant hold at most n exporters in all: a `PUT` of an exporter that it does not
 * hold yet, when it holds n, answers `409` with the message `maximum number of exporters reached` (as the tenant did when a second
 * exporter was pushed to a tenant that allows one).
 * FAKE_AM_ANSWER_REQUESTS=<JSON> names an array `[{ "method": "GET", "path": "<URL fragment>", "status": 200, "body": <any JSON>,
 * "text": "<raw text>", "nth": 2 }]` of requests that the fake answers with what the entry says instead of what it serves: the
 * status (default `200`) and either the JSON value `body` (`null` and `[]` included) or the raw `text` as it is (`""` is an answer
 * with no body at all). `headers` adds response headers to a `text` answer (a redirect needs its `location`). `nth` makes only the n-th matching request get that answer, as in FAKE_AM_FAIL_REQUESTS, which is checked
 * before it. It is for the answers a real tenant should not give and that a command must still survive: an empty answer, one that
 * is not an object, a `403` with the text of the platform.
 * FAKE_AM_CSP_FILE=<path> names a JSON object `{ "enforced": { ... }, "report-only": { ... } }` (the content security policies of a Cloud
 * tenant, each a JSON object) that the fake serves as `GET /environment/content-security-policy/enforced` and `.../report-only`
 * (a policy that the object does not hold answers `404`), replaces with the body of a `PUT` to the same path (a `PUT` creates a policy
 * that is not held yet, so `{}` is a tenant that holds none and takes both writes) and answers with that body. Any JSON value is taken
 * as the body of a `PUT` (a body that is not JSON answers `400`), so a test sees what a command sent in the request log. A write that
 * must fail is one of FAKE_AM_FAIL_REQUESTS. Without the option the routes answer as any other that nothing serves does.
 * FAKE_AM_INTERNAL_ROLES_FILE=<path> names a JSON array of IDM internal roles (`_id`, `name`, `description`,
 * `privileges`, ...) that the fake serves as `GET /openidm/internal/role?_queryFilter=true` in IDM's page shape
 * (`_pageSize=<n>`, a positive number, with `_pagedResultsCookie`, the offset of the next page as a string, `null` in
 * the answer of the last page; the totals are `NONE`, `-1` and `-1`, as recorded; `_fields=<name,name>` reduces each
 * role to its `_id`, its `_rev` and the top-level fields named) and changes: `DELETE /openidm/internal/role/<id>`
 * removes the role and answers it with `200` and `404` for an id it does not hold; `PUT /openidm/internal/role/<id>` replaces
 * the role (`_id` taken from the URL) or creates it and answers `200` with the role (a body that is not JSON answers `400`). Every role is served and deleted
 * alike, the built-in ones (`openidm-admin` and the other internal system roles) too: the fake keeps no rule of its own
 * about which role may go, so a request log that shows a DELETE of one of them shows what the CLI sent. Every role is
 * answered with a `_rev`, its own or a hash of its content. Any other filter, a page size or a cookie that is not a
 * number answers `400`, and so does a list without `_queryFilter`. The roles are kept in memory for the life of the
 * process. Without the option the routes answer as any other that nothing serves does. A delete that must fail is one of
 * FAKE_AM_FAIL_REQUESTS.
 * FAKE_AM_CIRCLES_OF_TRUST_FILE=<path> names a JSON object `{ "<realm>": [ { "_id": ..., "trustedProviders": [...], "status": ... } ] }`
 * (`/` is the root realm) of the SAML circles of trust of each realm, which the fake serves the way AM does and keeps in memory:
 * `GET .../realms/root/realms/<realm>/realm-config/federation/circlesoftrust?_queryFilter=true` answers the circles of the realm in
 * the shape of the recorded reads (`_id`, `_rev` (its own, or a hash of its content), the circle's own members, `_type`),
 * `GET .../circlesoftrust/<id>` answers one (`404` for an id it does not hold) and `DELETE .../circlesoftrust/<id>` removes one and
 * answers it with `200` (`404` for an id it does not hold, `400` for an id or a realm that is not a valid percent-encoded text, as with a lone `%`). Only a realm that is a key of the object is served, and a circle is
 * seen and deleted in its own realm only. A circle is deleted like any other whatever providers it lists: deleting a circle does not
 * touch the SAML entity providers, so a request log that shows a DELETE shows what the CLI sent. The fake has one rule about what a
 * circle lists: a `DELETE` of a SAML provider (FAKE_AM_SAML_FILE) that it answers `200` to removes `<entity id>|saml2` from the
 * circles of the realm of the request, so that what a circle lists after a run is what the run could not delete (a delete that
 * fails leaves the entry); an entry that names a provider the realm does not hold stays as it is. Without the
 * option the routes answer as any other that nothing serves does. A delete that must fail is one of FAKE_AM_FAIL_REQUESTS.
 * FAKE_AM_RECORD_HEADERS=<names> (comma separated, case does not matter) adds the members `headers` to each line of the request log:
 * the values of those request headers that the request carried (`{ "content-type": "application/json" }`), so that a test can say
 * what a write sent besides its URL and body. Without it the lines hold `method`, `url` and `body` only.
 * FAKE_AM_EMPTY_COLLECTIONS=1 makes the fake answer every collection query it has no
 * route for as an empty collection, the way a realm that holds nothing answers it: a
 * `GET` with a `_queryFilter` and a `POST` with `_action=nextdescendents` get `200`
 * with an empty `result`. It is checked last, so every route above still wins. A
 * command that reads many kinds of configuration (`config export`) then runs through
 * on an empty tenant without a route for each kind; the request log shows what it asked for.
 * FAKE_AM_ACCEPT_WRITES=1 makes the fake accept every write it has no route for: a `PUT`, `POST` or `PATCH` is
 * answered `200` with the body it was sent (without an `_action` in the query the answer also has an `_id`, the last
 * segment of the path, unless the body holds one), so a command that pushes many configurations runs through on a
 * tenant that holds none of them; the request log shows every body. It is checked last, after the empty
 * collections, so every route above still wins and a read that nothing serves still answers `404`. A write that must
 * fail is one of FAKE_AM_FAIL_REQUESTS, which is checked first.
 * FAKE_AM_LOG_EVENTS_FILE=<path> names a JSON array of log events (`source`, `timestamp`, `payload`) the fake
 * serves as the Log API tail, `GET /monitoring/logs/tail?source=<source>[,<source>]`: the first call (one without a
 * `_pagedResultsCookie`) answers with the events of the sources it names, every call after it, which carries the
 * cookie the first answer gave, with none, as a tail does when nothing new was logged. A source that no event names
 * answers with an empty list.
 * FAKE_AM_LOG_API_KEYS_FILE=<path> names a JSON array of log API keys
 * (`api_key_id`, `name`) the fake serves as the log API key list (`GET /keys`)
 * and one key (`GET /keys/<id>`), and it makes the fake answer the OAuth2
 * authorize and access token calls a cloud login with a user name and password
 * makes.
 */
import './FakeAmAuthzIga.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import './FakeAmSaml.mjs';

const recordPath = process.env.FAKE_AM_RECORD;
// A plain login's session lasts until 2099 unless FAKE_AM_SESSION_TTL_SECONDS
// gives it a lifetime from the moment it is looked up. A test that keeps a
// process running (and so a token refresh timer) needs a realistic expiry:
// Node cannot wait for a timer that is more than about 24 days away.
const sessionTtlSeconds = Number(process.env.FAKE_AM_SESSION_TTL_SECONDS);
const sessionExpiry = () =>
  sessionTtlSeconds > 0
    ? new Date(Date.now() + sessionTtlSeconds * 1000).toISOString()
    : '2099-01-01T00:00:00Z';
const plainLogin = process.env.FAKE_AM_JOURNEY === 'password';
const loginRefused = process.env.FAKE_AM_LOGIN === 'refuse';
const loginDelayMs = Number(process.env.FAKE_AM_LOGIN_DELAY_MS) || 0;
const serviceAccountLogin = process.env.FAKE_AM_JOURNEY === 'service-account';
const realms = (process.env.FAKE_AM_REALMS ?? '').split(',').filter(Boolean);
const readJson = (file) =>
  file ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
const issuer = readJson(process.env.FAKE_AM_ISSUER_FILE);
const users = readJson(process.env.FAKE_AM_USERS_FILE);
const trustedIssuers = readJson(process.env.FAKE_AM_TRUSTED_ISSUERS_FILE)?.map(
  (issuer) => ({ ...issuer })
);
// the policies, policy sets and resource types of each realm (FAKE_AM_AUTHZ_FILE), which a DELETE removes
const authz = readJson(process.env.FAKE_AM_AUTHZ_FILE);
// the Identity Governance workflows of the tenant (FAKE_AM_IGA_WORKFLOWS_FILE), which a DELETE removes
const igaWorkflows = readJson(process.env.FAKE_AM_IGA_WORKFLOWS_FILE);
const aiAgents = readJson(process.env.FAKE_AM_AI_AGENTS_FILE)?.map((agent) => ({
  ...agent,
}));
const features = readJson(process.env.FAKE_AM_FEATURES_FILE);
const idmConfig = readJson(process.env.FAKE_AM_IDM_CONFIG_FILE);
const idmEntities = readJson(process.env.FAKE_AM_IDM_ENTITIES_FILE);
const idmSchemaProperties = readJson(
  process.env.FAKE_AM_IDM_SCHEMA_PROPERTIES_FILE
);
const managedObjects = readJson(process.env.FAKE_AM_MANAGED_OBJECTS_FILE);
const managedObjectsStore = process.env.FAKE_AM_MANAGED_OBJECTS_STORE === '1';
const failRequests = JSON.parse(process.env.FAKE_AM_FAIL_REQUESTS ?? '[]');
let cookieDomains = readJson(process.env.FAKE_AM_COOKIE_DOMAINS_FILE);
const telemetry = readJson(process.env.FAKE_AM_TELEMETRY_FILE);
const answerRequests = JSON.parse(
  process.env.FAKE_AM_ANSWER_REQUESTS ?? '[]'
);
const contentSecurityPolicy = readJson(process.env.FAKE_AM_CSP_FILE);
const recordHeaders = (process.env.FAKE_AM_RECORD_HEADERS ?? '')
  .toLowerCase()
  .split(',')
  .filter(Boolean);
const internalRoles = readJson(process.env.FAKE_AM_INTERNAL_ROLES_FILE);
// the circles of trust of each realm (FAKE_AM_CIRCLES_OF_TRUST_FILE), which a DELETE changes
const circlesOfTrust = readJson(process.env.FAKE_AM_CIRCLES_OF_TRUST_FILE);
const directConfiguration = readJson(
  process.env.FAKE_AM_DIRECT_CONFIGURATION_FILE
);
// how many state reads the fake has answered, which picks the next scripted answer
let directConfigurationStateReads = 0;
const promotionScript = readJson(process.env.FAKE_AM_PROMOTION_FILE);
// what the promotion API holds: the lock, the scripted requests still to come and the work that runs
const promotion = promotionScript && {
  lock: { result: 'unlocked', ...promotionScript.lock },
  runs: {
    promote: [...(promotionScript.promote ?? [])],
    rollback: [...(promotionScript.rollback ?? [])],
  },
  current: undefined,
  lockReads: 0,
  statusReads: 0,
  lockPollsLeft: 0,
  unlockPollsLeft: 0,
};
const emptyCollections = process.env.FAKE_AM_EMPTY_COLLECTIONS === '1';
const acceptWrites = process.env.FAKE_AM_ACCEPT_WRITES === '1';
const idmConfigWrites = process.env.FAKE_AM_IDM_CONFIG_WRITES === '1';
const logApiKeys = readJson(process.env.FAKE_AM_LOG_API_KEYS_FILE);
const logEvents = readJson(process.env.FAKE_AM_LOG_EVENTS_FILE);
const oauth2Clients = (process.env.FAKE_AM_OAUTH2_CLIENTS ?? '')
  .split(',')
  .filter(Boolean);
const cimdProfileIds = process.env.FAKE_AM_OAUTH_CIMD_PROFILES;
const cimdProfiles = new Map();
for (const _id of (cimdProfileIds ?? '').split(',').filter(Boolean)) {
  cimdProfiles.set(_id.toLowerCase(), {
    _id,
    _rev: '-1',
    _type: { _id: 'CIMDProfile', name: 'CIMD Profile', collection: true },
    cimdConfig: {
      cimdClientIdUrlPatterns: [`https://${_id}.example.com/*`],
      cimdSsrfProtectionEnabled: true,
    },
  });
}
const trustedJwtIssuerIds = process.env.FAKE_AM_OAUTH_ISSUERS;
const trustedJwtIssuers = new Map();
for (const _id of (trustedJwtIssuerIds ?? '').split(',').filter(Boolean)) {
  trustedJwtIssuers.set(_id, {
    _id,
    _rev: '-1',
    _type: {
      _id: 'TrustedJwtIssuer',
      name: 'OAuth2 Trusted JWT Issuer',
      collection: true,
    },
    issuer: `https://${_id}.example.com`,
    allowedSubjects: [],
    consentedScopesClaim: 'scope',
  });
}
// the read of one object wraps every property, as AM does
const wrapJwtIssuer = (object) =>
  Object.fromEntries(
    Object.entries(object).map(([key, value]) =>
      key.startsWith('_') ||
      (value && typeof value === 'object' && 'inherited' in value)
        ? [key, value]
        : [key, { inherited: false, value }]
    )
  );
const scripts = (process.env.FAKE_AM_SCRIPTS ?? '').split(',').filter(Boolean);
// the stateful store of the scripts (FAKE_AM_SCRIPTS_FILE): a delete or a PUT changes it. A list is the scripts of every realm, an object
// holds the scripts of each realm under its name (`/` is the root realm). `text` is the plain text of a script; any other member is kept
const scriptOf = (entry, index) => {
  const { text, ...script } = typeof entry === 'string' ? { name: entry } : entry;
  return {
    _id: `0000000${index + 1}-aaaa-bbbb-cccc-dddddddddddd`,
    name: script.name,
    description: '',
    default: false,
    language: 'JAVASCRIPT',
    context: 'SOCIAL_IDP_PROFILE_TRANSFORMATION',
    script: Buffer.from(text ?? '// nothing').toString('base64'),
    ...script,
  };
};
const scriptFile = readJson(process.env.FAKE_AM_SCRIPTS_FILE);
const scriptStore = Array.isArray(scriptFile)
  ? scriptFile.map(scriptOf)
  : scriptFile &&
    Object.fromEntries(
      Object.entries(scriptFile).map(([realm, list]) => [realm, list.map(scriptOf)])
    );
const idList = (value) =>
  value === undefined ? undefined : value.split(',').filter(Boolean);
const secrets = idList(process.env.FAKE_AM_SECRETS);
// the stateful store of the environment secrets (FAKE_AM_ESV_SECRETS_FILE): the writes change it
const esvSecretStore = readJson(process.env.FAKE_AM_ESV_SECRETS_FILE);
const variables = idList(process.env.FAKE_AM_VARIABLES);
// the stateful store of the environment variables (FAKE_AM_VARIABLES_FILE): a PUT changes it
const variableStore = readJson(process.env.FAKE_AM_VARIABLES_FILE)?.map(
  (variable) => ({ ...variable })
);
const telemetryLimit = Number(process.env.FAKE_AM_TELEMETRY_LIMIT) || 0;
const services = idList(process.env.FAKE_AM_SERVICES);
// the stateful store of the services of each realm (FAKE_AM_SERVICES_FILE): a delete changes it
const realmServices = readJson(process.env.FAKE_AM_SERVICES_FILE);
const serviceAccounts = idList(process.env.FAKE_AM_SERVICE_ACCOUNTS);
const secretStores = readJson(process.env.FAKE_AM_SECRET_STORES_FILE);
const authnSettings = readJson(process.env.FAKE_AM_AUTHN_SETTINGS_FILE);
const agentTypes = idList(process.env.FAKE_AM_AGENT_TYPES);
// the agents and OAuth2 clients of each realm (FAKE_AM_AGENTS_FILE), which a PUT changes
const agentCollections = readJson(process.env.FAKE_AM_AGENTS_FILE);
// the profiles of FAKE_AM_CIMD_PROFILES_FILE (a list that the `oauth cimd` tests
// read, store and delete); FAKE_AM_OAUTH_CIMD_PROFILES keeps its own map above
const cimdProfileList = readJson(process.env.FAKE_AM_CIMD_PROFILES_FILE);
const cimdRootDenied = process.env.FAKE_AM_CIMD_ROOT_DENIED === '1';
const cimdCompleteOnCreate =
  process.env.FAKE_AM_CIMD_COMPLETE_ON_CREATE === '1';
// the top-level attributes of an OAuth2 trusted JWT issuer that AM accepts (it lists them in the
// detail of the 400 that it answers for any other); _id and _type are not among them
const TRUSTED_JWT_ISSUER_ATTRIBUTES = [
  'agentgroup',
  'allowedSubjects',
  'consentedScopesClaim',
  'issuer',
  'jwkSet',
  'jwkStoreCacheMissCacheTime',
  'jwksCacheTimeout',
  'jwksUri',
  'resourceOwnerIdentityClaim',
];

const CLOUD_NOT_AVAILABLE = {
  code: 403,
  reason: 'Forbidden',
  message:
    'This operation is not available in PingOne Advanced Identity Cloud.',
};

/** A property that is wrapped already (a file that a pull wrote and a push sent back stays as it is). */
function isWrappedMember(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'inherited' in value
  );
}

/** The CIMD profile the way a read by id answers it: the members of the groups wrapped. */
function wrapCimdProfile(profile) {
  const wrapped = {};
  for (const [key, value] of Object.entries(profile)) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      key.endsWith('Config') &&
      key !== 'overrideOAuth2ClientConfig'
    ) {
      wrapped[key] = Object.fromEntries(
        Object.entries(value).map(([member, memberValue]) => [
          member,
          memberValue === null
            ? { inherited: false }
            : isWrappedMember(memberValue)
              ? memberValue
              : { inherited: false, value: memberValue },
        ])
      );
    } else {
      wrapped[key] = value;
    }
  }
  return wrapped;
}
// a GET of a node of FAKE_AM_JOURNEYS_FILE answers it, else it is a node that the tenant does not have
const journeyNodeReads = process.env.FAKE_AM_JOURNEY_NODE_READS === '1';
const enforceJourneyReferences =
  process.env.FAKE_AM_ENFORCE_JOURNEY_REFERENCES === '1';
/** The value of a setting that is plain or wrapped as `{ inherited, value }`. */
const settingValue = (value) =>
  value !== null && typeof value === 'object' ? value.value : value;
/**
 * What still names a journey of a realm, for the delete that AM refuses while
 * something does: an OAuth2 client of that realm or a SAML provider. Returns a
 * line, or undefined.
 */
function holderOfJourney(id, inRealm) {
  for (const [realm, types] of Object.entries(agentCollections ?? {})) {
    if (realm !== inRealm) continue;
    for (const client of types?.OAuth2Client ?? []) {
      if (settingValue(client.advancedOAuth2ClientConfig?.treeName) === id) {
        return `the OAuth2 client '${client._id}' of realm ${realm}`;
      }
    }
  }
  for (const provider of samlProviders?.values() ?? []) {
    const advanced = provider.config?.serviceProvider;
    if (
      advanced?.advanced?.treeConfiguration?.treeName === id ||
      advanced?.assertionProcessing?.redirectTreeConfiguration
        ?.redirectTreeName === id
    ) {
      return `the SAML provider '${provider.entityId}'`;
    }
  }
  return undefined;
}
const journeys = (() => {
  const wanted = readJson(process.env.FAKE_AM_JOURNEYS_FILE);
  return wanted
    ? new Map(Object.entries(wanted).map(([id, nodes]) => [id, { ...nodes }]))
    : undefined;
})();
const orphanNodes = (() => {
  const wanted = readJson(process.env.FAKE_AM_NODES_FILE);
  return wanted ? new Map(Object.entries(wanted)) : undefined;
})();
// the trees and nodes of each realm (FAKE_AM_JOURNEY_STORE_FILE), which a PUT changes
const journeyStore = (() => {
  const wanted = readJson(process.env.FAKE_AM_JOURNEY_STORE_FILE);
  if (!wanted) return undefined;
  return new Map(
    Object.entries(wanted).map(([realm, { trees = [], nodes = [] }]) => [
      realm,
      {
        trees: new Map(trees.map((tree) => [tree._id, structuredClone(tree)])),
        nodes: new Map(
          nodes.map((node) => [
            `${node._type._id}/${node._id}`,
            structuredClone(node),
          ])
        ),
      },
    ])
  );
})();
const samlProviders = (() => {
  const wanted = readJson(process.env.FAKE_AM_SAML_FILE);
  return wanted
    ? new Map(
        wanted.map(({ location, entityId, config }) => {
          const id64 = Buffer.from(entityId).toString('base64url');
          return [id64, { id64, location, entityId, config, revision: 1 }];
        })
      )
    : undefined;
})();
const accessToken =
  process.env.FAKE_AM_ACCESS_TOKEN ?? 'fake-service-account-token';
const sessionToken = process.env.FAKE_AM_SESSION_TOKEN ?? 'fake-token';
let cimdRevision = 0;
const trees =
  process.env.FAKE_AM_TREES === undefined
    ? undefined
    : process.env.FAKE_AM_TREES.split(',').filter(Boolean);

/** An issuer as a read by id answers it: every setting wrapped, `value` missing when it is not set. */
function wrapIssuer(issuer) {
  return Object.fromEntries(
    Object.entries(issuer).map(([key, value]) => [
      key,
      key.startsWith('_') || key === 'agentgroup'
        ? value
        : value === null || value === undefined
          ? { inherited: false }
          : { inherited: false, value },
    ])
  );
}

/** The issuer a request body holds, with its wrapped settings made plain again. */
function plainIssuer(id, body) {
  return {
    ...Object.fromEntries(
      Object.entries(body).map(([key, value]) => [
        key,
        value && typeof value === 'object' && 'inherited' in value
          ? (value.value ?? null)
          : value,
      ])
    ),
    _id: id,
  };
}

/** The users an IDM or AM `_queryFilter` of the shapes above selects. */
function selectUsers(filter) {
  if (filter === 'true') return users;
  const terms = [...filter.matchAll(/(\w+) (sw|co|eq) "((?:[^"\\]|\\.)*)"/g)];
  return users.filter((user) =>
    terms.some(([, field, operator, quoted]) => {
      const wanted = quoted.replace(/\\(.)/g, '$1').toLowerCase();
      const have = String(
        field === 'uid'
          ? user.userName
          : field === 'cn'
            ? `${user.givenName} ${user.sn}`
            : (user[field] ?? '')
      ).toLowerCase();
      if (operator === 'co') return have.includes(wanted);
      return operator === 'eq' ? have === wanted : have.startsWith(wanted);
    })
  );
}
/**
 * Answers a request for the AM services of a realm or the global ones (`.../services...`) from
 * the store of FAKE_AM_SERVICES_FILE, or returns false when the request is not one or there is no
 * such store. `send(status, payload)` writes the answer.
 */
function serveRealmServices(req, send) {
  if (!realmServices) return false;
  const [path, query = ''] = req.url.split('?');
  const route = path.match(
    /\/json\/(global-config|realms\/root(?:\/realms\/[^/]+)*\/realm-config)\/services(?:\/(.*))?$/
  );
  if (!route) return false;
  const notFound = () =>
    send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
  const page = (result) => ({
    result,
    resultCount: result.length,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  });
  const names = [...route[1].matchAll(/\/realms\/([^/]+)/g)].map(
    ([, name]) => name
  );
  const realm = names.length > 0 ? names.join('/') : '/';
  const list =
    route[1] === 'global-config'
      ? realmServices.global
      : realmServices.realms?.[realm];
  if (!list) {
    notFound();
    return true;
  }
  const decode = (text) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  const nextDescendents = query.includes('_action=nextdescendents');
  // an id with a slash in it (a tenant may list one) is the service that the whole rest of the path names
  const whole = list.find(({ _id }) => _id === decode(route[2] ?? ''));
  const [rawId, ...splitTail] = (route[2] ?? '').split('/');
  const tail = whole ? [] : splitTail;
  const service = whole ?? list.find(({ _id }) => _id === decode(rawId));
  if (route[2] === undefined) {
    if (req.method !== 'POST' || !nextDescendents) return false;
    send(
      200,
      page(
        list.map(({ _id }) => ({
          _id,
          name: _id,
          _type: { _id, name: _id, collection: true },
        }))
      )
    );
    return true;
  }
  if (tail.length === 0 && req.method === 'GET') {
    if (!service) {
      notFound();
    } else {
      // `body` is what the service holds besides its identity (the settings that a real tenant answers with)
      send(200, {
        _id: '',
        _rev: '1',
        _type: { _id: service._id, name: service._id, collection: true },
        ...(service.body ?? {}),
      });
    }
    return true;
  }
  if (tail.length === 0 && req.method === 'POST' && nextDescendents) {
    if (!service) {
      notFound();
    } else if ((realmServices.unavailable ?? []).includes(service._id)) {
      send(403, CLOUD_NOT_AVAILABLE);
    } else {
      send(200, page(service.nextDescendents ?? []));
    }
    return true;
  }
  if (req.method !== 'DELETE') return false;
  if (!service) {
    notFound();
    return true;
  }
  if (tail.length === 0 && service.singleton) {
    // AM does not delete a singleton service, such as the global CorsService
    send(400, {
      code: 400,
      reason: 'Bad Request',
      message: 'The singleton resource cannot be deleted',
    });
    return true;
  }
  if (tail.length === 0) {
    // the service goes with the next descendents it still has
    list.splice(list.indexOf(service), 1);
    send(200, { _id: service._id });
    return true;
  }
  const descendents = service.nextDescendents ?? [];
  const type = decode(tail[0]);
  const descendentId = decode(tail.slice(1).join('/'));
  const index = descendents.findIndex(
    (descendent) =>
      descendent._id === descendentId && descendent._type?._id === type
  );
  if (index < 0) {
    notFound();
  } else {
    descendents.splice(index, 1);
    send(200, {});
  }
  return true;
}
/**
 * Answers a request for the AI agent collection (`.../realm-config/agents/AIAgent`
 * and `.../AIAgent/<id>`) from `aiAgents`, or returns false when the request is not
 * one. `send(status, payload)` writes the answer.
 */
function serveAiAgents(req, body, send) {
  const route = req.url
    .split('?')[0]
    .match(/\/realm-config\/agents\/AIAgent(?:\/([^/]+))?$/);
  if (!aiAgents || !route) return false;
  const notFound = { code: 404, reason: 'Not Found', message: 'Not Found' };
  const id = route[1] && decodeURIComponent(route[1]);
  const index = aiAgents.findIndex(({ _id }) => _id === id);
  if (!id && req.method === 'GET') {
    // `_queryFilter=true` selects every agent, `_id eq '<id>'` the one with that id
    const filter = new URL(req.url, 'http://fake').searchParams.get(
      '_queryFilter'
    );
    const byId = filter?.match(/^_id eq '(.*)'$/);
    const result = byId
      ? aiAgents.filter(({ _id }) => _id === byId[1])
      : aiAgents;
    send(200, {
      result,
      resultCount: result.length,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'EXACT',
      totalPagedResults: result.length,
      remainingPagedResults: -1,
    });
  } else if (id && req.method === 'GET') {
    send(index < 0 ? 404 : 200, index < 0 ? notFound : aiAgents[index]);
  } else if (id && req.method === 'PUT') {
    const stored = { ...(body ? JSON.parse(body) : {}), _id: id, _rev: '1' };
    if (index < 0) aiAgents.push(stored);
    else aiAgents[index] = stored;
    send(index < 0 ? 201 : 200, stored);
  } else if (id && req.method === 'DELETE') {
    if (index < 0) send(404, notFound);
    else send(200, aiAgents.splice(index, 1)[0]);
  } else {
    return false;
  }
  return true;
}
/**
 * Answers a request of an Identity Governance tenant (the service account scopes, the workflows and the request form assignments)
 * from `igaWorkflows`, or returns false when the request is not one of those or the tenant has no IGA. `send(status, payload)`
 * writes the answer.
 */
function serveIga(req, send) {
  if (!igaWorkflows) return false;
  const { pathname } = new URL(req.url, 'http://fake');
  const page = (result) => ({
    result,
    resultCount: result.length,
    totalCount: result.length,
  });
  if (
    req.method === 'GET' &&
    pathname === '/environment/scopes/service-accounts'
  ) {
    send(200, [{ scope: 'fr:iga:*', description: 'All Governance APIs' }]);
    return true;
  }
  if (req.method === 'GET' && pathname === '/iga/governance/workflow') {
    send(200, page(igaWorkflows));
    return true;
  }
  if (
    req.method === 'GET' &&
    pathname === '/iga/governance/requestFormAssignments'
  ) {
    send(200, page([]));
    return true;
  }
  const one = pathname.match(
    /^\/iga\/governance\/workflow\/([^/]+)\/(draft|published)$/
  );
  if (one && req.method === 'DELETE') {
    const id = decodeURIComponent(one[1]);
    const index = igaWorkflows.findIndex(
      (workflow) => workflow.id === id && workflow.status === one[2]
    );
    if (index < 0) {
      send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
    } else {
      igaWorkflows.splice(index, 1);
      send(200, { message: `Definition with id:${id} deleted successfully` });
    }
    return true;
  }
  return false;
}
/**
 * Answers a request for the policies, policy sets (`applications`) and resource types of a realm from `authz`,
 * or returns false when the request is not one of those or the realm is not in it. `send(status, payload)`
 * writes the answer.
 */
function serveAuthz(req, send) {
  if (!authz) return false;
  const { pathname, searchParams } = new URL(req.url, 'http://fake');
  const route = pathname.match(
    /\/json\/realms\/root(?:\/realms\/([^/]+))?\/(policies|applications|resourcetypes)(?:\/([^/]+))?$/
  );
  if (!route) return false;
  const realm = route[1] ? decodeURIComponent(route[1]) : '/';
  const store = authz[realm];
  if (!store) return false;
  // what each collection is called in the file, what identifies an object, and what the library's own filter leaves out
  const types = {
    policies: { list: 'policies', key: '_id', hidden: undefined },
    applications: {
      list: 'policySets',
      key: 'name',
      hidden: 'sunAMDelegationService',
    },
    resourcetypes: {
      list: 'resourceTypes',
      key: 'uuid',
      hidden: 'Delegation Service',
    },
  };
  const type = types[route[2]];
  store[type.list] ??= [];
  const objects = store[type.list];
  const id = route[3] && decodeURIComponent(route[3]);
  const notFound = { code: 404, reason: 'Not Found', message: 'Not Found' };
  const index = id ? objects.findIndex((object) => object[type.key] === id) : -1;
  if (!id && req.method === 'GET' && searchParams.get('_queryFilter')) {
    const filter = searchParams.get('_queryFilter');
    const byApplication = filter.match(/^applicationName eq "(.*)"$/);
    const result = objects.filter(
      (object) =>
        (!type.hidden || object.name !== type.hidden) &&
        (!byApplication || object.applicationName === byApplication[1])
    );
    send(200, {
      result,
      resultCount: result.length,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'EXACT',
      totalPagedResults: result.length,
      remainingPagedResults: -1,
    });
  } else if (id && req.method === 'GET') {
    send(index < 0 ? 404 : 200, index < 0 ? notFound : objects[index]);
  } else if (id && req.method === 'DELETE') {
    send(index < 0 ? 404 : 200, index < 0 ? notFound : objects.splice(index, 1)[0]);
  } else {
    return false;
  }
  return true;
}
/**
 * Answers a request for the agents of a realm (`.../realm-config/agents`, `.../agents/<AgentType>` and
 * `.../agents/<AgentType>/<id>`) from `agentCollections`, or returns false when the request is not one
 * of those or the realm or the type is not in it. `send(status, payload)` writes the answer.
 */
function serveAgentCollections(req, body, send) {
  if (!agentCollections) return false;
  const { pathname, searchParams } = new URL(req.url, 'http://fake');
  const route = pathname.match(
    /\/json\/realms\/root(?:\/realms\/([^/]+))?\/realm-config\/agents(?:\/([^/]+)(?:\/([^/]+))?)?$/
  );
  if (!route) return false;
  const realm = route[1] ? decodeURIComponent(route[1]) : '/';
  const type = route[2] && decodeURIComponent(route[2]);
  const id = route[3] && decodeURIComponent(route[3]);
  const types = agentCollections[realm];
  if (!types) return false;
  const notFound = { code: 404, reason: 'Not Found', message: 'Not Found' };
  const typeOf = (name) => ({ _id: name, name, collection: true });
  const page = (result) => ({
    result,
    resultCount: result.length,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'EXACT',
    totalPagedResults: result.length,
    remainingPagedResults: -1,
  });
  if (!type) {
    if (
      req.method === 'POST' &&
      searchParams.get('_action') === 'getAllTypes'
    ) {
      // a realm that serves AI agents (FAKE_AM_AI_AGENTS_FILE) offers their type, as AM does
      const names = Object.keys(types);
      if (aiAgents && !names.includes('AIAgent')) names.push('AIAgent');
      send(200, page(names.map(typeOf)));
      return true;
    }
    return false;
  }
  const objects = types[type];
  if (!objects) return false;
  const index = id ? objects.findIndex(({ _id }) => _id === id) : -1;
  if (!id && req.method === 'GET' && searchParams.get('_queryFilter')) {
    // with `_pageSize` one page, and the offset of the next one as its cookie
    const size = Number(searchParams.get('_pageSize')) || objects.length;
    const start = Number(searchParams.get('_pagedResultsCookie')) || 0;
    const end = start + size;
    send(200, {
      ...page(
        objects
          .slice(start, end)
          .map((object) => ({ ...object, _type: typeOf(type) }))
      ),
      pagedResultsCookie: end < objects.length ? String(end) : null,
    });
  } else if (id && req.method === 'GET') {
    send(
      index < 0 ? 404 : 200,
      index < 0
        ? notFound
        : // with the references enforced an OAuth2 client is read as AM answers it, every setting of a section wrapped
          type === 'OAuth2Client' && enforceJourneyReferences
          ? wrapCimdProfile({ ...objects[index], _type: typeOf(type) })
          : wrapJwtIssuer({ ...objects[index], _type: typeOf(type) })
    );
  } else if (id && req.method === 'PUT') {
    const { _rev, _type, ...posted } = body ? JSON.parse(body) : {};
    const stored = { ...posted, _id: id };
    if (index < 0) objects.push(stored);
    else objects[index] = stored;
    send(index < 0 ? 201 : 200, { ...stored, _rev: '1', _type: typeOf(type) });
  } else if (id && req.method === 'DELETE') {
    send(
      index < 0 ? 404 : 200,
      index < 0
        ? notFound
        : { ...objects.splice(index, 1)[0], _type: typeOf(type) }
    );
  } else {
    return false;
  }
  return true;
}
const LOCK_DESCRIPTIONS = {
  unlocked: 'Environment unlocked',
  locking: 'Environment lock in progress',
  locked: 'Environment locked',
  unlocking: 'Environment unlock in progress',
  error: 'Environment lock error',
};

/** The lock the way the lock state read answers it. */
function promotionLockState() {
  const { result, promotionId } = promotion.lock;
  const environment = {
    ...(promotionId ? { promotionId } : {}),
    proxyState: result === 'unlocked' ? 'unlocked' : 'locked',
    state: result,
  };
  return {
    description: LOCK_DESCRIPTIONS[result] ?? result,
    lowerEnv: environment,
    ...(promotionId ? { promotionId } : {}),
    result,
    upperEnv: environment,
  };
}

/** The promotion status the way a read answers it, the script's members over the filled-in ones. */
function promotionStatus(scripted, type) {
  const { result, promotionId } = promotion.lock;
  return {
    blockingError: false,
    globalLock: result === 'unlocked' ? 'UNLOCKED' : 'LOCKED',
    ...(promotionId ? { promotionId } : {}),
    timeStamp: new Date().toISOString(),
    type,
    ...scripted,
  };
}

/**
 * Answers a request for the environment promotion API (`/environment/promotion/...`,
 * and the service account scopes) from `promotion`, or returns false when the
 * request is not one. `send(status, payload)` writes the answer.
 */
function servePromotion(req, body, send) {
  if (!promotion) return false;
  const { pathname } = new URL(req.url, 'http://fake');
  const failed = {
    code: 500,
    reason: 'Internal Server Error',
    message: 'fake tenant operation failed',
  };
  if (
    req.method === 'GET' &&
    pathname === '/environment/scopes/service-accounts'
  ) {
    send(200, [
      {
        scope: 'fr:idc:promotion:*',
        description: 'All promotion APIs',
        childScopes: [
          { scope: 'fr:idc:promotion:read', description: 'Read promotions' },
        ],
      },
    ]);
    return true;
  }
  const base = '/environment/promotion/';
  if (!pathname.startsWith(base)) return false;
  const route = pathname.slice(base.length);
  if (req.method === 'GET' && route === 'lock/state') {
    promotion.lockReads += 1;
    const hook = promotionScript.onLockRead?.[String(promotion.lockReads)];
    if (hook) promotion.lock = { ...hook };
    const stored = promotion.lock;
    if (promotion.lockPollsLeft > 0) {
      promotion.lockPollsLeft -= 1;
      promotion.lock = { result: 'locking', promotionId: stored.promotionId };
    } else if (promotion.unlockPollsLeft > 0) {
      promotion.unlockPollsLeft -= 1;
      promotion.lock = {
        result: 'unlocking',
        promotionId: promotion.unlockingId,
      };
    }
    const answer = promotionLockState();
    promotion.lock = stored;
    send(200, answer);
  } else if (req.method === 'POST' && route === 'lock') {
    const refuse = promotionScript.lockRequest;
    if (promotion.lock.result !== 'unlocked') {
      send(409, {
        code: 409,
        reason: 'Conflict',
        message: 'The environment is already locked.',
      });
    } else if (refuse === 'refuse') {
      send(500, failed);
    } else if (refuse === 'conflict') {
      promotion.lock = {
        result: 'locked',
        promotionId: promotionScript.foreignLockId ?? 'fake-foreign-lock',
      };
      send(409, {
        code: 409,
        reason: 'Conflict',
        message: 'The environment is already locked.',
      });
    } else {
      const promotionId = promotionScript.lockId ?? 'fake-promotion-lock';
      promotion.lock = { result: 'locked', promotionId };
      promotion.lockPollsLeft = promotionScript.lockPolls ?? 0;
      if (refuse === 'refuse-but-lock') send(500, failed);
      else
        send(202, {
          description: LOCK_DESCRIPTIONS.locking,
          promotionId,
          result: 'locking',
        });
    }
  } else if (req.method === 'DELETE' && route.startsWith('lock/')) {
    const promotionId = decodeURIComponent(route.slice('lock/'.length));
    if (promotionScript.unlockRequest === 'refuse') {
      send(500, failed);
    } else if (promotion.lock.promotionId !== promotionId) {
      send(409, {
        code: 409,
        reason: 'Conflict',
        message: 'The promotion id does not match the lock.',
      });
    } else {
      promotion.lock = { result: 'unlocked' };
      promotion.unlockPollsLeft = promotionScript.unlockPolls ?? 0;
      promotion.unlockingId = promotionId;
      send(202, {
        description: LOCK_DESCRIPTIONS.unlocking,
        promotionId,
        result: 'unlocking',
      });
    }
  } else if (req.method === 'GET' && route === 'promote') {
    const { current } = promotion;
    if (!current) {
      const before = promotionScript.status ?? {
        status: 'READY',
        message: 'Environment ready for promotion',
      };
      const answer = Array.isArray(before)
        ? before[Math.min(promotion.statusReads, before.length - 1)]
        : before;
      promotion.statusReads += 1;
      send(200, promotionStatus(answer, 'promotion'));
    } else {
      const answer =
        current.statuses[Math.min(current.reads, current.statuses.length - 1)];
      current.reads += 1;
      send(200, promotionStatus(answer, current.type));
    }
  } else if (
    req.method === 'POST' &&
    (route === 'promote' || route === 'rollback')
  ) {
    const run = promotion.runs[route].shift();
    if (!run) {
      send(409, {
        code: 409,
        reason: 'Conflict',
        message: 'The fake tenant has no scripted run left for this request.',
      });
    } else if (run.request === 'refuse') {
      send(500, failed);
    } else {
      promotion.current = {
        type: route === 'rollback' ? 'rollback' : 'promotion',
        statuses: run.statuses ?? [
          { status: 'READY', message: 'Promotion completed' },
        ],
        reads: 0,
      };
      send(202, {
        result:
          route === 'rollback'
            ? 'Rollback process initiated successfully'
            : 'Promotion process initiated successfully',
      });
    }
  } else {
    return false;
  }
  return true;
}

/**
 * The object reduced to what a `_fields` parameter asks for: its `_id`, the members named in `keep`
 * and the top-level fields named in the parameter (`*` and JSON pointers select nothing); a field
 * that the object does not have is not made up. Without `_fields` the object as it is.
 */
function selectFields(object, fieldsParameter, keep = []) {
  const fields = (fieldsParameter ?? '').split(',').filter(Boolean);
  if (fields.length === 0) return object;
  return Object.fromEntries(
    [...new Set(['_id', ...keep, ...fields])]
      .filter((name) => Object.hasOwn(object, name))
      .map((name) => [name, object[name]])
  );
}

/**
 * Answers the list of the IDM configuration objects (`GET /openidm/config?_queryFilter=...`) from
 * `idmEntities`, or returns false when the request is not one or there is no such store.
 * `send(status, payload)` writes the answer.
 */
function serveIdmConfigList(req, send) {
  const { pathname, searchParams } = new URL(req.url, 'http://fake');
  if (
    !idmEntities ||
    req.method !== 'GET' ||
    pathname !== '/openidm/config' ||
    !searchParams.has('_queryFilter')
  ) {
    return false;
  }
  const filter = searchParams.get('_queryFilter');
  // `true` selects every object, `_id sw '<prefix>'` the ones whose id starts with the prefix
  const prefix =
    filter === 'true' ? '' : filter.match(/^_id sw '([^']*)'$/)?.[1];
  if (prefix === undefined) {
    send(400, {
      code: 400,
      reason: 'Bad Request',
      message: `the fake tenant lists configuration objects by the filter true or _id sw '<prefix>' only, not: ${filter}`,
    });
    return true;
  }
  const result = Object.entries(idmEntities)
    .filter(([id]) => id.startsWith(prefix))
    .map(([id, entity]) =>
      selectFields({ _id: id, ...entity }, searchParams.get('_fields'))
    );
  send(200, {
    result,
    resultCount: result.length,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'EXACT',
    totalPagedResults: result.length,
    remainingPagedResults: -1,
  });
  return true;
}

/**
 * Answers the relationship schema property of a managed type (`GET` and `PUT
 * /openidm/schema/managed/<type>/properties/<property>`) from `idmSchemaProperties`, or returns false
 * when the request is not one, the method is neither, or there is no such store. `send(status,
 * payload)` writes the answer.
 */
function serveIdmSchemaProperty(req, body, send) {
  const { pathname } = new URL(req.url, 'http://fake');
  const route = pathname.match(
    /\/openidm\/schema\/managed\/([^/]+)\/properties\/([^/]+)$/
  );
  if (!idmSchemaProperties || !route || !['GET', 'PUT'].includes(req.method)) {
    return false;
  }
  const type = decodeURIComponent(route[1]);
  const property = decodeURIComponent(route[2]);
  if (req.headers['accept-api-version'] !== 'resource=2.0') {
    send(400, {
      code: 400,
      reason: 'Bad Request',
      message: 'the fake tenant serves the schema API of version 2.0 only',
    });
    return true;
  }
  if (req.method === 'PUT') {
    (idmSchemaProperties[type] ??= {})[property] = body ? JSON.parse(body) : {};
  }
  const held = idmSchemaProperties[type]?.[property];
  if (held === undefined) {
    send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
  } else {
    send(200, held);
  }
  return true;
}

/** A managed object as the fake answers it: with its `_id` and a `_rev`, its own or a hash of its content. */
function managedObjectAnswer(object) {
  return {
    _id: object._id,
    _rev: createHash('sha1').update(JSON.stringify(object)).digest('hex'),
    ...object,
  };
}

/**
 * Serves one object of a held type as a store (`FAKE_AM_MANAGED_OBJECTS_STORE`): `GET
 * /openidm/managed/<type>/<id>` (`404` for one that is not held, `_fields` as in the list) and `PUT` of
 * the same path, which replaces the object or creates it (`412` when `If-None-Match: *` names one that is
 * held). The store also lets the list take the filter `name eq '<name>'` (see `serveManagedObjects`).
 * Returns false when the request is not one of them or there is no such store.
 * `send(status, payload)` writes the answer.
 */
function serveManagedObject(req, body, send) {
  if (!managedObjects || !managedObjectsStore) return false;
  const { pathname, searchParams } = new URL(req.url, 'http://fake');
  const route = pathname.match(/\/openidm\/managed\/([^/]+)\/([^/]+)$/);
  if (!route || !Object.hasOwn(managedObjects, route[1])) return false;
  const objects = managedObjects[route[1]];
  const id = decodeURIComponent(route[2]);
  const at = objects.findIndex((object) => object._id === id);
  if (req.method === 'GET') {
    if (at < 0) {
      send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
    } else {
      send(
        200,
        selectFields(
          managedObjectAnswer(objects[at]),
          searchParams.get('_fields'),
          ['_rev']
        )
      );
    }
    return true;
  }
  if (req.method === 'PUT') {
    if (at >= 0 && req.headers['if-none-match'] === '*') {
      send(412, {
        code: 412,
        reason: 'Precondition Failed',
        message: 'the object exists',
      });
      return true;
    }
    const { _rev, ...posted } = body ? JSON.parse(body) : {};
    const stored = { ...posted, _id: id };
    if (at < 0) objects.push(stored);
    else objects[at] = stored;
    send(at < 0 ? 201 : 200, managedObjectAnswer(stored));
    return true;
  }
  return false;
}

/**
 * Answers the list of the managed objects of a type (`GET /openidm/managed/<type>?_queryFilter=true`)
 * from `managedObjects`, or returns false when the request is not one, the type is not held, or
 * there is no such store. With `FAKE_AM_MANAGED_OBJECTS_STORE` it also reads and writes one object
 * of a held type (see `serveManagedObject`). `send(status, payload)` writes the answer.
 */
function serveManagedObjects(req, body, send) {
  if (serveManagedObject(req, body, send)) return true;
  const { pathname, searchParams } = new URL(req.url, 'http://fake');
  const type = pathname.match(/\/openidm\/managed\/([^/]+)$/)?.[1];
  if (
    !managedObjects ||
    req.method !== 'GET' ||
    !type ||
    !Object.hasOwn(managedObjects, type) ||
    !searchParams.has('_queryFilter')
  ) {
    return false;
  }
  const refuse = (message) =>
    send(400, { code: 400, reason: 'Bad Request', message });
  // with the store a list is also narrowed to one name, as the read of an application by its name asks
  const filter = searchParams.get('_queryFilter');
  const named = managedObjectsStore
    ? filter.match(/^name eq '((?:[^'\\]|\\.)*)'$/)?.[1].replace(/\\(.)/g, '$1')
    : undefined;
  if (filter !== 'true' && named === undefined) {
    refuse('the fake tenant lists managed objects by the filter true only');
    return true;
  }
  const pageSize = searchParams.get('_pageSize');
  if (pageSize !== null && !/^[1-9]\d*$/.test(pageSize)) {
    refuse('the fake tenant takes a _pageSize that is a positive number only');
    return true;
  }
  const cookie = searchParams.get('_pagedResultsCookie');
  if (cookie !== null && !/^\d+$/.test(cookie)) {
    refuse(
      'the fake tenant takes the _pagedResultsCookie it answered with only'
    );
    return true;
  }
  const objects = managedObjects[type].filter(
    (object) => named === undefined || object.name === named
  );
  const offset = cookie === null ? 0 : Number(cookie);
  const end = pageSize === null ? objects.length : offset + Number(pageSize);
  const result = objects.slice(offset, end).map((object) =>
    selectFields(
      managedObjectAnswer(object),
      searchParams.get('_fields'),
      ['_rev']
    )
  );
  send(200, {
    result,
    resultCount: result.length,
    pagedResultsCookie: end < objects.length ? String(end) : null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  });
  return true;
}
/**
 * Serves the SAML circles of trust of a realm (`GET .../realm-config/federation/circlesoftrust?_queryFilter=true`, `GET` and `DELETE`
 * of `.../circlesoftrust/<id>`) from `circlesOfTrust`, or returns false when the request is not one or there is no such store or realm.
 * `send(status, payload)` writes the answer.
 */
function serveCirclesOfTrust(req, send) {
  if (!circlesOfTrust) return false;
  const { pathname, searchParams } = new URL(req.url, 'http://fake');
  const route = pathname.match(
    /\/json\/realms\/root(?:\/realms\/([^/]+))?\/realm-config\/federation\/circlesoftrust\/?([^/]*)$/
  );
  if (!route) return false;
  let realm;
  let id;
  try {
    realm = route[1] ? decodeURIComponent(route[1]) : '/';
    id = route[2] ? decodeURIComponent(route[2]) : undefined;
  } catch {
    // a path that cannot be decoded (a lone `%`) is a bad request, as it is for a server that routes by path: the fake goes on
    send(400, { code: 400, reason: 'Bad Request', message: 'Bad Request' });
    return true;
  }
  const held = circlesOfTrust[realm];
  if (!held) return false;
  const shown = (circle) => ({
    _id: circle._id,
    _rev: createHash('sha1').update(JSON.stringify(circle)).digest('hex'),
    ...circle,
    _type: { _id: 'circlesoftrust', name: 'Circle of Trust', collection: true },
  });
  if (id === undefined) {
    if (req.method !== 'GET' || !searchParams.has('_queryFilter')) return false;
    send(200, {
      result: held.map(shown),
      resultCount: held.length,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'EXACT',
      totalPagedResults: held.length,
      remainingPagedResults: -1,
    });
    return true;
  }
  const index = held.findIndex((circle) => circle._id === id);
  if (req.method === 'GET' || req.method === 'DELETE') {
    if (index < 0) {
      send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
    } else {
      send(200, shown(req.method === 'DELETE' ? held.splice(index, 1)[0] : held[index]));
    }
    return true;
  }
  return false;
}
/**
 * Serves the internal roles of IDM (`GET /openidm/internal/role?_queryFilter=true`, `DELETE
 * /openidm/internal/role/<id>`, and the replacing `PUT` of one) from `internalRoles`, or returns false when the request is not one or
 * there is no such store. `send(status, payload)` writes the answer.
 */
function serveInternalRoles(req, body, send) {
  const { pathname, searchParams } = new URL(req.url, 'http://fake');
  const match = pathname.match(/^\/openidm\/internal\/role(?:\/([^/]+))?$/);
  if (!internalRoles || !match) return false;
  const id = match[1] && decodeURIComponent(match[1]);
  if (req.method === 'DELETE' && id !== undefined) {
    const index = internalRoles.findIndex((role) => role._id === id);
    if (index >= 0) {
      send(200, internalRoles.splice(index, 1)[0]);
    } else {
      send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
    }
    return true;
  }
  if (req.method === 'PUT' && id !== undefined) {
    let posted;
    try {
      posted = JSON.parse(body);
    } catch {
      send(400, {
        code: 400,
        reason: 'Bad Request',
        message: 'the fake tenant takes an internal role as JSON',
      });
      return true;
    }
    const held = { ...posted, _id: id };
    const at = internalRoles.findIndex((role) => role._id === id);
    if (at === -1) internalRoles.push(held);
    else internalRoles[at] = held;
    send(200, {
      ...held,
      _rev: createHash('sha1').update(JSON.stringify(held)).digest('hex'),
    });
    return true;
  }
  if (req.method !== 'GET' || id !== undefined || !searchParams.has('_queryFilter')) {
    return false;
  }
  const refuse = (message) =>
    send(400, { code: 400, reason: 'Bad Request', message });
  if (searchParams.get('_queryFilter') !== 'true') {
    refuse('the fake tenant lists internal roles by the filter true only');
    return true;
  }
  const pageSize = searchParams.get('_pageSize');
  if (pageSize !== null && !/^[1-9]\d*$/.test(pageSize)) {
    refuse('the fake tenant takes a _pageSize that is a positive number only');
    return true;
  }
  const cookie = searchParams.get('_pagedResultsCookie');
  if (cookie !== null && !/^\d+$/.test(cookie)) {
    refuse(
      'the fake tenant takes the _pagedResultsCookie it answered with only'
    );
    return true;
  }
  const offset = cookie === null ? 0 : Number(cookie);
  const end = pageSize === null ? internalRoles.length : offset + Number(pageSize);
  const result = internalRoles.slice(offset, end).map((role) =>
    selectFields(
      {
        _id: role._id,
        _rev: createHash('sha1').update(JSON.stringify(role)).digest('hex'),
        ...role,
      },
      searchParams.get('_fields'),
      ['_rev']
    )
  );
  send(200, {
    result,
    resultCount: result.length,
    pagedResultsCookie: end < internalRoles.length ? String(end) : null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  });
  return true;
}
let step = 0;

const nameCallback = (prompt) => ({
  type: 'NameCallback',
  output: [{ name: 'prompt', value: prompt }],
  input: [{ name: 'IDToken1', value: '' }],
});
const passwordCallback = () => ({
  type: 'PasswordCallback',
  output: [{ name: 'prompt', value: 'Password' }],
  input: [{ name: 'IDToken2', value: '' }],
});

/** A secret of the store as the tenant answers it: everything but its versions. */
const esvSecretAnswer = ({ versions, ...secret }) => secret;

/** A version of a secret as the tenant answers it: never its value. */
const esvVersionAnswer = ({ valueBase64, createDate, ...version }) => ({
  createDate: createDate ?? '2020-01-01T00:00:00.000Z',
  ...version,
});

/** Serves the environment secrets of the store (FAKE_AM_ESV_SECRETS_FILE, see the head of this file). */
function serveEsvSecrets(req, pathname, body, send) {
  const notFound = () => send(404, { code: 404, message: 'not found' });
  const refused = (message) =>
    send(400, { code: 400, reason: 'Bad Request', message });
  const parts = pathname
    .split('/environment/secrets')[1]
    .split('/')
    .filter(Boolean)
    .map(decodeURIComponent);
  if (parts.length === 0) {
    return send(200, {
      result: esvSecretStore.map(esvSecretAnswer),
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'EXACT',
      totalPagedResults: esvSecretStore.length,
      remainingPagedResults: -1,
    });
  }
  const [id, part, number] = parts;
  const held = esvSecretStore.find((secret) => secret._id === id);
  if (part === undefined) {
    if (req.method === 'PUT') {
      if (held) return refused('Failed to create secret, the secret already exists');
      const { valueBase64, ...posted } = JSON.parse(body);
      const created = {
        _id: id,
        ...posted,
        activeVersion: '1',
        loadedVersion: '',
        loaded: false,
        lastChangeDate: '2020-01-01T00:00:00.000Z',
        versions: [
          { version: '1', status: 'ENABLED', loaded: false, valueBase64 },
        ],
      };
      esvSecretStore.push(created);
      return send(200, esvSecretAnswer(created));
    }
    if (!held) return notFound();
    if (req.method === 'DELETE') {
      esvSecretStore.splice(esvSecretStore.indexOf(held), 1);
    }
    return send(200, esvSecretAnswer(held));
  }
  if (!held || part !== 'versions') return notFound();
  if (number === undefined) {
    if (req.method === 'GET') {
      return send(200, held.versions.map(esvVersionAnswer));
    }
    const { valueBase64 } = JSON.parse(body);
    const active = held.versions.find(
      (version) => version.version === held.activeVersion
    );
    if (active && active.valueBase64 === valueBase64) {
      return send(200, esvVersionAnswer(active));
    }
    const created = {
      version: String(
        1 + Math.max(0, ...held.versions.map((v) => Number(v.version)))
      ),
      status: 'ENABLED',
      loaded: false,
      valueBase64,
    };
    held.versions.unshift(created);
    held.activeVersion = created.version;
    held.loaded = false;
    return send(200, esvVersionAnswer(created));
  }
  const version = held.versions.find((entry) => entry.version === number);
  if (!version) return notFound();
  if (req.method === 'DELETE') {
    if (number === held.activeVersion) {
      return refused('The active version cannot be destroyed');
    }
    version.status = 'DESTROYED';
  }
  return send(200, esvVersionAnswer(version));
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    if (recordPath) {
      const headers = Object.fromEntries(
        recordHeaders
          .filter((name) => req.headers[name] !== undefined)
          .map((name) => [name, req.headers[name]])
      );
      fs.appendFileSync(
        recordPath,
        JSON.stringify({
          method: req.method,
          url: req.url,
          body,
          ...(recordHeaders.length > 0 ? { headers } : {}),
        }) + '\n'
      );
    }
    const send = (status, payload) => {
      const answer = () => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (loginDelayMs > 0 && req.url.includes('/authenticate')) {
        setTimeout(answer, loginDelayMs);
      } else {
        answer();
      }
    };
    // a path that cannot be decoded (a lone `%`) is a bad request for any server that routes by path: the fake answers 400 and goes on
    try {
      decodeURIComponent(new URL(req.url, 'http://fake').pathname);
    } catch {
      return send(400, { code: 400, reason: 'Bad Request', message: 'Bad Request' });
    }
    const failing = failRequests.find((entry) => {
      if (req.method !== entry.method || !req.url.includes(entry.path)) {
        return false;
      }
      if (entry.nth === undefined) return true;
      // the entry counts the requests that match it, and fails the n-th only
      entry.seen = (entry.seen ?? 0) + 1;
      return entry.seen === entry.nth;
    });
    if (failing) {
      return send(500, {
        code: 500,
        reason: 'Internal Server Error',
        message: 'fake tenant operation failed',
        ...(failing.echo
          ? {
              detail: {
                echo: failing.echo.text.replace(
                  '@PADDING@',
                  'x'.repeat(failing.echo.padding ?? 0)
                ),
              },
            }
          : {}),
      });
    }
    const answering = answerRequests.find((entry) => {
      if (req.method !== entry.method || !req.url.includes(entry.path)) {
        return false;
      }
      if (entry.nth === undefined) return true;
      entry.seen = (entry.seen ?? 0) + 1;
      return entry.seen === entry.nth;
    });
    if (answering) {
      if (answering.text !== undefined) {
        res.writeHead(answering.status ?? 200, {
          'content-type': 'application/json',
          ...answering.headers,
        });
        return res.end(answering.text);
      }
      return send(answering.status ?? 200, answering.body ?? null);
    }
    if (
      logEvents &&
      req.method === 'GET' &&
      req.url.startsWith('/monitoring/logs/tail?')
    ) {
      const query = new URL(req.url, 'http://fake').searchParams;
      const sources = (query.get('source') ?? '').split(',');
      return send(200, {
        result: query.has('_pagedResultsCookie')
          ? []
          : logEvents.filter((event) => sources.includes(event.source)),
        pagedResultsCookie: 'fake-tail-cookie',
        remainingPagedResults: 0,
      });
    }
    if (logApiKeys && req.method === 'GET' && req.url === '/keys') {
      return send(200, { result: logApiKeys });
    }
    if (logApiKeys && req.method === 'GET' && req.url.startsWith('/keys/')) {
      const key = logApiKeys.find(
        ({ api_key_id }) => req.url === `/keys/${api_key_id}`
      );
      return send(key ? 200 : 404, key ?? {});
    }
    if (logApiKeys && req.url.includes('/oauth2/authorize')) {
      res.writeHead(302, { location: '/?code=fake-auth-code' });
      return res.end();
    }
    if (
      (serviceAccountLogin || logApiKeys) &&
      req.url.includes('/access_token')
    ) {
      if (
        process.env.FAKE_AM_GRANT_ERROR &&
        !body.includes('client_id=service-account')
      ) {
        return send(400, {
          error: 'invalid_grant',
          error_description: process.env.FAKE_AM_GRANT_ERROR,
        });
      }
      const accountScopes = directConfiguration?.accountScopes;
      if (accountScopes && body.includes('client_id=service-account')) {
        const asked = (new URLSearchParams(body).get('scope') ?? '')
          .split(' ')
          .filter(Boolean);
        const unsupported = asked.filter(
          (scope) => !accountScopes.includes(scope)
        );
        if (unsupported.length > 0 || asked.length === 0) {
          return send(400, {
            error: 'invalid_scope',
            error_description: asked.length
              ? `Unsupported scope for service account: ${unsupported.join(',')}`
              : 'Unknown/invalid scope(s)',
          });
        }
        return send(200, {
          access_token: [
            accessToken,
            ...(asked.includes('fr:idc:feature:read') ? ['feature-read'] : []),
            ...(asked.includes('fr:am:*') ? [] : ['no-am']),
          ].join('.'),
          token_type: 'Bearer',
          expires_in: 3600,
          scope: asked.join(' '),
        });
      }
      return send(200, {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: 3600,
        // a real token names its scopes, and the library refuses, before it sends it, a request that needs another
        ...(process.env.FAKE_AM_TOKEN_SCOPE
          ? { scope: process.env.FAKE_AM_TOKEN_SCOPE }
          : {}),
      });
    }
    if (serveAiAgents(req, body, send)) return;
    if (serveIga(req, send)) return;
    if (serveAuthz(req, send)) return;
    if (serveAgentCollections(req, body, send)) return;
    if (serveRealmServices(req, send)) return;
    if (servePromotion(req, body, send)) return;
    if (directConfiguration) {
      const route = new URL(req.url, 'http://fake').pathname;
      const session = '/environment/direct-configuration/session/';
      if (
        req.method === 'GET' &&
        route === '/environment/scopes/service-accounts'
      ) {
        return send(200, [
          {
            scope: 'fr:idc:direct-configuration:session:*',
            description:
              'All Direct Configuration Control Session management APIs',
            childScopes: [
              {
                scope: 'fr:idc:direct-configuration:session:read',
                description: 'Read Direct Configuration Control Session state',
              },
            ],
          },
        ]);
      }
      if (
        req.method === 'GET' &&
        route === '/environment/info' &&
        directConfiguration.info
      ) {
        return send(200, directConfiguration.info);
      }
      if (
        req.method === 'GET' &&
        route === '/environment/feature' &&
        directConfiguration.features
      ) {
        return send(200, { result: directConfiguration.features });
      }
      const starting = (status) => ({ percentComplete: 0, status });
      if (req.method === 'PUT' && route === `${session}init`) {
        return send(
          200,
          directConfiguration.init ?? starting('SESSION_INITIALISING')
        );
      }
      if (req.method === 'PUT' && route === `${session}apply`) {
        return send(
          200,
          directConfiguration.apply ?? starting('SESSION_APPLYING')
        );
      }
      if (req.method === 'PUT' && route === `${session}abort`) {
        return send(
          200,
          directConfiguration.abort ?? starting('SESSION_ABORTING')
        );
      }
      if (req.method === 'GET' && route === `${session}state`) {
        const states = directConfiguration.states ?? [
          { percentComplete: 100, status: 'NO_SESSION' },
        ];
        const answer =
          states[Math.min(directConfigurationStateReads, states.length - 1)];
        directConfigurationStateReads += 1;
        return send(200, answer);
      }
    }
    const issuerRoute = req.url
      .split('?')[0]
      .match(/\/realm-config\/agents\/TrustedJwtIssuer(?:\/([^/]+))?$/);
    if (trustedIssuers && issuerRoute) {
      const notFound = { code: 404, reason: 'Not Found', message: 'Not Found' };
      const id = issuerRoute[1] && decodeURIComponent(issuerRoute[1]);
      const index = trustedIssuers.findIndex(({ _id }) => _id === id);
      if (!id && req.method === 'GET') {
        return send(200, {
          result: trustedIssuers,
          resultCount: trustedIssuers.length,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'EXACT',
          totalPagedResults: trustedIssuers.length,
          remainingPagedResults: -1,
        });
      }
      if (id && req.method === 'GET') {
        return index < 0
          ? send(404, notFound)
          : send(200, wrapIssuer(trustedIssuers[index]));
      }
      if (id && req.method === 'PUT') {
        const posted = body ? JSON.parse(body) : {};
        if ('_rev' in posted) {
          return send(400, {
            code: 400,
            reason: 'Bad Request',
            message: 'Invalid attribute specified.',
            detail: { validAttributes: Object.keys(posted) },
          });
        }
        const stored = { ...plainIssuer(id, posted), _rev: '1' };
        if (index < 0) trustedIssuers.push(stored);
        else trustedIssuers[index] = stored;
        return send(index < 0 ? 201 : 200, wrapIssuer(stored));
      }
      if (id && req.method === 'DELETE') {
        if (index < 0) return send(404, notFound);
        const [removed] = trustedIssuers.splice(index, 1);
        return send(200, wrapIssuer(removed));
      }
    }
    if (issuer && req.url.includes('/realm-config/agents/TrustedJwtIssuer/')) {
      return send(200, {
        _id: decodeURIComponent(req.url.split('/TrustedJwtIssuer/')[1]).split(
          '?'
        )[0],
        issuer: issuer.issuer
          ? { inherited: false, value: issuer.issuer }
          : { inherited: false },
        allowedSubjects: { inherited: false, value: issuer.allowedSubjects },
      });
    }
    const pathname = new URL(req.url, 'http://fake').pathname;
    // the root realm of a Cloud tenant offers neither the type list nor the profiles
    const rootRealmOnly = /\/json\/realms\/root\/realm-config\//.test(pathname);
    if (
      agentTypes &&
      req.method === 'POST' &&
      pathname.endsWith('/realm-config/agents') &&
      new URL(req.url, 'http://fake').searchParams.get('_action') ===
        'getAllTypes'
    ) {
      if (cimdRootDenied && rootRealmOnly) {
        return send(403, CLOUD_NOT_AVAILABLE);
      }
      return send(200, {
        result: agentTypes.map((_id) => ({
          _id,
          name: `${_id} Agents`,
          collection: true,
        })),
        resultCount: agentTypes.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'NONE',
        totalPagedResults: -1,
        remainingPagedResults: -1,
      });
    }
    if (
      cimdProfileList &&
      pathname.includes('/realm-config/agents/CIMDProfile')
    ) {
      if (cimdRootDenied && rootRealmOnly) {
        return send(403, CLOUD_NOT_AVAILABLE);
      }
      const notFound = { code: 404, reason: 'Not Found', message: 'Not Found' };
      const collection = pathname.endsWith('/agents/CIMDProfile');
      const wanted = collection
        ? undefined
        : decodeURIComponent(pathname.split('/agents/CIMDProfile/')[1] ?? '');
      const position = collection
        ? -1
        : cimdProfileList.findIndex(
            (profile) => profile._id.toLowerCase() === wanted.toLowerCase()
          );
      if (collection && req.method === 'GET') {
        return send(200, {
          result: cimdProfileList,
          resultCount: cimdProfileList.length,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'EXACT',
          totalPagedResults: cimdProfileList.length,
          remainingPagedResults: -1,
        });
      }
      if (!collection && req.method === 'GET') {
        return position < 0
          ? send(404, notFound)
          : send(200, wrapCimdProfile(cimdProfileList[position]));
      }
      if (!collection && req.method === 'DELETE') {
        if (position < 0) return send(404, notFound);
        const [deleted] = cimdProfileList.splice(position, 1);
        return send(200, wrapCimdProfile(deleted));
      }
      if (!collection && req.method === 'PUT') {
        const posted = body ? JSON.parse(body) : {};
        if ('_rev' in posted) {
          return send(400, {
            code: 400,
            reason: 'Bad Request',
            message: 'Invalid attribute specified.',
          });
        }
        if (position >= 0 && req.headers['if-none-match'] === '*') {
          return send(412, {
            code: 412,
            reason: 'Precondition Failed',
            message: 'Precondition Failed',
          });
        }
        const stored = {
          _id: position >= 0 ? cimdProfileList[position]._id : wanted,
          _rev: String(++cimdRevision),
          ...Object.fromEntries(
            Object.entries(posted).filter(
              ([key]) => !['_id', '_rev', '_type'].includes(key)
            )
          ),
          _type: { _id: 'CIMDProfile', name: 'CIMD Profile', collection: true },
        };
        if (position < 0 && cimdCompleteOnCreate) {
          // the server fills in what a create left out
          stored.coreOAuth2ClientConfig = {
            status: 'Active',
            scopes: ['openid'],
            ...stored.coreOAuth2ClientConfig,
          };
          stored.overrideOAuth2ClientConfig = {
            issueRefreshToken: true,
            ...stored.overrideOAuth2ClientConfig,
          };
        }
        if (position >= 0) cimdProfileList[position] = stored;
        else cimdProfileList.push(stored);
        return send(position >= 0 ? 200 : 201, wrapCimdProfile(stored));
      }
    }
    if (
      oauth2Clients.length > 0 &&
      pathname.endsWith('/realm-config/agents/OAuth2Client')
    ) {
      return send(200, {
        result: oauth2Clients.map((_id) => ({ _id })),
        resultCount: oauth2Clients.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'EXACT',
        totalPagedResults: oauth2Clients.length,
        remainingPagedResults: -1,
      });
    }
    if (cimdProfileIds !== undefined) {
      const query = new URL(req.url, 'http://fake').searchParams;
      if (
        req.method === 'POST' &&
        pathname.endsWith('/realm-config/agents') &&
        query.get('_action') === 'getAllTypes'
      ) {
        return send(200, {
          result: [
            { _id: 'CIMDProfile', name: 'CIMD Profile', collection: true },
          ],
        });
      }
      if (req.method === 'GET' && pathname.endsWith('/agents/CIMDProfile')) {
        return send(200, {
          result: [...cimdProfiles.values()],
          resultCount: cimdProfiles.size,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'EXACT',
          totalPagedResults: cimdProfiles.size,
          remainingPagedResults: -1,
        });
      }
      const profilePath = pathname.split('/agents/CIMDProfile/');
      if (profilePath.length === 2) {
        const id = decodeURIComponent(profilePath[1]);
        const key = id.toLowerCase();
        if (req.method === 'PUT') {
          const posted = body ? JSON.parse(body) : {};
          if ('_rev' in posted) {
            return send(400, {
              code: 400,
              reason: 'Bad Request',
              message: 'Invalid attribute specified.',
            });
          }
          const created = !cimdProfiles.has(key);
          const stored = {
            // a created profile is completed with the server's defaults, an updated one is stored as sent
            ...(created
              ? { coreOAuth2ClientConfig: { redirectionUris: [] } }
              : {}),
            ...posted,
            _id: cimdProfiles.get(key)?._id ?? id,
            _rev: '-2',
            _type: {
              _id: 'CIMDProfile',
              name: 'CIMD Profile',
              collection: true,
            },
          };
          cimdProfiles.set(key, stored);
          return send(created ? 201 : 200, stored);
        }
        if (req.method === 'GET') {
          const stored = cimdProfiles.get(key);
          return stored
            ? send(200, wrapCimdProfile(stored))
            : send(404, {
                code: 404,
                reason: 'Not Found',
                message: 'Not Found',
              });
        }
        if (req.method === 'DELETE') {
          const stored = cimdProfiles.get(key);
          cimdProfiles.delete(key);
          return stored
            ? send(200, stored)
            : send(404, {
                code: 404,
                reason: 'Not Found',
                message: 'Not Found',
              });
        }
      }
    }
    if (trustedJwtIssuerIds !== undefined) {
      if (
        req.method === 'GET' &&
        pathname.endsWith('/agents/TrustedJwtIssuer')
      ) {
        return send(200, {
          result: [...trustedJwtIssuers.values()],
          resultCount: trustedJwtIssuers.size,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'EXACT',
          totalPagedResults: trustedJwtIssuers.size,
          remainingPagedResults: -1,
        });
      }
      const issuerPath = pathname.split('/agents/TrustedJwtIssuer/');
      if (issuerPath.length === 2) {
        const id = decodeURIComponent(issuerPath[1]);
        const notFound = () =>
          send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
        if (req.method === 'GET') {
          const stored = trustedJwtIssuers.get(id);
          return stored ? send(200, wrapJwtIssuer(stored)) : notFound();
        }
        if (req.method === 'PUT') {
          const posted = body ? JSON.parse(body) : {};
          if ('_rev' in posted) {
            return send(400, {
              code: 400,
              reason: 'Bad Request',
              message: 'Invalid attribute specified.',
            });
          }
          // AM refuses a top-level attribute it does not know and says which ones it accepts
          const unknown = Object.keys(posted).filter(
            (attribute) =>
              attribute !== '_id' &&
              attribute !== '_type' &&
              !TRUSTED_JWT_ISSUER_ATTRIBUTES.includes(attribute)
          );
          if (unknown.length > 0) {
            return send(400, {
              code: 400,
              reason: 'Bad Request',
              message: 'Invalid attribute specified.',
              detail: { validAttributes: TRUSTED_JWT_ISSUER_ATTRIBUTES },
            });
          }
          const created = !trustedJwtIssuers.has(id);
          const stored = {
            // a created issuer is completed with the server's defaults, an updated one is stored as sent
            ...(created ? { jwksCacheTimeout: 3600000 } : {}),
            ...posted,
            _id: id,
            _rev: '-2',
            _type: {
              _id: 'TrustedJwtIssuer',
              name: 'OAuth2 Trusted JWT Issuer',
              collection: true,
            },
          };
          trustedJwtIssuers.set(id, stored);
          return send(created ? 201 : 200, wrapJwtIssuer(stored));
        }
        if (req.method === 'DELETE') {
          const stored = trustedJwtIssuers.get(id);
          trustedJwtIssuers.delete(id);
          return stored ? send(200, wrapJwtIssuer(stored)) : notFound();
        }
      }
    }
    if (serviceAccounts && pathname.includes('/openidm/managed/svcacct/')) {
      const _id = decodeURIComponent(
        pathname.split('/openidm/managed/svcacct/')[1]
      );
      return serviceAccounts.includes(_id)
        ? send(200, {
            _id,
            name: `service account ${_id}`,
            description: 'a service account of the fake tenant',
            accountStatus: 'Active',
            scopes: [],
          })
        : send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
    }
    if (esvSecretStore && /\/environment\/secrets(\/|$)/.test(pathname)) {
      return serveEsvSecrets(req, pathname, body, send);
    }
    if (secrets && pathname.endsWith('/environment/secrets')) {
      return send(200, {
        result: secrets.map((_id) => ({
          _id,
          description: `the secret ${_id}`,
          activeVersion: '1',
          loadedVersion: '1',
        })),
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'EXACT',
        totalPagedResults: secrets.length,
        remainingPagedResults: -1,
      });
    }
    if (
      secrets &&
      req.method === 'GET' &&
      pathname.includes('/environment/secrets/')
    ) {
      const _id = decodeURIComponent(
        pathname.split('/environment/secrets/')[1]
      );
      return secrets.includes(_id.split('/')[0])
        ? send(200, { _id, encoding: 'generic', useInPlaceholders: true })
        : send(404, { code: 404, message: 'not found' });
    }
    if (
      secrets &&
      pathname.includes('/environment/secrets/') &&
      ['DELETE', 'POST'].includes(req.method)
    ) {
      if (req.method === 'DELETE') {
        const index = secrets.indexOf(
          decodeURIComponent(pathname.split('/environment/secrets/')[1])
        );
        if (index >= 0) secrets.splice(index, 1);
      }
      return send(200, {});
    }
    if (variableStore && /\/environment\/variables(\/|$)/.test(pathname)) {
      if (pathname.endsWith('/environment/variables')) {
        if (req.method === 'GET') {
          return send(200, {
            result: variableStore,
            pagedResultsCookie: null,
            totalPagedResultsPolicy: 'EXACT',
            totalPagedResults: variableStore.length,
            remainingPagedResults: -1,
          });
        }
      } else {
        const _id = decodeURIComponent(
          pathname.split('/environment/variables/')[1]
        );
        const held = variableStore.find((variable) => variable._id === _id);
        if (req.method === 'GET') {
          return held
            ? send(200, held)
            : send(404, { code: 404, message: 'not found' });
        }
        if (req.method === 'DELETE') {
          if (!held) return send(404, { code: 404, message: 'not found' });
          variableStore.splice(variableStore.indexOf(held), 1);
          return send(200, held);
        }
        if (req.method === 'PUT') {
          let posted;
          try {
            posted = JSON.parse(body);
          } catch {
            return send(400, {
              code: 400,
              reason: 'Bad Request',
              message: 'the fake tenant takes a variable as JSON',
            });
          }
          const stored = held ?? {
            _id,
            expressionType: posted.expressionType,
          };
          stored.valueBase64 = posted.valueBase64;
          stored.description = posted.description;
          stored.loaded = false;
          stored.lastChangedBy = 'fake-service-account';
          stored.lastChangeDate = '2020-01-01T00:00:00.000Z';
          if (!held) variableStore.push(stored);
          return send(200, stored);
        }
        if (
          req.method === 'POST' &&
          new URL(req.url, 'http://fake').searchParams.get('_action') ===
            'setDescription'
        ) {
          if (!held) return send(404, { code: 404, message: 'not found' });
          held.description = JSON.parse(body || '{}').description;
          return send(200, '');
        }
      }
    }
    if (variables && pathname.endsWith('/environment/variables')) {
      return send(200, {
        result: variables.map((_id) => ({
          _id,
          description: `the variable ${_id}`,
          expressionType: 'string',
          valueBase64: Buffer.from(`value of ${_id}`).toString('base64'),
        })),
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'EXACT',
        totalPagedResults: variables.length,
        remainingPagedResults: -1,
      });
    }
    if (variables && pathname.includes('/environment/variables/')) {
      const _id = decodeURIComponent(
        pathname.split('/environment/variables/')[1]
      );
      if (!variables.includes(_id)) {
        return send(404, { code: 404, message: 'not found' });
      }
      if (req.method === 'DELETE') variables.splice(variables.indexOf(_id), 1);
      return send(200, { _id, expressionType: 'string' });
    }
    if (
      services &&
      req.method === 'POST' &&
      pathname.endsWith('/services') &&
      new URL(req.url, 'http://fake').searchParams.get('_action') ===
        'nextdescendents'
    ) {
      return send(200, {
        result: services.map((_id) => ({
          _id,
          name: `the service ${_id}`,
          _type: { _id, name: _id, collection: false },
        })),
      });
    }
    if (
      services &&
      req.method === 'DELETE' &&
      pathname.includes('/services/')
    ) {
      return send(200, {});
    }
    if (authnSettings && pathname.endsWith('/realm-config/authentication')) {
      // the realm of the path: `/json/realms/root/realms/<realm>/...`, and the root realm has no `/realms/<realm>`
      const named = pathname.match(/\/realms\/root\/realms\/([^/]+)\/realm-config\//);
      const realmOfPath = named ? decodeURIComponent(named[1]) : '/';
      if (req.method === 'GET') {
        return realmOfPath in authnSettings
          ? send(200, authnSettings[realmOfPath])
          : send(404, { code: 404, message: 'not found' });
      }
      if (req.method === 'PUT') {
        authnSettings[realmOfPath] = body ? JSON.parse(body) : {};
        return send(200, authnSettings[realmOfPath]);
      }
    }
    if (secretStores && pathname.includes('/secrets/stores')) {
      const search = new URL(req.url, 'http://fake').searchParams;
      if (
        req.method === 'POST' &&
        pathname.endsWith('/secrets/stores') &&
        search.get('_action') === 'nextdescendents'
      ) {
        return send(200, {
          result: secretStores.stores.map(({ _id, type }) => ({
            _id,
            _type: { _id: type, name: type, collection: true },
          })),
        });
      }
      // one secret store: what the library reads before it reads or deletes its mappings
      const store = pathname.match(/\/secrets\/stores\/([^/]+)\/([^/]+)$/);
      if (store && req.method === 'GET') {
        const found = secretStores.stores.find(
          ({ _id, type }) =>
            _id === decodeURIComponent(store[2]) && type === store[1]
        );
        return found
          ? send(200, {
              _id: found._id,
              _type: { _id: found.type, name: found.type, collection: true },
            })
          : send(404, { code: 404, message: 'not found' });
      }
      const mappings = pathname.match(
        /\/secrets\/stores\/[^/]+\/([^/]*)\/?mappings$/
      );
      if (mappings && req.method === 'GET') {
        const wanted =
          mappings[1] ||
          secretStores.stores.find(({ type }) =>
            pathname.includes(`/stores/${type}/`)
          )?._id;
        return send(200, {
          result: (secretStores.mappings?.[wanted] ?? []).map((mapping) => ({
            _id: mapping.secretId,
            ...mapping,
          })),
        });
      }
      if (mappings && req.method === 'POST') return send(200, {});
      const mapping = pathname.match(
        /\/secrets\/stores\/[^/]+\/([^/]*)\/?mappings\/([^/]+)$/
      );
      if (mapping && req.method === 'GET') {
        const found = (secretStores.mappings?.[mapping[1]] ?? []).find(
          ({ secretId }) => secretId === decodeURIComponent(mapping[2])
        );
        return found
          ? send(200, { _id: found.secretId, ...found })
          : send(404, { code: 404, message: 'not found' });
      }
      if (mapping && req.method === 'PUT') return send(200, {});
      if (mapping && req.method === 'DELETE') {
        const held = secretStores.mappings?.[mapping[1]] ?? [];
        const index = held.findIndex(
          ({ secretId }) => secretId === decodeURIComponent(mapping[2])
        );
        if (index === -1) return send(404, { code: 404, message: 'not found' });
        const [removed] = held.splice(index, 1);
        return send(200, { _id: removed.secretId, ...removed });
      }
    }
    if (journeyStore && pathname.includes('/authenticationtrees/')) {
      // the realm of the path: the root realm has no `/realms/<name>`, and a sub-realm has one for each part of its path
      const named = pathname
        .match(/\/realms\/root((?:\/realms\/[^/]+)*)\/realm-config\//)?.[1]
        ?.split('/')
        .filter((_part, at) => at > 0 && at % 2 === 0)
        .map(decodeURIComponent);
      const realmKey =
        !named || named.length === 0
          ? '/'
          : named.length === 1
            ? named[0]
            : `path:${named.join('/')}`;
      const held = journeyStore.get(realmKey);
      const notHeld = () =>
        send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
      if (held) {
        const treeAt = pathname.match(/\/authenticationtrees\/trees\/([^/]+)$/);
        const nodeAt = pathname.match(
          /\/authenticationtrees\/nodes\/([^/]+)(?:\/[^/]+)?\/([^/]+)$/
        );
        if (pathname.endsWith('/authenticationtrees/trees') && req.method === 'GET') {
          const result = [...held.trees.values()];
          return send(200, {
            result,
            resultCount: result.length,
            pagedResultsCookie: null,
            totalPagedResultsPolicy: 'EXACT',
            totalPagedResults: result.length,
            remainingPagedResults: -1,
          });
        }
        if (treeAt && ['GET', 'PUT'].includes(req.method)) {
          const id = decodeURIComponent(treeAt[1]);
          if (req.method === 'GET') {
            return held.trees.has(id) ? send(200, held.trees.get(id)) : notHeld();
          }
          const stored = { ...(body ? JSON.parse(body) : {}), _id: id };
          held.trees.set(id, stored);
          return send(200, stored);
        }
        if (nodeAt && ['GET', 'PUT'].includes(req.method)) {
          const key = `${decodeURIComponent(nodeAt[1])}/${decodeURIComponent(nodeAt[2])}`;
          if (req.method === 'GET') {
            return held.nodes.has(key) ? send(200, held.nodes.get(key)) : notHeld();
          }
          const stored = {
            ...(body ? JSON.parse(body) : {}),
            _id: decodeURIComponent(nodeAt[2]),
          };
          held.nodes.set(key, stored);
          return send(200, stored);
        }
      }
    }
    if (journeys) {
      const treeRoute = pathname.match(/\/authenticationtrees\/trees\/([^/]+)$/);
      const nodeRoute = pathname.match(
        /\/authenticationtrees\/nodes\/[^/]+(?:\/[^/]+)?\/([^/]+)$/
      );
      const treeOf = (id, nodes) => ({
        _id: id,
        entryNodeId: Object.keys(nodes)[0],
        nodes: Object.fromEntries(
          Object.entries(nodes).map(([nodeId, nodeType]) => [
            nodeId,
            { nodeType, displayName: nodeId, x: 0, y: 0, connections: {} },
          ])
        ),
      });
      const collectionOf = (result) => ({
        result,
        resultCount: result.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'EXACT',
        totalPagedResults: result.length,
        remainingPagedResults: -1,
      });
      // every node of the realm: the nodes of the journeys and the ones that no journey holds
      const allNodes = () => [
        ...[...journeys.values()].flatMap((nodes) => Object.entries(nodes)),
        ...(orphanNodes ? [...orphanNodes.entries()] : []),
      ];
      if (
        trees === undefined &&
        req.method === 'GET' &&
        pathname.endsWith('/authenticationtrees/trees')
      ) {
        return send(
          200,
          collectionOf([...journeys].map(([id, nodes]) => treeOf(id, nodes)))
        );
      }
      if (
        req.method === 'POST' &&
        pathname.endsWith('/authenticationtrees/nodes') &&
        new URL(req.url, 'http://fake').searchParams.get('_action') ===
          'getAllTypes'
      ) {
        return send(200, {
          result: [...new Set(allNodes().map(([, type]) => type))].map(
            (_id) => ({ _id, name: _id, collection: true })
          ),
        });
      }
      // the authentication settings of the realm, which name the default journeys
      if (req.method === 'GET' && pathname.endsWith('/realm-config/authentication')) {
        return send(200, {
          _id: '',
          core: { orgConfig: 'ldapService', adminAuthModule: 'ldapService' },
        });
      }
      const nodesOfType = pathname.match(/\/authenticationtrees\/nodes\/([^/]+)$/);
      if (nodesOfType && req.method === 'GET') {
        return send(
          200,
          collectionOf(
            allNodes()
              .filter(([, type]) => type === nodesOfType[1])
              .map(([_id, type]) => ({
                _id,
                _type: { _id: type, name: type, collection: true },
              }))
          )
        );
      }
      if (treeRoute) {
        const id = decodeURIComponent(treeRoute[1]);
        const nodes = journeys.get(id);
        if (!nodes || !['GET', 'DELETE'].includes(req.method)) {
          return send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
        }
        if (req.method === 'DELETE') {
          const realmOfRequest =
            pathname.match(/\/realms\/root\/realms\/([^/]+)\//)?.[1] ?? '/';
          const holder = enforceJourneyReferences
            ? holderOfJourney(id, realmOfRequest)
            : undefined;
          if (holder) {
            return send(400, {
              code: 400,
              reason: 'Bad Request',
              message: `The journey '${id}' cannot be deleted: ${holder} still names it.`,
            });
          }
          journeys.delete(id);
          // a journey that the store holds too is gone from it, so that a read back finds none
          journeyStore?.get(realmOfRequest)?.trees.delete(id);
        }
        return send(200, treeOf(id, nodes));
      }
      if (journeyNodeReads && nodeRoute && req.method === 'GET') {
        const id = decodeURIComponent(nodeRoute[1]);
        const [, type] = allNodes().find(([nodeId]) => nodeId === id) ?? [];
        return type
          ? send(200, {
              _id: id,
              _type: { _id: type, name: type, collection: true },
              // a scripted node names a script; this one names none
              ...(type === 'ScriptedDecisionNode' ? { script: '[Empty]' } : {}),
            })
          : send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
      }
      if (nodeRoute && req.method === 'DELETE') {
        orphanNodes?.delete(decodeURIComponent(nodeRoute[1]));
        return send(200, {});
      }
    }
    if (samlProviders && pathname.includes('/realm-config/saml2')) {
      const query = new URL(req.url, 'http://fake').searchParams;
      const provider = ({ id64, entityId, config, revision }) => ({
        _id: id64,
        _rev: String(revision),
        entityId,
        ...config,
      });
      if (
        req.method === 'GET' &&
        pathname.endsWith('/realm-config/saml2') &&
        query.has('_queryFilter')
      ) {
        const byEntity = query.get('_queryFilter').match(/^entityId eq '(.*)'$/);
        const found = [...samlProviders.values()]
          .filter(({ entityId }) => !byEntity || entityId === byEntity[1])
          .map((held) => ({
            _id: held.id64,
            _rev: String(held.revision),
            entityId: held.entityId,
            location: held.location,
            roles: ['serviceProvider', 'identityProvider'].filter(
              (role) => held.config[role]
            ),
          }));
        return send(200, {
          result: found,
          resultCount: found.length,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'EXACT',
          totalPagedResults: found.length,
          remainingPagedResults: -1,
        });
      }
      const route = pathname.match(/\/realm-config\/saml2\/([^/]+)\/([^/]+)$/);
      if (route) {
        const held = samlProviders.get(decodeURIComponent(route[2]));
        if (!held || held.location !== route[1]) {
          return send(404, { code: 404, reason: 'Not Found', message: 'Not Found' });
        }
        if (req.method === 'GET') return send(200, provider(held));
        if (req.method === 'PUT') {
          // eslint-disable-next-line no-unused-vars
          const { _id, _rev, entityId, ...config } = JSON.parse(body);
          held.config = config;
          held.revision += 1;
          return send(200, provider(held));
        }
        if (req.method === 'DELETE') {
          // the provider is gone for every realm of the fake, as every other store of it is
          samlProviders.delete(held.id64);
          // and the circles of the realm of the request no longer list it
          const realmOfRequest = pathname.match(
            /\/realms\/root\/realms\/([^/]+)\//
          )?.[1];
          const circles =
            circlesOfTrust?.[
              realmOfRequest ? decodeURIComponent(realmOfRequest) : '/'
            ];
          for (const circle of circles ?? []) {
            circle.trustedProviders = circle.trustedProviders?.filter(
              (entry) => entry !== `${held.entityId}|saml2`
            );
          }
          return send(200, provider(held));
        }
      }
    }
    if (trees && pathname.endsWith('/authenticationtrees/trees')) {
      return send(200, {
        result: trees.map((_id) => ({ _id })),
        resultCount: trees.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'EXACT',
        totalPagedResults: trees.length,
        remainingPagedResults: -1,
      });
    }
    // the scripts of the realm of the path (`/json/realms/root/realms/<realm>/scripts`; the root realm has no `/realms/<realm>`, and a
    // sub-realm has one `/realms/<name>` for each part of its path: its scripts are under the key `path:<parent>/<child>`)
    const realmParts = pathname
      .match(/\/realms\/root\/((?:realms\/[^/]+\/)+)scripts/)?.[1]
      ?.split('/')
      .filter((_part, at) => at % 2 === 1)
      .map(decodeURIComponent);
    const realmScripts = Array.isArray(scriptStore)
      ? scriptStore
      : scriptStore?.[
          realmParts === undefined
            ? '/'
            : realmParts.length === 1
              ? realmParts[0]
              : `path:${realmParts.join('/')}`
        ];
    if (realmScripts && /\/scripts(\/[^/]+)?$/.test(pathname)) {
      const one = pathname.match(/\/scripts\/([^/]+)$/)?.[1];
      const at = realmScripts.findIndex((script) => script._id === one);
      if (one && req.method === 'DELETE') {
        if (at < 0) return send(404, { code: 404, reason: 'Not Found' });
        return send(200, realmScripts.splice(at, 1)[0]);
      }
      if (one && req.method === 'GET') {
        return at < 0
          ? send(404, { code: 404, reason: 'Not Found' })
          : send(200, realmScripts[at]);
      }
      if (one && req.method === 'PUT') {
        const stored = body ? JSON.parse(body) : {};
        if (at < 0) realmScripts.push(stored);
        else realmScripts[at] = stored;
        return send(200, stored);
      }
      if (!one && req.method === 'GET') {
        const filter =
          new URL(req.url, 'http://fake').searchParams.get('_queryFilter') ??
          'true';
        const byName = filter.match(/^name eq "(.*)"$/);
        const listed = byName
          ? realmScripts.filter(
              (script) => script.name.toLowerCase() === byName[1].toLowerCase()
            )
          : realmScripts;
        return send(200, {
          result: listed,
          resultCount: listed.length,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'EXACT',
          totalPagedResults: listed.length,
          remainingPagedResults: -1,
        });
      }
    }
    if (scripts.length > 0 && pathname.endsWith('/scripts')) {
      return send(200, {
        result: scripts.map((name, index) => ({
          _id: `0000000${index + 1}-aaaa-bbbb-cccc-dddddddddddd`,
          name,
          description: '',
          default: false,
          language: 'JAVASCRIPT',
          context: 'SOCIAL_IDP_PROFILE_TRANSFORMATION',
          script: Buffer.from('// nothing').toString('base64'),
        })),
        resultCount: scripts.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'EXACT',
        totalPagedResults: scripts.length,
        remainingPagedResults: -1,
      });
    }
    if (features && /\/openidm\/feature(\/|$)/.test(pathname)) {
      const query = new URL(req.url, 'http://fake').searchParams;
      const rest = pathname.split('/openidm/feature')[1].replace(/^\//, '');
      const listed = ({ validate, ...feature }) => feature;
      if (req.method === 'GET' && rest === '') {
        return send(200, {
          result: features.map(listed),
          resultCount: features.length,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'NONE',
          totalPagedResults: -1,
          remainingPagedResults: -1,
        });
      }
      const feature = features.find(
        (candidate) => candidate._id === decodeURIComponent(rest)
      );
      if (!feature) {
        return send(404, {
          code: 404,
          reason: 'Not Found',
          message: 'Not Found',
        });
      }
      if (req.method === 'GET') return send(200, listed(feature));
      if (req.method === 'POST' && query.get('_action') === 'validate') {
        return send(
          200,
          feature.validate ?? {
            status: 200,
            success: true,
            message: 'Validate complete.',
            failures: [],
          }
        );
      }
    }
    if (idmConfig && /\/openidm\/config\/(managed|repo\.ds)$/.test(pathname)) {
      const name = pathname.split('/').pop();
      if (req.method === 'GET' && idmConfig[name] !== undefined) {
        return send(200, idmConfig[name]);
      }
      if (req.method === 'PUT' && idmConfigWrites) {
        idmConfig[name] = JSON.parse(body);
        return send(200, idmConfig[name]);
      }
      return send(500, {
        code: 500,
        reason: 'Internal Server Error',
        message: 'the fake tenant does not take writes to this configuration',
      });
    }
    if (serveIdmSchemaProperty(req, body, send)) return;
    if (serveIdmConfigList(req, send)) return;
    if (
      cookieDomains !== undefined &&
      pathname === '/environment/cookie-domains'
    ) {
      if (req.method === 'GET') return send(200, cookieDomains);
      if (req.method === 'PUT') {
        try {
          cookieDomains = JSON.parse(body);
        } catch {
          return send(400, {
            code: 400,
            reason: 'Bad Request',
            message: 'the fake tenant takes the cookie domains as JSON',
          });
        }
        return send(200, cookieDomains);
      }
    }
    const telemetryRoute =
      telemetry &&
      pathname.match(/^\/environment\/telemetry(?:\/([^/]+)\/([^/]+))?$/);
    if (telemetryRoute) {
      const [, category, id] = telemetryRoute.map(
        (part) => part && decodeURIComponent(part)
      );
      if (req.method === 'GET' && !category) return send(200, telemetry);
      if (req.method === 'PUT' && category) {
        let posted;
        try {
          posted = JSON.parse(body);
        } catch {
          return send(400, {
            code: 400,
            reason: 'Bad Request',
            message: 'the fake tenant takes an exporter as JSON',
          });
        }
        if (!Object.hasOwn(telemetry, category)) {
          return send(404, {
            code: 404,
            reason: 'Not Found',
            message: 'Not Found',
          });
        }
        const held = telemetry[category];
        const index = held.findIndex((exporter) => exporter?.id === id);
        const total = Object.values(telemetry).flat().length;
        if (index < 0 && telemetryLimit > 0 && total >= telemetryLimit) {
          return send(409, {
            code: 409,
            reason: 'Conflict',
            message: 'maximum number of exporters reached',
          });
        }
        if (index >= 0) held[index] = posted;
        else held.push(posted);
        return send(200, posted);
      }
      if (req.method === 'DELETE' && category) {
        const held = Array.isArray(telemetry[category])
          ? telemetry[category]
          : [];
        const index = held.findIndex((exporter) => exporter?.id === id);
        if (index >= 0) return send(200, held.splice(index, 1)[0]);
        return send(404, {
          code: 404,
          reason: 'Not Found',
          message: 'Not Found',
        });
      }
    }
    if (
      contentSecurityPolicy &&
      /^\/environment\/content-security-policy\/(enforced|report-only)$/.test(
        pathname
      )
    ) {
      const policy = pathname.split('/').pop();
      if (req.method === 'GET' && Object.hasOwn(contentSecurityPolicy, policy)) {
        return send(200, contentSecurityPolicy[policy]);
      }
      if (req.method === 'PUT') {
        try {
          contentSecurityPolicy[policy] = JSON.parse(body);
        } catch {
          return send(400, {
            code: 400,
            reason: 'Bad Request',
            message:
              'the fake tenant takes a content security policy as JSON',
          });
        }
        return send(200, contentSecurityPolicy[policy]);
      }
    }
    if (idmEntities && pathname.includes('/openidm/config/')) {
      const id = decodeURIComponent(pathname.split('/openidm/config/')[1]);
      if (req.method === 'GET' && idmEntities[id] !== undefined) {
        return send(200, idmEntities[id]);
      }
      if (req.method === 'PUT') {
        const posted = body ? JSON.parse(body) : {};
        idmEntities[id] = { _id: id, ...posted };
        return send(200, idmEntities[id]);
      }
      if (req.method === 'DELETE' && Object.hasOwn(idmEntities, id)) {
        const removed = idmEntities[id];
        delete idmEntities[id];
        return send(200, removed);
      }
      return send(404, {
        code: 404,
        reason: 'Not Found',
        message: 'Not Found',
      });
    }
    if (serveCirclesOfTrust(req, send)) return;
    if (serveInternalRoles(req, body, send)) return;
    if (serveManagedObjects(req, body, send)) return;
    if (users && pathname.includes('/json/') && pathname.endsWith('/users')) {
      const query = new URL(req.url, 'http://fake').searchParams;
      const cap = Number(process.env.FAKE_AM_USERS_CAP ?? Infinity);
      const selected = selectUsers(query.get('_queryFilter') ?? 'true').slice(
        0,
        cap
      );
      const size = Number(query.get('_pageSize') ?? selected.length);
      const page = size === 0 ? [] : selected.slice(0, size);
      return send(200, {
        result: page.map((user) => ({
          _id: user._id,
          username: user.userName,
          uid: [user.userName],
          cn: [`${user.givenName} ${user.sn}`],
          givenName: [user.givenName],
          sn: [user.sn],
          mail: [user.mail],
        })),
        resultCount: page.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'EXACT',
        totalPagedResults: selected.length,
        remainingPagedResults: -1,
      });
    }
    if (users && req.url.includes('/openidm/managed/')) {
      const query = new URL(req.url, 'http://fake').searchParams;
      const selected = selectUsers(query.get('_queryFilter') ?? 'true');
      const size = Number(query.get('_pageSize') ?? selected.length);
      const page = size === 0 ? [] : selected.slice(0, size);
      return send(200, {
        result: page,
        resultCount: page.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'EXACT',
        totalPagedResults: selected.length,
        remainingPagedResults: -1,
      });
    }
    if (req.url.includes('/json/serverinfo')) {
      if (
        directConfiguration?.accountScopes &&
        req.url.includes('/serverinfo/version') &&
        req.headers.authorization?.endsWith('.no-am')
      ) {
        return send(403, {
          code: 403,
          reason: 'Forbidden',
          message: 'No session for request',
        });
      }
      return send(200, {
        cookieName: 'iPlanetDirectoryPro',
        realm: '/',
        domains: [],
        secureCookie: false,
      });
    }
    if (realms.length > 0 && req.url.includes('/global-config/realms')) {
      return send(200, {
        result: realms.map((name) => ({
          _id: name,
          _type: { _id: 'realm', name: 'Realm', collection: true },
          name,
          active: true,
          parentPath: '/',
          aliases: [],
        })),
        resultCount: realms.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'NONE',
        totalPagedResults: -1,
        remainingPagedResults: -1,
      });
    }
    if (req.url.includes('/authenticate')) {
      const posted = body ? JSON.parse(body) : {};
      if (posted.callbacks && loginRefused) {
        return send(401, {
          code: 401,
          reason: 'Unauthorized',
          message: 'Login failure',
        });
      }
      if (!posted.callbacks) {
        step = 1;
        return send(200, {
          authId: 'fake-auth-1',
          callbacks: [nameCallback('User Name'), passwordCallback()],
        });
      }
      if (step === 1 && !plainLogin) {
        step = 2;
        return send(200, {
          authId: 'fake-auth-2',
          callbacks: [nameCallback('Enter verification code')],
        });
      }
      return send(200, { tokenId: sessionToken, successUrl: '/', realm: '/' });
    }
    if (
      req.method === 'POST' &&
      pathname.endsWith('/sessions') &&
      new URL(req.url, 'http://fake').searchParams.get('_action') === 'logout'
    ) {
      if (process.env.FAKE_AM_LOGOUT === 'hang') return;
      if (process.env.FAKE_AM_LOGOUT === 'refuse') {
        return send(400, {
          code: 400,
          reason: 'Bad Request',
          message: 'fake AM: logout refused',
        });
      }
      return send(200, { result: 'Successfully logged out' });
    }
    if (users && req.url.includes('/openidm/config/managed')) {
      // The managed config entity, for readManagedObjectTypes: the type
      // names come from FAKE_AM_MANAGED_TYPES (comma-separated), so the
      // catalog enrichment sees a tenant with configured types.
      const names = (process.env.FAKE_AM_MANAGED_TYPES ?? '')
        .split(',')
        .filter(Boolean);
      return send(200, {
        _id: 'managed',
        objects: names.map((name) => ({ name })),
      });
    }
    if (req.url.includes('getSessionInfo')) {
      if (plainLogin) {
        return send(200, {
          username: 'someone@example.com',
          universalId: 'id=someone@example.com,ou=user,dc=openam',
          realm: '/',
          latestAccessTime: '2026-10-23T22:00:00Z',
          maxIdleExpirationTime: sessionExpiry(),
          maxSessionExpirationTime: sessionExpiry(),
          properties: { AMCtxId: 'fake' },
        });
      }
      return send(401, {
        code: 401,
        reason: 'Unauthorized',
        message: 'fake AM: no session lookup',
      });
    }
    if (emptyCollections) {
      const query = new URL(req.url, 'http://fake').searchParams;
      if (
        (req.method === 'GET' && query.has('_queryFilter')) ||
        (req.method === 'POST' && query.get('_action') === 'nextdescendents')
      ) {
        return send(200, {
          result: [],
          resultCount: 0,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'EXACT',
          totalPagedResults: 0,
          remainingPagedResults: -1,
        });
      }
    }
    if (acceptWrites && ['PUT', 'POST', 'PATCH'].includes(req.method)) {
      const url = new URL(req.url, 'http://fake');
      let sent = {};
      try {
        sent = JSON.parse(body || '{}');
      } catch {
        // a body that is not JSON (a script, a text) is accepted as it is
      }
      const last = decodeURIComponent(
        url.pathname.split('/').filter(Boolean).pop() ?? ''
      );
      return send(
        200,
        url.searchParams.get('_action') ? { ...sent } : { _id: last, ...sent }
      );
    }
    return send(404, {});
  });
});

server.listen(0, '127.0.0.1', () => {
  console.log(`PORT=${server.address().port}`);
});
process.on('SIGTERM', () => process.exit(0));
