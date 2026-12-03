import { frodo } from '@rockcarver/frodo-lib';
import { printError, printMessage } from '../utils/Console';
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
 * is a refusal that no option forgives.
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

/**
 * The circles of trust of the realm as candidates: every one is deleted, except
 * a circle that still lists a provider that is still there, because that
 * provider was not deleted. A circle lists its providers as `<entity id>|saml2`.
 * @param {{ _id?: string; trustedProviders?: string[] }[]} circles the circles of trust the realm holds
 * @param {ReadonlySet<string>} remaining the entity ids of the providers that are still there
 * @returns {DeleteCandidate[]} the candidates
 */
export function circleOfTrustCandidates(
  circles: { _id?: string; trustedProviders?: string[] }[],
  remaining: ReadonlySet<string>
): DeleteCandidate[] {
  return circles.map((circle) => {
    const listed = (circle.trustedProviders ?? [])
      .map((provider) => provider.replace(/\|saml2$/, ''))
      .find((entityId) => remaining.has(entityId));
    return {
      id: circle._id as string,
      keep:
        listed === undefined
          ? undefined
          : `it still lists the SAML provider '${printable(listed)}', which was not deleted`,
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
  return { ok: outcome.ok, kept: [], left: outcome.left };
}

/**
 * Deletes, or plans to delete, the AI agents of one realm, except the identity
 * of the run. A realm whose server does not offer the agent type `AIAgent` (a
 * deployment without it answers 404 for the type list, which the library reads
 * as no types) has none: that is said in one plain line and is no failure, as
 * for the CIMD profiles. A type list that cannot be read is an unreadable list:
 * nothing was tried, so the step fails, and no option forgives it.
 * @param {RunAsSelf} run what to do
 * @returns {Promise<SelectOutcome>} whether it went well, and how many AI agents are still there
 */
async function deleteAiAgentsOfRealm({
  realm,
  dryRun,
  allowFailures,
  self,
}: RunAsSelf): Promise<SelectOutcome> {
  try {
    if (!(await frodo.agent.readAgentTypes()).includes(AI_AGENT)) {
      printMessage(
        `Skipped: the server does not offer the agent type '${AI_AGENT}' in realm '${realm}', so it has no AI agents.`
      );
      return { ok: true, selected: 0, left: 0, leftIds: [], unread: false };
    }
  } catch (error) {
    printError(error, `Error reading the agent types of realm '${realm}'`);
    return { ok: false, selected: 0, left: 0, leftIds: [], unread: true };
  }
  return selectPlanDelete({
    noun: 'AI agent',
    nouns: 'AI agents',
    realm,
    list: async () =>
      aiAgentCandidates(await frodo.agent.readAIAgents(false), self),
    remove: (candidate) => frodo.agent.deleteAIAgent(candidate.id),
    dryRun,
    allowFailures,
  });
}

/**
 * Deletes, or plans to delete, the agents of one realm and then its AI agents,
 * except the identity of the run and the software publishers. Both are tried
 * whatever happened to the first, and the step fails if either failed. The
 * answer counts the objects that a failed delete left, so that a journey that
 * one of them names is kept (an AI agent whose journey is gone can no longer be
 * changed). The realm is the active realm of the state.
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
  return {
    ok: agents.ok && aiAgents.ok,
    kept: [],
    left: agents.left + aiAgents.left,
  };
}

/**
 * Deletes, or plans to delete, the SAML entity providers of one realm, and then
 * its circles of trust. A circle of trust lists the providers that it trusts, so
 * the providers go first; a circle that still lists a provider that was not
 * deleted is kept, and when the providers could not be read at all, no circle is
 * touched, because nobody knows which provider is still there. A kept circle is
 * a refusal: the answer is `kept`, the exit code is 1 and `allowFailures` does
 * not forgive it. The realm is the active realm of the state.
 * @param {Run} run what to do
 * @returns {Promise<StepOutcome>} whether it went well, and the circles that were kept
 */
export async function deleteSamlProvidersOfRealm({
  realm,
  dryRun,
  allowFailures,
}: Run): Promise<StepOutcome> {
  const providers = await selectPlanDelete({
    noun: 'SAML provider',
    nouns: 'SAML providers',
    realm,
    list: async () =>
      samlProviderCandidates(
        await frodo.saml2.entityProvider.readSaml2ProviderStubs()
      ),
    remove: (candidate) =>
      frodo.saml2.entityProvider.deleteSaml2Provider(candidate.id),
    dryRun,
    allowFailures,
  });
  if (providers.unread) {
    printMessage(
      `Not deleting the circles of trust of realm '${realm}': the SAML providers that they list could not be read, so it is not known which are still there.`,
      'error'
    );
    return {
      ok: false,
      kept: [`circles of trust of realm '${realm}'`],
      left: providers.left,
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
        remaining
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
  };
}
