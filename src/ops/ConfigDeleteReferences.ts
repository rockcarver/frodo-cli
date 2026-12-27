import { frodo, type JourneyReference } from '@rockcarver/frodo-lib';
import { unreadableSources } from '../utils/operation/ReferenceDelete';
import type { SelfIdentity } from './ConfigDeleteSelf';
import { describeReference, HOLDER_RULES } from './JourneyReferenceClearing';

/**
 * What names what, for the order of `frodo config delete`, and the one guard
 * that keeps a journey which something outside the run still names.
 *
 * A delete cannot go in the reverse order of an import: an OAuth2 client or a
 * SAML provider is created before the journey it names, but Access Management
 * refuses to delete a journey that either of them names, and an AI agent that
 * names a deleted journey can no longer be changed. So the steps run holders
 * before targets, and this table is what a test reads to check the order.
 */

/** How a reference is known. */
export type ReferenceFact =
  /** seen on a tenant: the platform refuses or breaks */
  | 'observed'
  /** the library has a lookup for it, the platform's answer is not known */
  | 'lookup'
  /** the platform's answer is assumed and not seen */
  | 'model';

/** A step whose objects name the objects of another step: the holder runs first. */
export type DeleteReference = {
  holder: string;
  target: string;
  fact: ReferenceFact;
  /** What the holder names, for the person who reads the table. */
  names: string;
};

/**
 * The edges of the order, by step name (the names of `config pull all`). A name
 * that is not a step of this version is a planned step; the order test checks
 * that every edge ends at a step or at a planned one.
 */
export const DELETE_REFERENCES: readonly DeleteReference[] = [
  {
    holder: 'oauth-clients',
    target: 'journeys',
    fact: 'observed',
    names: 'the journey of an OAuth2 client',
  },
  {
    holder: 'agents',
    target: 'journeys',
    fact: 'observed',
    names: 'the journey of an AI agent',
  },
  {
    holder: 'saml',
    target: 'journeys',
    fact: 'observed',
    names: 'the journey of a SAML provider',
  },
  {
    holder: 'authz-policies',
    target: 'journeys',
    fact: 'lookup',
    names: 'the journey of a policy condition',
  },
  {
    holder: 'oauth-cimd-profiles',
    target: 'journeys',
    fact: 'lookup',
    names: 'the journey of a CIMD profile',
  },
  {
    holder: 'themes',
    target: 'journeys',
    fact: 'lookup',
    names: 'the journeys a theme is linked to',
  },
  {
    holder: 'services',
    target: 'journeys',
    fact: 'lookup',
    names: 'the journeys of the self-service service',
  },
  {
    holder: 'journeys',
    target: 'scripts',
    fact: 'lookup',
    names: 'the script of a scripted node',
  },
  {
    holder: 'oauth-clients',
    target: 'scripts',
    fact: 'model',
    names: 'the scripts of an OAuth2 client',
  },
  {
    holder: 'saml',
    target: 'scripts',
    fact: 'model',
    names: 'the scripts of a SAML provider',
  },
  {
    holder: 'authz-policies',
    target: 'scripts',
    fact: 'model',
    names: 'the script of a policy condition',
  },
  {
    holder: 'apps',
    target: 'oauth-clients',
    fact: 'lookup',
    names: 'the OAuth2 client an application owns',
  },
  {
    holder: 'apps',
    target: 'connectors',
    fact: 'lookup',
    names: 'the connector an application uses',
  },
  {
    holder: 'apps',
    target: 'connector-mappings',
    fact: 'lookup',
    names: 'the mappings an application uses',
  },
  {
    holder: 'schedules',
    target: 'connectors',
    fact: 'lookup',
    names: 'the connector a reconciliation schedule uses',
  },
  {
    holder: 'schedules',
    target: 'connector-mappings',
    fact: 'lookup',
    names: 'the mapping a schedule runs',
  },
  {
    holder: 'connector-mappings',
    target: 'connectors',
    fact: 'lookup',
    names: 'the connector a mapping reads',
  },
  {
    holder: 'connectors',
    target: 'connector-servers',
    fact: 'lookup',
    names: 'the connector server that is the host of a connector',
  },
  {
    holder: 'journeys',
    target: 'nodes',
    fact: 'model',
    names: 'the custom node types of a journey',
  },
  {
    holder: 'journeys',
    target: 'email-templates',
    fact: 'model',
    names: 'the email templates of the nodes of a journey',
  },
  {
    holder: 'scripts',
    target: 'variables',
    fact: 'model',
    names: 'the variables a script reads',
  },
  {
    holder: 'scripts',
    target: 'secrets',
    fact: 'model',
    names: 'the secrets a script reads',
  },
  {
    holder: 'journeys',
    target: 'variables',
    fact: 'model',
    names: 'the variables a journey reads',
  },
  {
    holder: 'journeys',
    target: 'secrets',
    fact: 'model',
    names: 'the secrets a journey reads',
  },
  {
    holder: 'secretstore-mappings',
    target: 'secrets',
    fact: 'model',
    names: 'the secrets a secret store mapping binds',
  },
  {
    holder: 'connectors',
    target: 'secrets',
    fact: 'model',
    names: 'the secrets of a connector',
  },
  {
    holder: 'telemetry',
    target: 'secrets',
    fact: 'model',
    names: 'the secrets of a log exporter',
  },
  {
    holder: 'telemetry',
    target: 'variables',
    fact: 'model',
    names: 'the variables of a log exporter',
  },
];

/** The step that deletes a sort of holder of a journey, if there is one; a holder with no step is a setting. */
export const HOLDER_STEP: Record<
  JourneyReference['source'],
  string | undefined
> = {
  journey: 'journeys',
  'authentication-settings': undefined,
  'self-service-trees': undefined,
  'oauth2-provider': undefined,
  'oauth2-client': 'oauth-clients',
  'saml2-provider': 'saml',
  'ai-agent': 'agents',
  // no step deletes the agent groups of a realm
  'agent-group': undefined,
  'cimd-profile': 'oauth-cimd-profiles',
  theme: 'themes',
  policy: 'authz-policies',
};

/**
 * The references to a journey that keep it: the holders that Access Management
 * refuses to delete the journey for, or that cannot be changed afterwards (the
 * ones the clearing of `journey delete --force` acts on), unless this run has
 * deleted the holder before the journeys. A holder that is a setting of the
 * realm, another journey, a theme, a policy or a group never keeps a journey: the
 * regular delete of all journeys does not look at them either.
 * @param {JourneyReference[]} references what names the journey
 * @param {ReadonlySet<string>} deletedBefore the steps that this run has run before the journeys
 * @param {ReadonlySet<string>} stillThere the holders that those steps spared, as `<step>:<id>`: they are still there, so they keep the journey that they name
 * @returns {JourneyReference[]} the references that keep the journey
 */
export function keepingReferences(
  references: JourneyReference[],
  deletedBefore: ReadonlySet<string>,
  stillThere: ReadonlySet<string> = new Set()
): JourneyReference[] {
  return references.filter((reference) => {
    if (HOLDER_RULES[reference.source].action !== 'clear') return false;
    const step = HOLDER_STEP[reference.source];
    if (step === undefined || !deletedBefore.has(step)) return true;
    // the step ran, but it spared this holder: it is still there and still names the journey
    return 'id' in reference && stillThere.has(`${step}:${reference.id}`);
  });
}

/** A journey that the run keeps, and why. */
export type KeptJourney = {
  id: string;
  /** What keeps it, one line each. */
  because: string[];
  /** True if the sources could not all be read: nothing is known, so the journey is kept (fail closed). */
  unreadable: boolean;
  /** The holders among `because` that are the identity of the run, which the run never deletes and never clears, so `--force` does not delete a journey that one of them names. */
  identity: string[];
  /** The holders among `because` that a preset keeps, when there are any: the journey is then expected to stay, and `--force` never clears it out of them. */
  preset?: string[];
};

/**
 * Reads what names each journey of a realm and says which journeys the run
 * keeps (RG-1). A journey whose references cannot all be read is kept, because
 * "nothing names it" would be a guess.
 *
 * The library answers for one journey at a time, and every answer reads every
 * source again (journeys, nodes, policies, OAuth2 clients, SAML providers, AI
 * agents, agent groups, CIMD profiles, themes): a realm with 30 journeys costs
 * about 340 requests, once for the plan and once for the run. The library's
 * lookups for mappings, connectors and connector servers take a list and read
 * the sources once; this one does not, and the lookup is the library's, not the
 * command's, so a list of journeys is a change of the library first
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0001-library-is-the-brain-cli-is-a-thin-wrapper.md).
 * @param {string[]} journeyIds the journeys of the realm
 * @param {ReadonlySet<string>} deletedBefore the steps this run has run before the journeys
 * @param {SelfIdentity[]} self the identities of the run: a holder that is one of them is named in `identity`
 * @param {ReadonlySet<string>} stillThere the holders that the steps before the journeys spared, as `<step>:<id>`
 * @param {ReadonlySet<string>} leftAlone the steps that a preset leaves alone: their objects are kept holders
 * @param {ReadonlySet<string>} presetHeld the holders that a preset keeps by name, as `<step>:<id>`
 * @returns {Promise<KeptJourney[]>} the journeys that are kept, in the order of the list
 */
export async function keptJourneys(
  journeyIds: string[],
  deletedBefore: ReadonlySet<string>,
  self: SelfIdentity[] = [],
  stillThere: ReadonlySet<string> = new Set(),
  leftAlone: ReadonlySet<string> = new Set(),
  presetHeld: ReadonlySet<string> = new Set()
): Promise<KeptJourney[]> {
  const kept: KeptJourney[] = [];
  for (const id of journeyIds) {
    try {
      const references = await frodo.authn.journey.findJourneyReferences(id);
      const keeping = keepingReferences(references, deletedBefore, stillThere);
      if (keeping.length > 0) {
        const preset = keeping.filter((reference) => {
          const step = HOLDER_STEP[reference.source];
          return (
            step !== undefined &&
            (leftAlone.has(step) ||
              ('id' in reference && presetHeld.has(`${step}:${reference.id}`)))
          );
        });
        kept.push({
          id,
          because: keeping.map(describeReference),
          unreadable: false,
          identity: keeping
            .filter(
              (reference) =>
                'id' in reference &&
                self.some((identity) => identity.id === reference.id)
            )
            .map(describeReference),
          ...(preset.length > 0
            ? { preset: preset.map(describeReference) }
            : {}),
        });
      }
    } catch (error) {
      kept.push({
        id,
        because: unreadableSources(error),
        unreadable: true,
        identity: [],
      });
    }
  }
  return kept;
}
