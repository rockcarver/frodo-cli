import {
  frodo,
  state,
  type IdObjectSkeletonInterface,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../utils/advice/ErrorCause';
import { shownName } from '../utils/PlainName';
import {
  esvKeeps,
  placesLeft,
  removedBy,
  type EsvEntry,
  type EsvKeep,
  type EsvPlace,
  type EsvRead,
  type EsvRemover,
  type EsvStanding,
  type EsvUnread,
} from './ConfigDeleteEsvUses';
import { isRootRealm } from './ConfigDeleteScope';
import { isSelf, type SelfIdentity } from './ConfigDeleteSelf';

/**
 * Reads every place of a Cloud tenant in which an environment variable or secret can be used: the configuration of
 * Access Management in every realm (scripts, journeys and their nodes, clients, agents, providers, services,
 * authorization, secret store mappings and the rest), the configuration of IDM, the custom nodes, the CORS service, the
 * log exporters, the objects of Identity Governance and the admin federation providers. A place that cannot be read is
 * reported, so that nothing that could be used there is deleted; a place that the tenant does not offer holds nothing.
 * The reads resolve no dependency, so that a configuration that is half deleted (a journey whose script is gone) is read
 * all the same. The environment APIs other than the log exporters (cookie domains, custom domains, certificates, content
 * security policy) hold what they are given as it is: no ESV is used there.
 */

/** What the reads need to know about the run. */
export type EsvReadFacts = {
  /** The identities of the run: an object that is one of them is never deleted. */
  self: SelfIdentity[];
  /** False only where the tenant has no Identity Governance. */
  iga: boolean;
};

/** The secret store of a Cloud tenant that holds the mappings of the ESVs, which the delete empties. */
const ESV_SECRET_STORE_ID = 'ESV';

const NOT_AVAILABLE_MESSAGE =
  'This operation is not available in PingOne Advanced Identity Cloud.';

/** The HTTP answer that a link of an error chain holds, and the errors under it. */
function linkOf(error: unknown): {
  code?: unknown;
  status?: unknown;
  message?: unknown;
  originals: unknown[];
} {
  const link = (error ?? {}) as {
    code?: unknown;
    httpStatus?: unknown;
    httpMessage?: unknown;
    response?: { status?: unknown; data?: { message?: unknown } };
    originalErrors?: unknown;
  };
  return {
    code: link.code,
    status: link.response?.status ?? link.httpStatus,
    message: link.response?.data?.message ?? link.httpMessage,
    originals: Array.isArray(link.originalErrors) ? link.originalErrors : [],
  };
}

/**
 * Whether a failed read says that there is nothing there: the tenant holds no such thing (404), or Identity Cloud does
 * not offer it. An error that wraps several failures says so only if every one of them does.
 */
export function nothingThere(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 20) return false;
  const { code, status, message, originals } = linkOf(error);
  if (code === 'OPERATION_NOT_AVAILABLE') return true;
  if (originals.length <= 1) {
    if (status === 404) return true;
    if (status === 403 && message === NOT_AVAILABLE_MESSAGE) return true;
  }
  return (
    originals.length > 0 &&
    originals.every((original) => nothingThere(original, depth + 1))
  );
}

/**
 * Whether the identity of the run is refused: by the tenant (401 or 403), or by the library, which sends no request
 * that needs a scope that the token of the run does not name.
 */
export function notPermitted(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 20) return false;
  const { code, status, originals } = linkOf(error);
  if (code === 'INSUFFICIENT_SCOPE') return true;
  if (originals.length <= 1 && (status === 401 || status === 403)) return true;
  return (
    originals.length > 0 &&
    originals.every((original) => notPermitted(original, depth + 1))
  );
}

/** The one line that says why a read failed. */
function whyOf(error: unknown): string {
  try {
    return shownName(String(causeOf(error)).split('\n')[0], 160);
  } catch {
    return 'an error that cannot be read';
  }
}

const shown = (name: unknown): string => shownName(String(name), 80);

const inRealm = (realm: string): string => ` in realm '${shown(realm)}'`;

/** One object of a list as a place. */
function placesOf<T>(
  list: T[],
  describe: (item: T) => Omit<EsvPlace, 'data'>
): EsvPlace[] {
  return list.map((item) => ({ ...describe(item), data: item }));
}

/** The reading of one sort of thing: the places it finds, or what could not be read. */
type Source = {
  label: string;
  realm?: string;
  secretsOnly?: boolean;
  read: () => Promise<EsvPlace[]>;
};

/** What the sources share with each other. */
type Shared = {
  facts: EsvReadFacts;
  /** The connectors and mappings that applications own, by `<kind>/<name>`: the realms whose `apps` step deletes them. */
  owned: Map<string, Set<string>>;
  unread: EsvUnread[];
};

/** The one remover of an ordinary object. */
const removed = (
  step: string,
  realm?: string,
  ...ids: string[]
): EsvRemover[] => [{ step, realm, ids }];

/**
 * One read of many of a source. What it does not find holds nothing, and what it cannot read is one unread place: in
 * both cases what the other reads of the source found stays.
 */
async function readItem(
  unread: EsvUnread[],
  label: string,
  read: () => Promise<void>,
  secretsOnly = false
): Promise<void> {
  try {
    await read();
  } catch (error) {
    if (nothingThere(error)) return;
    unread.push({
      label,
      why: whyOf(error),
      ...(secretsOnly ? { secretsOnly: true } : {}),
    });
  }
}

/** The nodes of each journey, the inner nodes of its page nodes included. */
function ownersOfNodes(
  journeys: IdObjectSkeletonInterface[],
  nodes: IdObjectSkeletonInterface[]
): Map<string, string[]> {
  const owners = new Map<string, Set<string>>();
  const own = (node: string, journey: string) => {
    let set = owners.get(node);
    if (set === undefined) owners.set(node, (set = new Set()));
    set.add(journey);
  };
  const inner = new Map<string, string[]>(
    nodes.map((node) => [
      node._id as string,
      Array.isArray(node['nodes'])
        ? (node['nodes'] as { _id?: string }[]).map((n) => n?._id as string)
        : [],
    ])
  );
  for (const journey of journeys) {
    for (const node of Object.keys(
      (journey['nodes'] as Record<string, unknown>) ?? {}
    )) {
      own(node, journey._id as string);
      for (const child of inner.get(node) ?? []) {
        own(child, journey._id as string);
      }
    }
  }
  return new Map([...owners].map(([node, set]) => [node, [...set]]));
}

/** The sources of one realm, in the order they are read. */
function realmSources(realm: string, shared: Shared): Source[] {
  const { facts, owned } = shared;
  const where = inRealm(realm);
  const source = (
    plural: string,
    read: () => Promise<EsvPlace[]>,
    secretsOnly = false
  ): Source => ({
    label: `the ${plural}${where}`,
    realm,
    read,
    secretsOnly,
  });
  const identity = (id: unknown) => isSelf(facts.self, String(id));
  const authz = [
    source('policies', async () =>
      placesOf(await frodo.authz.policy.readPolicies(), (policy) => ({
        label: `policy '${shown(policy._id)}'${where}`,
        removedBy: removed('authz-policies', realm, policy._id as string),
      }))
    ),
    source('policy sets', async () =>
      placesOf(await frodo.authz.policySet.readPolicySets(), (set) => ({
        label: `policy set '${shown(set.name)}'${where}`,
        removedBy: removed('authz-policies', realm, set.name),
      }))
    ),
    source('resource types', async () =>
      placesOf(await frodo.authz.resourceType.readResourceTypes(), (type) => ({
        label: `resource type '${shown(type.name)}'${where}`,
        removedBy: removed('authz-policies', realm, type.uuid as string),
      }))
    ),
  ];
  // Identity Cloud keeps the configuration of its root realm to itself; the authorization objects can be read there
  if (isRootRealm(realm)) return authz;
  let journeys: IdObjectSkeletonInterface[] = [];
  let stores: IdObjectSkeletonInterface[] = [];
  return [
    source('scripts', async () =>
      placesOf(await frodo.script.readScripts(), (script) => ({
        label: `script '${shown(script.name)}'${where}`,
        removedBy: script.default
          ? []
          : removed('scripts', realm, script._id as string),
      }))
    ),
    source('journeys', async () => {
      journeys =
        (await frodo.authn.journey.readJourneys()) as IdObjectSkeletonInterface[];
      return placesOf(journeys, (journey) => ({
        label: `journey '${shown(journey._id)}'${where}`,
        removedBy: removed('journeys', realm, journey._id as string),
      }));
    }),
    source('journey nodes', async () => {
      const nodes =
        (await frodo.authn.node.readNodes()) as IdObjectSkeletonInterface[];
      const owners = ownersOfNodes(journeys, nodes);
      return placesOf(nodes, (node) => {
        const journeysOfNode = owners.get(node._id as string) ?? [];
        return {
          label:
            journeysOfNode.length > 0
              ? `a node of journey '${shown(journeysOfNode[0])}'${where}`
              : `orphaned node '${shown(node._id)}'${where}`,
          removedBy: removed('journeys', realm, ...journeysOfNode),
        };
      });
    }),
    source('OAuth2 clients', async () =>
      placesOf(await frodo.oauth2oidc.client.readOAuth2Clients(), (client) => ({
        label: `OAuth2 client '${shown(client._id)}'${where}`,
        removedBy: identity(client._id)
          ? []
          : removed('oauth-clients', realm, client._id as string),
      }))
    ),
    source('agents', async () =>
      placesOf(
        // AI agents have a read of their own below
        (await frodo.agent.readAgents(false)).filter(
          (agent) => agent._type?._id !== 'AIAgent'
        ),
        (agent) => ({
          label: `agent '${shown(agent._id)}'${where}`,
          removedBy: identity(agent._id)
            ? []
            : removed('agents', realm, agent._id as string),
        })
      )
    ),
    source('software publishers', async () =>
      placesOf(
        await frodo.oauth2oidc.publisher.readSoftwarePublishers(),
        (publisher) => ({
          label: `software publisher '${shown(publisher._id)}'${where}`,
          removedBy: removed(
            'oauth-software-publishers',
            realm,
            publisher._id as string
          ),
        })
      )
    ),
    source('AI agents', async () =>
      placesOf(await frodo.agent.readAIAgents(false), (agent) => ({
        label: `AI agent '${shown(agent._id)}'${where}`,
        removedBy: identity(agent._id)
          ? []
          : removed('agents', realm, agent._id as string),
      }))
    ),
    source('agent groups', async () =>
      placesOf(await frodo.agent.readAgentGroups(), (group) => ({
        label: `agent group '${shown(group._id)}'${where}`,
      }))
    ),
    source('trusted JWT issuers', async () =>
      placesOf(
        await frodo.oauth2oidc.issuer.readOAuth2TrustedJwtIssuers(),
        (issuer) => ({
          label: `trusted JWT issuer '${shown(issuer._id)}'${where}`,
          removedBy: removed('oauth-issuers', realm, issuer._id as string),
        })
      )
    ),
    source('CIMD profiles', async () =>
      placesOf(await frodo.oauth2oidc.cimd.readCIMDProfiles(), (profile) => ({
        label: `CIMD profile '${shown(profile._id)}'${where}`,
        removedBy: removed('oauth-cimd-profiles', realm, profile._id as string),
      }))
    ),
    source('SAML providers', async () => {
      const places: EsvPlace[] = [];
      for (const stub of await frodo.saml2.entityProvider.readSaml2ProviderStubs()) {
        const label = `SAML provider '${shown(stub.entityId)}'${where}`;
        await readItem(shared.unread, label, async () => {
          places.push({
            label,
            data: await frodo.saml2.entityProvider.readSaml2Provider(
              stub.entityId
            ),
            removedBy: removed('saml', realm, stub.entityId),
          });
        });
      }
      return places;
    }),
    source('circles of trust', async () =>
      placesOf(
        await frodo.saml2.circlesOfTrust.readCirclesOfTrust(),
        (circle) => ({
          label: `circle of trust '${shown(circle._id)}'${where}`,
          removedBy: removed('saml', realm, circle._id as string),
        })
      )
    ),
    source('services', async () => {
      const failures: unknown[] = [];
      const services = await frodo.service.getFullServices(false, (error) => {
        if (error) failures.push(error);
      });
      for (const failure of failures) {
        if (nothingThere(failure)) continue;
        shared.unread.push({
          label: `one of the services${where}`,
          why: whyOf(failure),
        });
      }
      return placesOf(services, (service) => {
        const id = (service as { _type?: { _id?: string } })._type
          ?._id as string;
        return {
          label: `service '${shown(id)}'${where}`,
          // the one service that the delete of the services leaves
          removedBy:
            id === 'DataStoreService' ? [] : removed('services', realm, id),
        };
      });
    }),
    source('social identity providers', async () =>
      placesOf(
        await frodo.oauth2oidc.external.readSocialIdentityProviders(),
        (provider) => ({
          label: `social identity provider '${shown(provider._id)}'${where}`,
          // the delete of the services takes the service that holds them
          removedBy: removed('services', realm, 'SocialIdentityProviders'),
        })
      )
    ),
    source('authentication settings', async () => [
      {
        label: `the authentication settings${where}`,
        data: await frodo.authn.settings.readAuthenticationSettings(false),
        setting: { type: 'authn', realm },
      },
    ]),
    ...authz,
    source('applications', async () => {
      const applications = await frodo.app.readApplications();
      for (const entry of frodo.app.getApplicationOwnership(applications)
        .entries) {
        if (entry.kind !== 'connector' && entry.kind !== 'mapping') continue;
        const key = `${entry.kind}/${entry.id}`;
        let realms = owned.get(key);
        if (realms === undefined) owned.set(key, (realms = new Set()));
        realms.add(realm);
      }
      return placesOf(applications, (application) => ({
        label: `application '${shown(application.name)}'${where}`,
        removedBy: removed('apps', realm, application._id as string),
      }));
    }),
    source('secret stores', async () => {
      stores = (await frodo.secretStore.readSecretStores(
        false
      )) as IdObjectSkeletonInterface[];
      return placesOf(stores, (store) => ({
        label: `secret store '${shown(store._id)}'${where}`,
      }));
    }),
    source(
      'secret store mappings',
      async () => {
        const places: EsvPlace[] = [];
        for (const store of stores) {
          const type = (store as { _type?: { _id?: string } })._type
            ?._id as string;
          if (!frodo.secretStore.canSecretStoreHaveMappings(type)) continue;
          await readItem(
            shared.unread,
            `the mappings of secret store '${shown(store._id)}'${where}`,
            async () => {
              const mappings = await frodo.secretStore.readSecretStoreMappings(
                store._id as string,
                type,
                false
              );
              places.push(
                ...placesOf(mappings, (mapping) => ({
                  label: `the mapping '${shown(mapping.secretId ?? mapping._id)}' of secret store '${shown(store._id)}'${where}`,
                  removedBy:
                    store._id === ESV_SECRET_STORE_ID
                      ? removed(
                          'secretstore-mappings',
                          realm,
                          mapping._id as string
                        )
                      : [],
                }))
              );
            },
            true
          );
        }
        return places;
      },
      true
    ),
  ];
}

/** Who removes an IDM configuration entity, what reset replaces it, and what a plan leaves of it. */
function idmPlace(
  entity: IdObjectSkeletonInterface,
  owned: Map<string, Set<string>>
): EsvPlace {
  const id = String(entity._id);
  const place: EsvPlace = {
    label: `the IDM configuration '${shown(id)}'`,
    data: entity,
  };
  const [type, ...rest] = id.split('/');
  const name = rest.join('/');
  // the id of a remover of `apps` is the kind that is owned, so that a type that is left alone stays
  const ownedBy = (key: string): EsvRemover[] =>
    [...(owned.get(key) ?? [])].map((realm) => ({
      step: 'apps',
      realm,
      ids: [key.split('/')[0]],
    }));
  const global = (step: string, ...ids: string[]): EsvRemover[] =>
    removed(step, undefined, ...ids);
  // the settings entities of the tenant and of a realm, by the id that their reset writes
  const tenantSettings: Record<string, string> = {
    access: 'access-config',
    audit: 'audit',
    authentication: 'idm-authentication',
    'external.email': 'email-provider',
    'selfservice.kba': 'kba',
    'ui/configuration': 'ui-config',
    'servletfilter/cors': 'cors',
  };
  if (Object.hasOwn(tenantSettings, id)) {
    place.setting = { type: tenantSettings[id] };
    return place;
  }
  const orgPrivileges = /^(.+)OrgPrivileges$/.exec(id);
  if (orgPrivileges) {
    place.setting = { type: 'org-privileges', realm: orgPrivileges[1] };
    return place;
  }
  const passwordPolicy = /^fieldPolicy\/(.+)_user$/.exec(id);
  if (passwordPolicy) {
    place.setting = { type: 'password-policy', realm: passwordPolicy[1] };
    return place;
  }
  const builtIn = () => frodo.idm.config.isBuiltInConfigEntity(entity);
  if (type === 'schedule' && !builtIn()) {
    place.removedBy = global('schedules', name);
  } else if (type === 'endpoint' && !builtIn()) {
    place.removedBy = global('endpoints', name);
  } else if (type === 'emailTemplate' && !builtIn()) {
    // named, so that a plan counts one that the run keeps as still there
    place.removedBy = global('email-templates', name);
  } else if (type === 'uilocale') {
    place.removedBy = global('locales', name);
  } else if (type === 'external.idm') {
    place.removedBy = global('remote-proxies', name);
  } else if (type === 'mapping') {
    place.removedBy = [
      ...global('connector-mappings', name),
      ...ownedBy(`mapping/${name}`),
    ];
  } else if (id === 'sync') {
    const mappings =
      (entity['mappings'] as { name?: string }[] | undefined) ?? [];
    // the entity goes with its mappings, but for the ones that stay
    place.removedBy = global(
      'connector-mappings',
      ...mappings.map((mapping) => String(mapping?.name))
    );
    place.trimmed = (standing: EsvStanding) => ({
      ...entity,
      mappings: mappings.filter(
        (mapping) =>
          !ownedBy(`mapping/${mapping?.name}`).some((remover) =>
            removedBy(remover, standing)
          ) &&
          (!standing.emptied.has('/connector-mappings') ||
            standing.stays.has(`/connector-mappings:${mapping?.name}`))
      ),
    });
  } else if (type === 'provisioner.openicf') {
    place.removedBy = [
      ...global('connectors', name),
      ...ownedBy(`connector/${name}`),
    ];
  } else if (id === 'provisioner.openicf.connectorinfoprovider') {
    // the delete of the connector servers takes the clients and their groups out of the entity, which stays
    place.trimmed = (standing: EsvStanding) => {
      if (!standing.emptied.has('/connector-servers')) return entity;
      const rest = { ...entity };
      const clients = entity['remoteConnectorClients'];
      const kept = (Array.isArray(clients) ? clients : []).filter(
        (client: { name?: unknown }) =>
          standing.stays.has(`/connector-servers:${client?.name}`)
      );
      delete rest['remoteConnectorClients'];
      delete rest['remoteConnectorClientsGroups'];
      return kept.length > 0 ? { ...rest, remoteConnectorClients: kept } : rest;
    };
  } else if (id === 'selfservice.terms') {
    // the delete of the terms and conditions keeps the active version
    place.trimmed = (standing: EsvStanding) => {
      if (!standing.emptied.has('/terms-and-conditions')) return entity;
      const versions = entity['versions'];
      return {
        ...entity,
        versions: Array.isArray(versions)
          ? versions.filter(
              (version: { version?: unknown }) =>
                version?.version === entity['active'] ||
                standing.stays.has(`/terms-and-conditions:${version?.version}`)
            )
          : versions,
      };
    };
  } else if (id === 'ui/themerealm') {
    place.trimmed = (standing: EsvStanding) => ({
      ...entity,
      realm: Object.fromEntries(
        Object.entries(
          (entity['realm'] as Record<string, unknown> | undefined) ?? {}
        ).flatMap(([realm, themes]) => {
          if (!standing.emptied.has(`${realm}/themes`)) {
            return [[realm, themes]];
          }
          const kept = (Array.isArray(themes) ? themes : []).filter(
            (theme: { _id?: unknown }) =>
              standing.stays.has(`${realm}/themes:${theme?._id}`)
          );
          return kept.length > 0 ? [[realm, kept]] : [];
        })
      ),
    });
  }
  return place;
}

/**
 * Runs a read of the library without its progress lines, which would read as if something was exported in the middle
 * of a delete.
 */
async function withoutProgress<T>(read: () => Promise<T>): Promise<T> {
  const create = state.getCreateProgressHandler?.();
  const update = state.getUpdateProgressHandler?.();
  const stop = state.getStopProgressHandler?.();
  if (!create || !update || !stop) return read();
  state.setCreateProgressHandler(() => '');
  state.setUpdateProgressHandler(() => undefined);
  state.setStopProgressHandler(() => undefined);
  try {
    return await read();
  } finally {
    state.setCreateProgressHandler(create);
    state.setUpdateProgressHandler(update);
    state.setStopProgressHandler(stop);
  }
}

/** The sources of the tenant: what belongs to no realm. */
function globalSources(shared: Shared): Source[] {
  const { facts, owned, unread } = shared;
  const source = (label: string, read: () => Promise<EsvPlace[]>): Source => ({
    label,
    read,
  });
  const unreadFrom = (label: string, failures: unknown[]) => {
    for (const failure of failures) {
      if (nothingThere(failure)) continue;
      unread.push({ label, why: whyOf(failure) });
    }
  };
  const iga = frodo.cloud.iga;
  const governance = <T>(
    plural: string,
    list: () => Promise<T[]>,
    describe: (item: T) => Omit<EsvPlace, 'data'>
  ): Source =>
    source(`the Identity Governance ${plural}`, async () =>
      placesOf(await list(), describe)
    );
  const named = (noun: string) => (item: unknown) => ({
    label: `${noun} '${shown(
      (item as { id?: unknown; _id?: unknown; name?: unknown }).name ??
        (item as { id?: unknown }).id ??
        (item as { _id?: unknown })._id
    )}'`,
  });
  return [
    source('the Access Management configuration', async () => {
      const failures: unknown[] = [];
      const exported = await withoutProgress(() =>
        frodo.am.config.exportAmConfigEntities(true, false, false, (error) => {
          if (error) failures.push(error);
        })
      );
      unreadFrom('one of the Access Management configurations', failures);
      // the secret stores have sources of their own, with their mappings
      const places = (entries: Record<string, unknown>, where: string) =>
        Object.entries(entries ?? {})
          .filter(([key]) => key !== 'secrets')
          .map(([key, data]) => ({
            label: `the Access Management configuration '${shown(key)}'${where}`,
            data,
          }));
      return [
        ...places(exported.global, ''),
        ...Object.entries(exported.realm ?? {}).flatMap(([realm, entries]) =>
          places(entries, inRealm(realm))
        ),
      ];
    }),
    source('the IDM configuration', async () =>
      (await frodo.idm.config.readConfigEntities()).map((entity) =>
        idmPlace(entity, owned)
      )
    ),
    source('the custom nodes', async () =>
      placesOf(await frodo.authn.node.readCustomNodes(), (node) => ({
        label: `custom node '${shown(node.displayName ?? node._id)}'`,
        removedBy: removed('nodes', undefined, node._id as string),
      }))
    ),
    source('the CORS service', async () => {
      const entry = (await frodo.service.exportService('CorsService', true))
        .service['CorsService'] as
        { nextDescendents?: { _id?: string }[] } | undefined;
      if (entry === undefined) return [];
      const { nextDescendents = [], ...service } = entry;
      return [
        { label: 'the CORS service', data: service },
        ...placesOf(nextDescendents, (configuration) => ({
          label: `CORS configuration '${shown(configuration._id)}'`,
          removedBy: removed('cors', undefined, configuration._id as string),
        })),
      ];
    }),
    source('the log exporters', async () =>
      Object.values(
        ((await frodo.cloud.telemetry.readTelemetry()) ?? {}) as Record<
          string,
          unknown
        >
      )
        .filter(Array.isArray)
        .flatMap((exporters) =>
          placesOf(exporters as { id?: string }[], (exporter) => ({
            label: `log exporter '${shown(exporter.id)}'`,
            removedBy: removed('telemetry', undefined, exporter.id as string),
          }))
        )
    ),
    ...(facts.iga
      ? [
          governance(
            'workflows',
            () => iga.workflow.readWorkflows(),
            (workflow) => ({
              label: `workflow '${shown(workflow.id)}'`,
              removedBy: workflow.mutable
                ? removed('iga-workflows', undefined, workflow.id as string)
                : [],
            })
          ),
          governance(
            'request types',
            () => iga.requestType.readRequestTypes(),
            named('request type')
          ),
          governance(
            'request forms',
            () => iga.requestForm.readRequestForms(),
            named('request form')
          ),
          governance(
            'events',
            () => iga.event.readEvents(),
            named('governance event')
          ),
          governance(
            'scopes',
            () => iga.scope.readScopes(),
            named('governance scope')
          ),
          governance(
            'certification templates',
            () => iga.certificationTemplate.readCertificationTemplates(true),
            named('certification template')
          ),
          governance(
            'glossary schemas',
            () => iga.glossary.readGlossarySchemas(),
            named('glossary schema')
          ),
        ]
      : []),
  ];
}

/** What is said when the identity of the run may not read the admin federation providers. */
export const ADMIN_FEDERATION_NOTE =
  'Not looked at: the admin federation providers, which this identity may not read (a service account never may). A variable or secret that only they use is not seen, and this run deletes it.';

/**
 * Runs a read that must not change who the run is. For a request that needs a scope that the token lacks, or that the
 * tenant refuses a browser login, the library would log in with another credential of the connection and go on with it,
 * in the middle of a delete.
 */
async function asTheRunIs<T>(read: () => Promise<T>): Promise<T> {
  const escalate = state.getPrivilegeEscalationHandler?.();
  if (escalate === undefined) return read();
  state.setPrivilegeEscalationHandler(undefined);
  try {
    return await read();
  } finally {
    state.setPrivilegeEscalationHandler(escalate);
  }
}

const readAdminFederation = () =>
  asTheRunIs(() => frodo.cloud.adminFed.readAdminFederationProviders());

/**
 * What a run that deletes ESVs will not look at, asked before anything is deleted so that it is seen in time: the admin
 * federation providers, where the identity of the run may not read them. A read that fails in any other way says
 * nothing here: the look-up reports it and keeps what could be used there.
 * @returns {Promise<string[]>} the lines, none where everything can be read
 */
export async function esvNotesBeforeDelete(): Promise<string[]> {
  try {
    await readAdminFederation();
  } catch (error) {
    if (!nothingThere(error) && notPermitted(error)) {
      return [ADMIN_FEDERATION_NOTE];
    }
  }
  return [];
}

/**
 * The admin federation providers of the tenant. Identity Cloud lets no service account read them, and no delete touches
 * them, so a refusal of the identity is said and keeps nothing; any other failure is a place that could not be read.
 */
async function adminFederationPlaces(
  unread: EsvUnread[],
  notes: string[]
): Promise<EsvPlace[]> {
  const label = 'the admin federation providers';
  try {
    return placesOf(await readAdminFederation(), (provider) => ({
      label: `admin federation provider '${shown(provider._id)}'`,
    }));
  } catch (error) {
    if (nothingThere(error)) return [];
    if (notPermitted(error)) {
      notes.push(ADMIN_FEDERATION_NOTE);
      return [];
    }
    unread.push({ label, why: whyOf(error) });
    return [];
  }
}

/**
 * Reads every place of the tenant in which an ESV can be used. It changes the active realm while it reads and puts it
 * back.
 * @param {EsvReadFacts} facts what the run is
 * @returns {Promise<EsvRead>} the places, the ones that could not be read, and what is not looked at
 */
export async function readEsvPlaces(facts: EsvReadFacts): Promise<EsvRead> {
  const places: EsvPlace[] = [];
  const unread: EsvUnread[] = [];
  const notes: string[] = [];
  const shared: Shared = { facts, owned: new Map(), unread };
  const run = async (source: Source) => {
    try {
      if (source.realm !== undefined) state.setRealm(source.realm);
      places.push(...(await source.read()));
    } catch (error) {
      if (nothingThere(error)) return;
      unread.push({
        label: source.label,
        why: whyOf(error),
        ...(source.secretsOnly ? { secretsOnly: true } : {}),
      });
    }
  };
  const before = state.getRealm();
  try {
    let realms: string[] = [];
    try {
      realms = (await frodo.realm.readRealms()).map((realm) => realm.name);
    } catch (error) {
      unread.push({ label: 'the list of the realms', why: whyOf(error) });
    }
    for (const realm of realms) {
      for (const source of realmSources(realm, shared)) await run(source);
    }
    for (const source of globalSources(shared)) await run(source);
    places.push(...(await adminFederationPlaces(unread, notes)));
  } finally {
    if (before !== undefined) state.setRealm(before);
  }
  return { places, unread, notes };
}

/** What a run asks about the ESVs. */
export type EsvScanRequest = EsvReadFacts & {
  /** True when the run deletes secrets: their ids are listed too. */
  secrets: boolean;
  /** For a plan: what the run will remove or reset. A run gives none: what it reads is what is left. */
  standing?: EsvStanding;
};

/** What uses the ESVs of the tenant. */
export type EsvScanReport = {
  /** The ESVs to keep, by id, with why. */
  keeps: Map<string, EsvKeep>;
  /** Every ESV that was looked at: one that is not in it was not checked. */
  checked: Set<string>;
  unread: EsvUnread[];
  notes: string[];
};

/** The text of a variable, whether the tenant gives it encoded or not. */
function valueOf(variable: {
  value?: string;
  valueBase64?: string;
}): string | undefined {
  return typeof variable.valueBase64 === 'string'
    ? Buffer.from(variable.valueBase64, 'base64').toString('utf8')
    : variable.value;
}

/**
 * Which environment variables, and secrets, of the tenant are used by what is left in place: every ESV is listed, every
 * place is read, and what is used, or may be used where a read failed, is to be kept. With `standing` the places are
 * the ones that the run will leave, which is what a plan shows. When the tenant has no ESV to delete, nothing else is
 * read.
 * @param {EsvScanRequest} request what to look up
 * @returns {Promise<EsvScanReport>} what to keep and why
 * @throws if the ESVs themselves cannot be listed
 */
export async function scanEsvUses(
  request: EsvScanRequest
): Promise<EsvScanReport> {
  const variables: EsvEntry[] = (
    await frodo.cloud.variable.readVariables()
  ).map((variable) => ({ id: variable._id, value: valueOf(variable) }));
  const secrets: EsvEntry[] = request.secrets
    ? (await frodo.cloud.secret.readSecrets()).map((secret) => ({
        id: secret._id as string,
      }))
    : [];
  const checked = new Set([...variables, ...secrets].map(({ id }) => id));
  if (checked.size === 0) {
    return { keeps: new Map(), checked, unread: [], notes: [] };
  }
  const read = await readEsvPlaces(request);
  return {
    keeps: esvKeeps({
      variables,
      secrets,
      places:
        request.standing === undefined
          ? read.places
          : placesLeft(read.places, request.standing),
      unread: read.unread,
    }),
    checked,
    unread: read.unread,
    notes: read.notes,
  };
}
