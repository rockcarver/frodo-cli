import { frodo } from '@rockcarver/frodo-lib';
import {
  selectPlanDelete,
  type DeleteCandidate,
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
 * is an agent of the generic agent module, but it has a step of its own, so the
 * step of the agents leaves it to that step, as the delete of all agents does.
 * The circles of trust have no delete command of their own group and are never
 * deleted.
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
  return { ok: outcome.ok, kept: [] };
}

/**
 * Deletes, or plans to delete, the agents of one realm and then its AI agents,
 * except the identity of the run and the software publishers. Both are tried
 * whatever happened to the first, and the step fails if either failed. The
 * realm is the active realm of the state.
 * @param {RunAsSelf} run what to do
 * @returns {Promise<StepOutcome>} whether it went well
 */
export async function deleteAgentsOfRealm({
  realm,
  dryRun,
  allowFailures,
  self,
}: RunAsSelf): Promise<StepOutcome> {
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
  const aiAgents = await selectPlanDelete({
    noun: 'AI agent',
    nouns: 'AI agents',
    realm,
    list: async () =>
      aiAgentCandidates(await frodo.agent.readAIAgents(false), self),
    remove: (candidate) => frodo.agent.deleteAIAgent(candidate.id),
    dryRun,
    allowFailures,
  });
  return { ok: agents.ok && aiAgents.ok, kept: [] };
}

/**
 * Deletes, or plans to delete, the SAML entity providers of one realm. The
 * circles of trust are left alone. The realm is the active realm of the state.
 * @param {Run} run what to do
 * @returns {Promise<StepOutcome>} whether it went well
 */
export async function deleteSamlProvidersOfRealm({
  realm,
  dryRun,
  allowFailures,
}: Run): Promise<StepOutcome> {
  const outcome = await selectPlanDelete({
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
  return { ok: outcome.ok, kept: [] };
}
