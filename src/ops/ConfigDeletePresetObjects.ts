import { frodo, state } from '@rockcarver/frodo-lib';
import { isNotFoundError } from '../utils/advice/ErrorCause';
import type {
  PresetDerived,
  PresetListers,
  PresetObject,
} from './ConfigDeletePresetResolve';

/**
 * How the objects of each type are listed and named for a preset: what a pattern of `keep.objects` or `require` may
 * match, and what the lines call an object. This is the one place that says it: the checks before a run list with it,
 * and a delete step asks its `spare` with the same id and name, so that what is listed is what is kept. A realm type is
 * listed in the realm that is active.
 *
 * `names` is what a pattern may match, `shown` what a line says, `keys` the ids that the delete of the step removes the
 * object by (for the plan of what stays), and `raw` the object as the tenant listed it.
 */

/** The library values, read when a function runs and not at module level: many tests replace the library by a stub. */
const lib = () => frodo;

/** An object that a preset names by one text, which is also its key. */
const byText = (text: unknown, raw?: unknown): PresetObject => ({
  names: [String(text)],
  shown: String(text),
  raw,
});

/** An object that a preset names by its name (and whose delete takes `key`). */
const byName = (name: unknown, key: unknown, raw?: unknown): PresetObject => ({
  names: [String(name)],
  shown: String(name),
  keys: [String(key)],
  raw,
});

/** An object that a preset names by id or name. */
const byIdOrName = (
  id: unknown,
  name: unknown,
  raw?: unknown
): PresetObject => ({
  names:
    typeof name === 'string' && name !== '' ? [String(id), name] : [String(id)],
  shown: typeof name === 'string' && name !== '' ? name : String(id),
  keys: [String(id)],
  raw,
});

/** The IDM entities of one type, by the name after `<type>/`. */
async function idmEntities(type: string): Promise<PresetObject[]> {
  const prefix = `${type}/`;
  return (await lib().idm.config.readConfigEntitiesByType(type))
    .filter((entity) => String(entity._id).startsWith(prefix))
    .map((entity) => byText(String(entity._id).slice(prefix.length), entity));
}

/** A read that a server answers with 404 where it does not offer the type: there is nothing then. */
async function orNone<T>(read: () => Promise<T[]>): Promise<T[]> {
  try {
    return await read();
  } catch (error) {
    if (isNotFoundError(error)) return [];
    throw error;
  }
}

/** The type that an object that an application owns belongs to, and what one is called. */
const OWNED_BY_APPLICATION: Readonly<Record<string, [string, string]>> = {
  oauth2Client: ['oauth-clients', 'OAuth2 client'],
  saml2Provider: ['saml', 'SAML provider'],
  mapping: ['connector-mappings', 'mapping'],
  connector: ['connectors', 'connector'],
};

/** What a kept application keeps: its OAuth2 client, providers, mappings and connector. */
function partsOfApplication(
  app: PresetObject,
  _all: PresetObject[],
  how = 'which the preset keeps'
): Omit<PresetDerived, 'realm'>[] {
  return lib()
    .app.getApplicationRecordReferences(app.raw as never)
    .filter((reference) => Object.hasOwn(OWNED_BY_APPLICATION, reference.kind))
    .map((reference) => {
      const [type, one] = OWNED_BY_APPLICATION[reference.kind];
      return {
        type,
        id: reference.id,
        one,
        shown: reference.id,
        reason: `part of application '${app.shown}', ${how}`,
      };
    });
}

/**
 * What a kept policy needs: its policy set and resource type, and the resource types that a kept set offers. AM would
 * refuse to delete them.
 */
function partsOfPolicy(
  kept: PresetObject,
  all: PresetObject[]
): Omit<PresetDerived, 'realm'>[] {
  const needed: Omit<PresetDerived, 'realm'>[] = [];
  const raw = kept.raw as Record<string, unknown>;
  const need = (one: string, id: unknown, why: string) => {
    if (typeof id !== 'string' || id === '') return;
    const found = all.find(
      (object) => object.noun?.[0] === one && object.names[0] === id
    );
    needed.push({
      type: 'authz-policies',
      id,
      one,
      shown: found?.shown ?? id,
      reason: why,
    });
    if (one === 'policy set' && found) {
      const types = (found.raw as Record<string, unknown>)['resourceTypeUuids'];
      for (const uuid of Array.isArray(types) ? types : []) {
        need(
          'resource type',
          uuid,
          `offered by policy set '${found.shown}', which stays`
        );
      }
    }
  };
  if (kept.noun?.[0] === 'policy') {
    const why = `needed by policy '${kept.shown}', which the preset keeps`;
    need('policy set', raw['applicationName'], why);
    need('resource type', raw['resourceTypeUuid'], why);
  } else if (kept.noun?.[0] === 'policy set') {
    const types = raw['resourceTypeUuids'];
    for (const uuid of Array.isArray(types) ? types : []) {
      need(
        'resource type',
        uuid,
        `offered by policy set '${kept.shown}', which the preset keeps`
      );
    }
  }
  return needed;
}

/** The agent types of the plain agents that have a type of their own in a preset. */
const OWN_AGENT_TYPES = new Set(['AIAgent', 'SoftwarePublisher']);

/** What a pattern of each type is matched against, as the help, the lists and the schema say it. */
export const PRESET_MATCHED_BY: Readonly<Record<string, string>> =
  Object.freeze({
    apps: 'name',
    'authz-policies': 'name (a resource type also by id)',
    'oauth-clients': 'id',
    agents: 'id',
    saml: 'entity id (a circle of trust by name)',
    'oauth-cimd-profiles': 'id',
    'oauth-issuers': 'id',
    'oauth-software-publishers': 'id',
    themes: 'id or name',
    services: 'service id',
    journeys: 'name',
    scripts: 'id or name',
    'secretstore-mappings': 'secret label',
    'iga-workflows': 'id',
    schedules: 'name',
    'connector-mappings': 'name',
    connectors: 'name',
    'connector-servers': 'name',
    'remote-proxies': 'name',
    nodes: 'id or name',
    'email-templates': 'name',
    endpoints: 'name',
    locales: 'name',
    'terms-and-conditions': 'version',
    cors: 'id',
    telemetry: 'id',
    'internal-roles': 'id or name',
    variables: 'ESV id',
    secrets: 'ESV id',
  });

/** The singular and plural of the objects of a type, and how they are listed. */
export const PRESET_OBJECT_LISTERS: PresetListers = Object.freeze({
  apps: {
    one: 'application',
    many: 'applications',
    list: async () =>
      (await lib().app.readApplications()).map((app) =>
        byName(app.name, app._id, app)
      ),
    derive: partsOfApplication,
  },
  'authz-policies': {
    one: 'authorization object',
    many: 'authorization objects',
    list: async () => [
      ...(await lib().authz.policy.readPolicies()).map((policy) => ({
        ...byText(policy._id, policy),
        noun: ['policy', 'policies'] as [string, string],
      })),
      ...(await lib().authz.policySet.readPolicySets()).map((set) => ({
        ...byText(set.name, set),
        noun: ['policy set', 'policy sets'] as [string, string],
      })),
      ...(await lib().authz.resourceType.readResourceTypes()).map((type) => ({
        ...byIdOrName(type.uuid, type.name, type),
        noun: ['resource type', 'resource types'] as [string, string],
      })),
    ],
    derive: partsOfPolicy,
  },
  'oauth-clients': {
    one: 'OAuth2 client',
    many: 'OAuth2 clients',
    list: async () =>
      (await lib().oauth2oidc.client.readOAuth2Clients()).map((client) =>
        byText(client._id, client)
      ),
  },
  agents: {
    one: 'agent',
    many: 'agents',
    list: async () => [
      ...(await lib().agent.readAgents(false))
        .filter((agent) => !OWN_AGENT_TYPES.has(agent._type?._id as string))
        .map((agent) => byText(agent._id, agent)),
      ...(await orNone(() => lib().agent.readAIAgents(false))).map((agent) => ({
        ...byText(agent._id, agent),
        noun: ['AI agent', 'AI agents'] as [string, string],
      })),
    ],
  },
  saml: {
    one: 'SAML provider',
    many: 'SAML providers',
    list: async () => [
      ...(await lib().saml2.entityProvider.readSaml2ProviderStubs()).map(
        (stub) => byText(stub.entityId, stub)
      ),
      ...(await lib().saml2.circlesOfTrust.readCirclesOfTrust()).map(
        (circle) => ({
          ...byText(circle._id, circle),
          noun: ['circle of trust', 'circles of trust'] as [string, string],
        })
      ),
    ],
  },
  'oauth-cimd-profiles': {
    one: 'CIMD profile',
    many: 'CIMD profiles',
    list: async () =>
      (await orNone(() => lib().oauth2oidc.cimd.readCIMDProfiles())).map(
        (profile) => byText(profile._id, profile)
      ),
  },
  'oauth-issuers': {
    one: 'trusted JWT issuer',
    many: 'trusted JWT issuers',
    list: async () =>
      (await lib().oauth2oidc.issuer.readOAuth2TrustedJwtIssuers()).map(
        (issuer) => byText(issuer._id, issuer)
      ),
  },
  'oauth-software-publishers': {
    one: 'software publisher',
    many: 'software publishers',
    list: async () =>
      (await lib().agent.readAgents(false))
        .filter((agent) => agent._type?._id === 'SoftwarePublisher')
        .map((agent) => byText(agent._id, agent)),
  },
  themes: {
    one: 'theme',
    many: 'themes',
    // a realm that has no theme configuration has no theme
    list: async () =>
      (await orNone(() => lib().theme.readThemes())).map((theme) =>
        byIdOrName(theme._id, theme.name, theme)
      ),
  },
  services: {
    one: 'service',
    many: 'services',
    // the id of a service is the id of its type, which is what the delete of the step compares
    list: async () =>
      (await lib().service.getListOfServices(false)).map((service) =>
        byText(service._type?._id ?? service._id, service)
      ),
  },
  journeys: {
    one: 'journey',
    many: 'journeys',
    list: async () =>
      (await lib().authn.journey.readJourneys()).map((journey) =>
        byText(journey._id, journey)
      ),
  },
  scripts: {
    one: 'script',
    many: 'scripts',
    list: async () =>
      (await lib().script.readScripts()).map((script) =>
        byIdOrName(script._id, script.name, script)
      ),
  },
  'secretstore-mappings': {
    one: 'secret store mapping',
    many: 'secret store mappings',
    list: async () =>
      (
        await lib().secretStore.readSecretStoreMappings(
          'ESV',
          'GoogleSecretManagerSecretStoreProvider',
          false
        )
      ).map((mapping) => byText(mapping._id, mapping)),
  },
  'iga-workflows': {
    one: 'workflow',
    many: 'workflows',
    list: async () => {
      if (!state.getIsIGA()) return [];
      const ids = new Map<string, unknown>();
      // a draft and a published workflow share one id
      for (const workflow of await lib().cloud.iga.workflow.readWorkflows()) {
        ids.set(String(workflow.id), workflow);
      }
      return [...ids].map(([id, workflow]) => byText(id, workflow));
    },
  },
  schedules: {
    one: 'schedule',
    many: 'schedules',
    list: async () => idmEntities('schedule'),
  },
  'connector-mappings': {
    one: 'mapping',
    many: 'mappings',
    list: async () =>
      (await lib().idm.mapping.readMappings())
        .filter((mapping) => typeof mapping.name === 'string')
        .map((mapping) => byText(mapping.name, mapping)),
  },
  connectors: {
    one: 'connector',
    many: 'connectors',
    list: async () =>
      (await lib().idm.connector.readConnectors())
        .filter((connector) =>
          String(connector._id).startsWith('provisioner.openicf/')
        )
        .map((connector) =>
          byText(
            String(connector._id).slice('provisioner.openicf/'.length),
            connector
          )
        ),
  },
  'connector-servers': {
    one: 'connector server',
    many: 'connector servers',
    list: async () => {
      let entity: Record<string, unknown>;
      try {
        entity = await lib().idm.config.readConfigEntity(
          'provisioner.openicf.connectorinfoprovider'
        );
      } catch (error) {
        if (isNotFoundError(error)) return [];
        throw error;
      }
      const clients = entity['remoteConnectorClients'];
      return (Array.isArray(clients) ? clients : [])
        .filter((client) => typeof client?.name === 'string' && client.name)
        .map((client) => byText(client.name, client));
    },
  },
  'remote-proxies': {
    one: 'remote proxy',
    many: 'remote proxies',
    list: async () => {
      const proxy = lib().idm.remoteProxy;
      const prefix = `${proxy.REMOTE_PROXY_TYPE}/`;
      return (await proxy.readRemoteProxies()).map((one) =>
        byText(String(one._id).replace(prefix, ''), one)
      );
    },
  },
  nodes: {
    one: 'custom node',
    many: 'custom nodes',
    list: async () =>
      (await lib().authn.node.readCustomNodes()).map((node) =>
        byIdOrName(node._id, node.displayName, node)
      ),
  },
  'email-templates': {
    one: 'email template',
    many: 'email templates',
    list: async () =>
      (await lib().email.template.readEmailTemplates()).map((template) =>
        byText(String(template._id).slice('emailTemplate/'.length), template)
      ),
  },
  endpoints: {
    one: 'endpoint',
    many: 'endpoints',
    list: async () => idmEntities('endpoint'),
  },
  locales: {
    one: 'locale',
    many: 'locales',
    list: async () => idmEntities('uilocale'),
  },
  'terms-and-conditions': {
    one: 'terms and conditions version',
    many: 'terms and conditions versions',
    list: async () => {
      let terms: Record<string, unknown>;
      try {
        terms = await lib().idm.config.readConfigEntity('selfservice.terms');
      } catch (error) {
        if (isNotFoundError(error)) return [];
        throw error;
      }
      const versions = terms['versions'];
      return (Array.isArray(versions) ? versions : []).map((version) =>
        byText(version?.version, version)
      );
    },
  },
  cors: {
    one: 'CORS configuration',
    many: 'CORS configurations',
    list: async () => {
      const exported = await lib().service.exportService('CorsService', true);
      return (exported.service['CorsService']?.nextDescendents ?? []).map(
        (configuration) => byText(configuration._id, configuration)
      );
    },
  },
  telemetry: {
    one: 'log exporter',
    many: 'log exporters',
    list: async () =>
      Object.values((await lib().cloud.telemetry.readTelemetry()) ?? {})
        .filter(Array.isArray)
        .flatMap((exporters) =>
          (exporters as { id?: string }[]).map((exporter) =>
            byText(exporter.id, exporter)
          )
        ),
  },
  'internal-roles': {
    one: 'internal role',
    many: 'internal roles',
    list: async () =>
      (await lib().role.readInternalRoles()).map((role) =>
        byIdOrName(role._id, role.name, role)
      ),
  },
  variables: {
    one: 'environment variable',
    many: 'environment variables',
    list: async () =>
      (await lib().cloud.variable.readVariables()).map((variable) =>
        byText(variable._id, variable)
      ),
  },
  secrets: {
    one: 'environment secret',
    many: 'environment secrets',
    list: async () =>
      (await lib().cloud.secret.readSecrets()).map((secret) =>
        byText(secret._id, secret)
      ),
  },
});
