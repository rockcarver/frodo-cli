import { frodo } from '@rockcarver/frodo-lib';
import { isNotFoundError } from '../utils/advice/ErrorCause';
import type { KeepRule } from '../utils/operation/KeptItems';
import { printError, printMessage } from '../utils/terminal/Console';
import { sortListing, sortOut } from './CirclesOfTrustOps';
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
 * providers, after the providers that they list, like any other configuration
 * ([the record on deleting the whole configuration, circles of trust included](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0068-one-object-or-one-type-is-deleted-by-the-delete-command-of-its-own-group-and-the-configuration-group-deletes-the-whole-configuration-circles-of-trust-included.md),
 * proposed): the step lists them, names what it keeps and deletes one at a time,
 * by the rule of `frodo saml cot delete`. A circle that still lists a provider
 * that was not deleted is kept, and that is a refusal that no option forgives;
 * `--force` deletes it anyway (the provider stays), as it deletes a journey that
 * something still names.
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
 * The circles of trust of the realm as candidates. Which circle is deleted and
 * which is kept is the rule of `frodo saml cot delete` (`sortOut` in
 * `CirclesOfTrustOps.ts`, the one rule of the repository): a circle that lists a
 * provider that exists is kept unless `force` is set, a SAML 2.0 entry for a
 * provider that is not there is dangling and does not count, an entry that is
 * not SAML 2.0 cannot be looked up and counts as a provider that exists, and a
 * circle that does not say which providers it lists is kept whatever `force`
 * says. Here a provider exists when it is still there after the providers step,
 * so the providers that the run deletes do not count and a plan says what a run
 * does. A circle that is kept is deleted anyway by `force` (the providers stay;
 * the circle only stops listing them). The line of every circle that is deleted
 * names the providers that it lists, so that a person sees which federation the
 * delete ends, and the line of a circle that `force` deletes although a provider
 * is still there says so.
 * @param {Parameters<typeof sortOut>[0]} circles the circles of trust the realm holds
 * @param {ReadonlySet<string>} remaining the entity ids of the SAML providers that are still there
 * @param {boolean} force true to delete a circle that lists a provider that is still there
 * @param {ReadonlyMap<string, string[]>} listedBefore what each circle listed before the run deleted anything (by circle id, as the tenant lists it): the rule and the lines go by these, so that a plan and a run name the same providers whether or not the tenant drops a deleted provider from its circles; a circle that is not in it is judged by what it lists now
 * @returns {DeleteCandidate[]} the candidates, in the order of the circles
 */
export function circleOfTrustCandidates(
  circles: Parameters<typeof sortOut>[0],
  remaining: ReadonlySet<string>,
  force: boolean = false,
  listedBefore: ReadonlyMap<string, string[]> = new Map()
): DeleteCandidate[] {
  const judging = circles.map((circle) => {
    const before = listedBefore.get(circle._id as string);
    return before ? { ...circle, trustedProviders: before } : circle;
  });
  const { toDelete, kept } = sortOut(judging, force, remaining);
  const quoted = (names: string[]) =>
    names.map((name) => `'${name}'`).join(', ');
  return judging.map((circle) => {
    const id = circle._id as string;
    const keptCircle = kept.find(({ cot }) => cot === circle);
    if (keptCircle?.reason === 'unreadable') {
      return {
        id,
        keep: 'it does not say which providers it lists, so it is not known whether it lists any. --force does not change that',
      };
    }
    // what the rule decided: it puts every circle among the ones it keeps or the ones it deletes, and the lines say that
    const judged = keptCircle ?? toDelete.find(({ cot }) => cot === circle);
    const listing = judged?.listing;
    // the providers, named in the order of the circle as the rule names them
    const names = ((circle.trustedProviders as string[] | undefined) ?? []).map(
      (entry) => {
        const one = sortListing([entry], remaining);
        return [...one.existing, ...one.dangling][0];
      }
    );
    const providers =
      names.length > 0 ? `trusted providers: ${names.join(', ')}` : '';
    const existing = listing?.existing ?? [];
    if (!keptCircle && existing.length === 0) {
      return { id, note: providers ? ` (${providers})` : undefined };
    }
    // the entries that cannot be looked up are the ones that are not SAML 2.0
    const unknown = [...(listing?.unchecked ?? [])];
    const left = existing.filter((name) => {
      const at = unknown.indexOf(name);
      if (at === -1) return true;
      unknown.splice(at, 1);
      return false;
    });
    const notSaml2 = listing?.unchecked ?? [];
    const reasons = [
      left.length > 0
        ? `${left.length === 1 ? 'the SAML provider' : 'the SAML providers'} ${quoted(left)}, ${left.length === 1 ? 'which was' : 'which were'} not deleted`
        : '',
      notSaml2.length > 0
        ? `${notSaml2.length === 1 ? 'the provider' : 'the providers'} ${quoted(notSaml2)}, ${notSaml2.length === 1 ? 'which is not SAML 2.0 and cannot be looked up, so it counts as one that exists' : 'which are not SAML 2.0 and cannot be looked up, so they count as ones that exist'}`
        : '',
    ]
      .filter(Boolean)
      .join(', and ');
    const stays =
      existing.length === 1 ? 'the provider stays' : 'the providers stay';
    // a circle that the rule keeps is kept; one that it deletes although it lists a provider that exists is deleted
    // because `force` was given, and the line says so
    return keptCircle
      ? {
          id,
          keep: `it still lists ${reasons}. Use --force to delete it anyway, ${stays}`,
        }
      : {
          id,
          note: ` (${providers}; it still lists ${reasons}, and --force deletes it anyway)`,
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
  /** Why an object is kept (a preset). */
  keep?: KeepRule;
};

/** The candidates with the ones that a preset keeps marked: an object that is kept for another reason stays so. */
const withKeeps = <Item>(
  candidates: DeleteCandidate<Item>[],
  keep: KeepRule | undefined
): DeleteCandidate<Item>[] =>
  keep === undefined
    ? candidates
    : candidates.map((candidate) => ({
        ...candidate,
        keep: candidate.keep ?? keep(candidate.id),
      }));

/** The entity id of an entry of a circle of trust, `<entity id>|<protocol>`. */
const providerOfEntry = (entry: string): string => {
  const at = entry.lastIndexOf('|');
  return at === -1 ? entry : entry.slice(0, at);
};

/**
 * The circles of trust with what a preset keeps of them: one that it names, and one that lists a SAML provider that it
 * keeps, is kept with the preset, which `--force` does not change and which is no failure. The others are judged by
 * the rule of the circles.
 */
function circlesWithKeeps(
  circles: Parameters<typeof sortOut>[0],
  presetProviders: ReadonlySet<string>,
  keep: KeepRule,
  judge: (rest: Parameters<typeof sortOut>[0]) => DeleteCandidate[],
  listedBefore: ReadonlyMap<string, string[]>
): { candidates: DeleteCandidate[]; byPreset: Set<string> } {
  const byPreset = new Map<string, string>();
  for (const circle of circles) {
    const id = circle._id as string;
    const listed =
      listedBefore.get(id) ??
      (circle.trustedProviders as string[] | undefined) ??
      [];
    const provider = listed
      .map(providerOfEntry)
      .find((one) => presetProviders.has(one));
    const why =
      keep(id) ??
      (provider === undefined
        ? undefined
        : `it lists the SAML provider '${provider}', which the preset keeps`);
    if (why !== undefined) byPreset.set(id, why);
  }
  const judged = judge(
    circles.filter((circle) => !byPreset.has(circle._id as string))
  );
  return {
    candidates: circles.map((circle) => {
      const id = circle._id as string;
      const why = byPreset.get(id);
      return why === undefined
        ? (judged.find((one) => one.id === id) as DeleteCandidate)
        : { id, keep: why };
    }),
    byPreset: new Set(byPreset.keys()),
  };
}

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
  keep,
}: RunAsSelf): Promise<StepOutcome> {
  const outcome = await selectPlanDelete({
    noun: 'OAuth2 client',
    nouns: 'OAuth2 clients',
    realm,
    list: async () =>
      withKeeps(
        oauth2ClientCandidates(
          await frodo.oauth2oidc.client.readOAuth2Clients(),
          self
        ),
        keep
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
  keep,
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
    list: async () => withKeeps(aiAgentCandidates(aiAgents, self), keep),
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
  const { realm, dryRun, allowFailures, self, keep } = run;
  const agents = await selectPlanDelete({
    noun: 'agent',
    nouns: 'agents',
    realm,
    list: async () =>
      withKeeps(
        agentCandidates(await frodo.agent.readAgents(false), self),
        keep
      ),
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
  keep,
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
          if (Array.isArray(circle.trustedProviders)) {
            listedBefore.set(circle._id as string, circle.trustedProviders);
          }
        }
      } catch {
        // see above
      }
      return withKeeps(samlProviderCandidates(stubs), keep);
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
  // the providers that the preset keeps are still there
  const presetProviders = new Set(keep === undefined ? [] : providers.keptIds);
  const keptCircles: string[] = [];
  const circles = await selectPlanDelete({
    noun: 'circle of trust',
    nouns: 'circles of trust',
    realm,
    list: async () => {
      const read = await frodo.saml2.circlesOfTrust.readCirclesOfTrust();
      const judge = (circles: Parameters<typeof sortOut>[0]) =>
        circleOfTrustCandidates(circles, remaining, force, listedBefore);
      const { candidates, byPreset } =
        keep === undefined
          ? { candidates: judge(read), byPreset: new Set<string>() }
          : circlesWithKeeps(read, presetProviders, keep, judge, listedBefore);
      // what the preset keeps is no refusal
      for (const candidate of candidates.filter(
        (one) => one.keep && !byPreset.has(one.id)
      )) {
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
    // the providers that the preset keeps are still there and may name a journey
    spared: [...presetProviders],
    ...(circles.keptIds.length > 0 ? { stays: circles.keptIds } : {}),
    // a circle lists providers and names no journey: the providers were deleted, so the journeys that they named are free
    ...(keptCircles.length > 0 ? { keptNameNothing: true } : {}),
  };
}
