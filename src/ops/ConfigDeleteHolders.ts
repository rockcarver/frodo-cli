import { frodo } from '@rockcarver/frodo-lib';
import { printError, printMessage } from '../utils/Console';
import { isNotFoundError } from '../utils/ErrorCause';
import { printable } from '../utils/PlainName';
import {
  selectPlanDelete,
  type DeleteCandidate,
  type SelectOutcome,
  type StepOutcome,
} from './ConfigDeleteSelect';
import { isSelf, type SelfIdentity } from './ConfigDeleteSelf';

/**
 * The steps of `frodo config delete` for the objects that name a journey of
 * their own: the OAuth2 clients, the agents and the AI agents, and the SAML
 * providers of a realm. Each is a select-plan-delete (see
 * `ConfigDeleteSelect.ts`): the realm is listed once, the objects that the run
 * must not delete are named and kept, and the others are deleted one by one.
 *
 * The identity that the run logs in with is never deleted. A software publisher
 * is a subtype of the agent supertype, but it has a step of its own, so the
 * step of the agents leaves it to that step, as the delete of all agents does.
 * The circles of trust of a realm are deleted by the step of the SAML
 * providers, after the providers that they list: no regular command deletes
 * them, so the step lists them, names what it keeps and deletes one at a time.
 * A circle that still lists a provider that was not deleted is kept, and that
 * is a refusal that no option forgives; `--force` deletes it anyway (the
 * provider stays), as it deletes a journey that something still names.
 */

/** Why an object that the run logs in with is kept. */
const IDENTITY_OF_THE_RUN = 'it is the identity this run uses';

/** The agent type of an OAuth2 software publisher, which has a step of its own. */
const SOFTWARE_PUBLISHER = 'SoftwarePublisher';

/** The agent type of an AI agent, which is deleted by its own delete. */
const AI_AGENT = 'AIAgent';

/**
 * The OAuth2 clients of the realm as candidates: all are deleted but the one
 * that the run logs in with.
 * @param {{ _id?: string }[]} clients the OAuth2 clients the realm holds
 * @param {SelfIdentity[]} self the identities of the run
 * @returns {DeleteCandidate[]} the candidates
 */
export function oauth2ClientCandidates(
  clients: { _id?: string }[],
  self: SelfIdentity[]
): DeleteCandidate[] {
  return clients.map((client) => ({
    id: client._id as string,
    keep: isSelf(self, client._id as string) ? IDENTITY_OF_THE_RUN : undefined,
  }));
}

/**
 * The agents of the realm as candidates. The software publishers are left to
 * their own step, the AI agents to the delete of AI agents (a tenant may list
 * them with the other agents), and the identity of the run is kept.
 * @param {{ _id?: string; _type?: { _id?: string } }[]} agents the agents the realm lists
 * @param {SelfIdentity[]} self the identities of the run
 * @returns {DeleteCandidate[]} the candidates; the AI agents are left out, not kept, because the next operation lists them
 */
export function agentCandidates(
  agents: { _id?: string; _type?: { _id?: string } }[],
  self: SelfIdentity[]
): DeleteCandidate[] {
  return agents
    .filter((agent) => agent._type?._id !== AI_AGENT)
    .map((agent) => {
      const id = agent._id as string;
      return {
        id,
        keep:
          agent._type?._id === SOFTWARE_PUBLISHER
            ? 'the software publishers step deletes it'
            : isSelf(self, id)
              ? IDENTITY_OF_THE_RUN
              : undefined,
      };
    });
}

/**
 * The AI agents of the realm as candidates: all are deleted but the identity of
 * the run.
 * @param {{ _id?: string }[]} agents the AI agents the realm holds
 * @param {SelfIdentity[]} self the identities of the run
 * @returns {DeleteCandidate[]} the candidates
 */
export function aiAgentCandidates(
  agents: { _id?: string }[],
  self: SelfIdentity[]
): DeleteCandidate[] {
  return agents.map((agent) => ({
    id: agent._id as string,
    keep: isSelf(self, agent._id as string) ? IDENTITY_OF_THE_RUN : undefined,
  }));
}

/** One provider that a circle of trust lists. */
type ListedProvider = {
  /** The entity id of a SAML 2.0 provider, or the whole entry for any other. */
  name: string;
  /** True for a SAML 2.0 provider, the only kind that this command can look up. */
  saml2: boolean;
};

/**
 * The providers that a circle of trust lists. The tenant lists each as
 * `<entity id>|<protocol>`: the ending goes away for SAML 2.0 (`|saml2`), whose
 * providers this command reads and deletes, and the whole entry stays for any
 * other (`|wsfed`, or an entry with no ending), which it cannot look up.
 * @param {{ trustedProviders?: string[] }} circle the circle of trust
 * @returns {ListedProvider[]} the providers, in the order of the circle
 */
function listedProviders(circle: {
  trustedProviders?: string[];
}): ListedProvider[] {
  return (circle.trustedProviders ?? []).map((entry) =>
    /\|saml2$/.test(entry)
      ? { name: entry.replace(/\|saml2$/, ''), saml2: true }
      : { name: entry, saml2: false }
  );
}

/**
 * The circles of trust of the realm as candidates: every one is deleted, except
 * a circle that still lists a provider that is still there. That is a SAML 2.0
 * provider whose delete failed, and any provider that is not SAML 2.0: this
 * command can only look up SAML 2.0 providers, so such an entry counts as a
 * provider that exists. That circle is kept, unless `force` is set, which
 * deletes it anyway (the providers stay; the circle only stops listing them).
 * A circle that lists only SAML 2.0 providers that are not there is deleted.
 * The line of every circle that is deleted names the providers that it lists, so
 * that a person sees which federation the delete ends, and the line of a circle
 * that `force` deletes although a provider is still there says so.
 * @param {{ _id?: string; trustedProviders?: string[] }[]} circles the circles of trust the realm holds
 * @param {ReadonlySet<string>} remaining the entity ids of the SAML providers that are still there
 * @param {boolean} force true to delete a circle that lists a provider that is still there
 * @param {ReadonlyMap<string, string[]>} listedBefore what each circle listed before the run deleted anything (by circle id): the lines name these, so that a plan and a run name the same providers; a circle that is not in it is named by what it lists now
 * @returns {DeleteCandidate[]} the candidates
 */
export function circleOfTrustCandidates(
  circles: { _id?: string; trustedProviders?: string[] }[],
  remaining: ReadonlySet<string>,
  force: boolean = false,
  listedBefore: ReadonlyMap<string, string[]> = new Map()
): DeleteCandidate[] {
  const quoted = (names: string[]) =>
    names.map((name) => `'${printable(name)}'`).join(', ');
  return circles.map((circle) => {
    const listed = listedProviders(circle);
    const left = listed
      .filter((provider) => provider.saml2 && remaining.has(provider.name))
      .map((provider) => provider.name);
    const unknown = listed
      .filter((provider) => !provider.saml2)
      .map((provider) => provider.name);
    const names = (
      listedBefore.get(circle._id as string) ??
      listed.map((provider) => provider.name)
    ).map((name) => printable(name));
    const providers =
      names.length > 0 ? `trusted providers: ${names.join(', ')}` : '';
    if (left.length + unknown.length === 0) {
      return {
        id: circle._id as string,
        note: providers ? ` (${providers})` : undefined,
      };
    }
    const reasons = [
      left.length > 0
        ? `${left.length === 1 ? 'the SAML provider' : 'the SAML providers'} ${quoted(left)}, ${left.length === 1 ? 'which was' : 'which were'} not deleted`
        : '',
      unknown.length > 0
        ? `${unknown.length === 1 ? 'the provider' : 'the providers'} ${quoted(unknown)}, ${unknown.length === 1 ? 'which is not SAML 2.0 and cannot be looked up, so it counts as one that exists' : 'which are not SAML 2.0 and cannot be looked up, so they count as ones that exist'}`
        : '',
    ]
      .filter(Boolean)
      .join(' and ');
    const stays =
      left.length + unknown.length === 1
        ? 'the provider stays'
        : 'the providers stay';
    return force
      ? {
          id: circle._id as string,
          note: ` (${providers}; it still lists ${reasons}, and --force deletes it anyway)`,
        }
      : {
          id: circle._id as string,
          keep: `it still lists ${reasons}. Use --force to delete it anyway, ${stays}`,
        };
  });
}

/**
 * The SAML entity providers of the realm as candidates, by entity id.
 * @param {{ entityId?: string }[]} stubs the providers the realm holds
 * @returns {DeleteCandidate[]} the candidates, in the order of the entity ids
 */
export function samlProviderCandidates(
  stubs: { entityId?: string }[]
): DeleteCandidate[] {
  return stubs
    .map((stub) => ({ id: stub.entityId as string }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** What a step of this file is asked to do. */
type Run = {
  realm: string;
  dryRun: boolean;
  allowFailures: boolean;
};

/** What a step that spares the identity of the run is asked to do. */
type RunAsSelf = Run & { self: SelfIdentity[] };

/**
 * Deletes, or plans to delete, the OAuth2 clients of one realm, except the one
 * the run logs in with. The realm is the active realm of the state.
 * @param {RunAsSelf} run what to do
 * @returns {Promise<StepOutcome>} whether it went well
 */
export async function deleteOAuth2ClientsOfRealm({
  realm,
  dryRun,
  allowFailures,
  self,
}: RunAsSelf): Promise<StepOutcome> {
  const outcome = await selectPlanDelete({
    noun: 'OAuth2 client',
    nouns: 'OAuth2 clients',
    realm,
    list: async () =>
      oauth2ClientCandidates(
        await frodo.oauth2oidc.client.readOAuth2Clients(),
        self
      ),
    remove: (candidate) =>
      frodo.oauth2oidc.client.deleteOAuth2Client(candidate.id),
    dryRun,
    allowFailures,
  });
  // the client of the run that the step spares is still there, and may name a
  // journey: the journeys step keeps that journey, and no other
  return {
    ok: outcome.ok,
    kept: [],
    left: outcome.left,
    spared: outcome.keptIds,
  };
}

/**
 * Deletes, or plans to delete, the AI agents of one realm, except the identity
 * of the run. The one question that this step asks about the type is the read
 * of the list of the AI agents, as `frodo aiagent delete -a` asks it: the type
 * list of the library (`readAgentTypes`) leaves out the types that have a module
 * of their own, the AI agents among them, so it cannot say whether a realm offers
 * them. A realm whose server does not offer the agent type `AIAgent` answers
 * 404 to that read and has none: that is said in one plain line and is no
 * failure, as for the CIMD profiles. A list that cannot be read for any other
 * reason (a refusal, a server error) is an unreadable list: nothing was tried,
 * so the step fails, and no option forgives it.
 * @param {RunAsSelf} run what to do
 * @returns {Promise<SelectOutcome>} whether it went well, and how many AI agents are still there
 */
async function deleteAiAgentsOfRealm({
  realm,
  dryRun,
  allowFailures,
  self,
}: RunAsSelf): Promise<SelectOutcome> {
  let aiAgents: { _id?: string }[];
  try {
    aiAgents = await frodo.agent.readAIAgents(false);
  } catch (error) {
    if (isNotFoundError(error)) {
      printMessage(
        `Skipped: the server does not offer the agent type '${AI_AGENT}' in realm '${realm}', so it has no AI agents.`
      );
      return {
        ok: true,
        selected: 0,
        left: 0,
        leftIds: [],
        unread: false,
        keptIds: [],
      };
    }
    printError(error, `Error reading the AI agents in realm '${realm}'`);
    return {
      ok: false,
      selected: 0,
      left: 0,
      leftIds: [],
      unread: true,
      keptIds: [],
    };
  }
  return selectPlanDelete({
    noun: 'AI agent',
    nouns: 'AI agents',
    realm,
    list: async () => aiAgentCandidates(aiAgents, self),
    remove: (candidate) => frodo.agent.deleteAIAgent(candidate.id),
    dryRun,
    allowFailures,
  });
}

/**
 * Deletes, or plans to delete, the agents of one realm and then its AI agents,
 * except the identity of the run and the software publishers. Both are tried
 * whatever happened to the first, and the step fails if either failed. The
 * answer counts the objects that a failed delete left and names the AI agents
 * that it spared, so that a journey that one of them names is kept (an AI agent
 * whose journey is gone can no longer be changed). The realm is the active realm
 * of the state.
 * @param {RunAsSelf} run what to do
 * @returns {Promise<StepOutcome>} whether it went well, and how many objects are still there
 */
export async function deleteAgentsOfRealm(
  run: RunAsSelf
): Promise<StepOutcome> {
  const { realm, dryRun, allowFailures, self } = run;
  const agents = await selectPlanDelete({
    noun: 'agent',
    nouns: 'agents',
    realm,
    list: async () =>
      agentCandidates(await frodo.agent.readAgents(false), self),
    remove: (candidate) => frodo.agent.deleteAgent(candidate.id),
    dryRun,
    allowFailures,
  });
  const aiAgents = await deleteAiAgentsOfRealm(run);
  // an AI agent that the step spares (the identity of the run) is still there
  // and may name a journey: the journeys step keeps that journey, and no other;
  // the agents of the other types that it spares name no journey, and a software
  // publisher has a step of its own, so they are not named
  return {
    ok: agents.ok && aiAgents.ok,
    kept: [],
    left: agents.left + aiAgents.left,
    spared: aiAgents.keptIds,
  };
}

/**
 * Deletes, or plans to delete, the SAML entity providers of one realm, and then
 * its circles of trust. A circle of trust lists the providers that it trusts, so
 * the providers go first; a circle that still lists a provider that was not
 * deleted is kept, unless `force` is set, which deletes it anyway (the providers
 * stay), and when the providers could not be read at all, no circle is touched,
 * also with `force`, because nobody knows which provider is still there and
 * `force` deletes only what has been read. A kept circle is a refusal: the
 * answer is `kept`, the exit code is 1 and `allowFailures` does not forgive it.
 * The realm is the active realm of the state.
 * @param {Run & { force?: boolean }} run what to do
 * @returns {Promise<StepOutcome>} whether it went well, and the circles that were kept
 */
export async function deleteSamlProvidersOfRealm({
  realm,
  dryRun,
  allowFailures,
  force = false,
}: Run & { force?: boolean }): Promise<StepOutcome> {
  const listedBefore = new Map<string, string[]>();
  const providers = await selectPlanDelete({
    noun: 'SAML provider',
    nouns: 'SAML providers',
    realm,
    list: async () => {
      const stubs = await frodo.saml2.entityProvider.readSaml2ProviderStubs();
      // what each circle lists before this run touches anything: the lines of
      // a plan and of a run name the same providers, whether or not the
      // tenant drops a deleted provider from its circles. Not read when the
      // providers could not be read, and a circle that cannot be read here is
      // reported when it is read again after the providers.
      try {
        for (const circle of await frodo.saml2.circlesOfTrust.readCirclesOfTrust()) {
          listedBefore.set(
            circle._id as string,
            listedProviders(circle).map((provider) => provider.name)
          );
        }
      } catch {
        // see above
      }
      return samlProviderCandidates(stubs);
    },
    remove: (candidate) =>
      frodo.saml2.entityProvider.deleteSaml2Provider(candidate.id),
    dryRun,
    allowFailures,
    // the library finds the provider by a query on its entity id (a URL as a rule) and puts the id that the tenant
    // minted for it into the path: the entity id is never a path segment, so it is not held to a plain name
    idInPath: false,
  });
  if (providers.unread) {
    printMessage(
      `Not deleting the circles of trust of realm '${realm}': the SAML providers that they list could not be read, so it is not known which are still there${force ? ', and --force does not delete them either: it deletes only what it has read' : ''}.`,
      'error'
    );
    return {
      ok: false,
      kept: [`circles of trust of realm '${realm}'`],
      left: providers.left,
      spared: [],
    };
  }
  const remaining = new Set(providers.leftIds);
  const keptCircles: string[] = [];
  const circles = await selectPlanDelete({
    noun: 'circle of trust',
    nouns: 'circles of trust',
    realm,
    list: async () => {
      const candidates = circleOfTrustCandidates(
        await frodo.saml2.circlesOfTrust.readCirclesOfTrust(),
        remaining,
        force,
        listedBefore
      );
      for (const candidate of candidates.filter(({ keep }) => keep)) {
        keptCircles.push(
          `circle of trust '${candidate.id}' in realm '${realm}'`
        );
      }
      return candidates;
    },
    remove: (candidate) =>
      frodo.saml2.circlesOfTrust.deleteCircleOfTrust(candidate.id),
    dryRun,
    allowFailures,
  });
  return {
    ok: providers.ok && circles.ok,
    kept: keptCircles,
    left: providers.left + circles.left,
    spared: [],
  };
}
