import { frodo, state } from '@rockcarver/frodo-lib';
import { isNotFoundError } from '../utils/advice/ErrorCause';
import { isPlainName, shownName } from '../utils/PlainName';

/**
 * The stock objects that the default of a settings type names by their id: objects that the platform ships and that a
 * tenant can be without (a delete removes journeys, a person removes what the console lets them). A reset writes such a
 * default only after it has read each object that it names, so that it never points a tenant at nothing: the writers
 * (`ConfigDeleteResetWriter.ts`) ask here before they write, in a plan as in a run, and every reset goes through them.
 *
 * The names are read from the target that would be written, not from a list here, so that new default rows change what
 * is checked with them. What a default names and nothing deletes is not checked: the internal system roles, the managed
 * object types, and the organization privileges that the IDM authentication script reads by name.
 */

/** What a stock object is, and so how it is read. */
export type StockKind = 'journey' | 'oauth2-client';

/** Where in the default of a type a stock object is named. */
type StockReference = { kind: StockKind; path: readonly string[] };

/** The places of the defaults that name a stock object, by settings type. */
export const STOCK_REFERENCES: Readonly<
  Record<string, readonly StockReference[]>
> = Object.freeze(
  Object.assign(Object.create(null), {
    authn: [
      { kind: 'journey', path: ['core', 'adminAuthModule'] },
      { kind: 'journey', path: ['core', 'orgConfig'] },
    ],
    'ui-config': [
      {
        kind: 'oauth2-client',
        path: ['configuration', 'platformSettings', 'adminOauthClient'],
      },
    ],
  })
);

/**
 * The admin sign-in client of Identity Cloud, in the root realm. A sign-in that names it is answered with the sign-in
 * page also without a login, so it can be verified where the root realm cannot be read.
 */
const CLOUD_ADMIN_CLIENT = 'idmAdminClient';

/** A stock object that could not be verified, or cannot be used: what it is, and why. */
export type StockProblem = {
  /** The words for the object, as a line says them: `its default names <what>`. */
  what: string;
  /** True if it is not known whether the object is there, false if it is known that it is not, or that it is disabled. */
  unread: boolean;
  /** True for a journey that is there and disabled: nobody can sign in with it. */
  disabled?: boolean;
  /** The error of the read, for the status in the line. */
  error?: unknown;
};

/** Runs `call` with the realm as the active one, and puts the active realm back. */
export async function inRealm<T>(
  realm: string,
  call: () => Promise<T>
): Promise<T> {
  const before = state.getRealm();
  state.setRealm(realm);
  try {
    return await call();
  } finally {
    state.setRealm(before);
  }
}

/** The text at a path of own members, or undefined if there is none. */
function textAt(value: unknown, path: readonly string[]): string | undefined {
  let node: unknown = value;
  for (const key of path) {
    if (
      node === null ||
      typeof node !== 'object' ||
      !Object.hasOwn(node, key)
    ) {
      return undefined;
    }
    node = (node as Record<string, unknown>)[key];
  }
  return typeof node === 'string' && node !== '' ? node : undefined;
}

/** Whether a path is one that is kept, or lies under one. */
export const isKeptPath = (
  path: readonly string[],
  keep: readonly (readonly string[])[]
): boolean =>
  keep.some((kept) => kept.every((part, index) => path[index] === part));

/** Whether a journey as it is read says that it is disabled. One that says nothing is enabled. */
export function isDisabledJourney(journey: unknown): boolean {
  return (
    journey !== null &&
    typeof journey === 'object' &&
    Object.hasOwn(journey, 'enabled') &&
    (journey as { enabled?: unknown }).enabled === false
  );
}

/** The words for a stock object that a default names. */
function wordsFor(kind: StockKind, id: string): string {
  return kind === 'journey'
    ? `the sign-in journey ${shownName(id)}`
    : `the OAuth2 client ${shownName(id)} of the root realm`;
}

/**
 * A library of its own for the host of the run, with the settings that shape its requests and no session and no token:
 * what it asks, it asks without a login. The run's own library would send its session with the request, which the
 * sign-in answers with a code instead of its page.
 */
function anonymousLibrary() {
  const anonymous = frodo.createInstance({
    host: state.getHost(),
    env: state.getEnvs(),
  });
  anonymous.state.setAllowInsecureConnection(
    state.getAllowInsecureConnection()
  );
  anonymous.state.setAuthenticationHeaderOverrides(
    state.getAuthenticationHeaderOverrides()
  );
  anonymous.state.setDebug(state.getDebug());
  anonymous.state.setCurlirize(state.getCurlirize());
  return anonymous;
}

/** Whether the sign-in of Identity Cloud says that its admin client is there, asked without a login. */
async function adminClientAnswers(): Promise<boolean> {
  try {
    const probe = await anonymousLibrary().login.probeDeploymentType(
      state.getHost()
    );
    return probe.responses.idmAdminClient.redirected === true;
  } catch {
    return false;
  }
}

/** Reads one stock object: nothing if it is there and can be used, else what is wrong. */
async function problemOf(
  kind: StockKind,
  id: string,
  realm: string | undefined
): Promise<StockProblem | undefined> {
  const what = wordsFor(kind, id);
  // the library puts an id into the path as it is, and a realm type has a realm
  if (!isPlainName(id) || (kind === 'journey' && realm === undefined)) {
    return { what, unread: true };
  }
  try {
    if (kind === 'journey') {
      const journey = await inRealm(realm as string, () =>
        frodo.authn.journey.readJourney(id)
      );
      if (isDisabledJourney(journey)) {
        return { what, unread: false, disabled: true };
      }
    } else {
      await inRealm('/', () => frodo.oauth2oidc.client.readOAuth2Client(id));
    }
    return undefined;
  } catch (error) {
    // Identity Cloud does not let every login read the root realm
    if (id === CLOUD_ADMIN_CLIENT && (await adminClientAnswers())) {
      return undefined;
    }
    return { what, unread: !isNotFoundError(error), error };
  }
}

/**
 * The stock objects that the target of a settings type names, each once, in the order of the references.
 * @param {string} type the name of the settings type
 * @param {Record<string, unknown>} target what would be written
 * @param {(path: readonly string[]) => boolean} [at] the places that are looked at. Default: all
 * @returns {{ kind: StockKind; id: string }[]} the objects, none for a type that names none
 */
export function stockNamesOf(
  type: string,
  target: Record<string, unknown>,
  at: (path: readonly string[]) => boolean = () => true
): { kind: StockKind; id: string }[] {
  const named = new Map<string, { kind: StockKind; id: string }>();
  for (const { kind, path } of Object.hasOwn(STOCK_REFERENCES, type)
    ? STOCK_REFERENCES[type]
    : []) {
    if (!at(path)) continue;
    const id = textAt(target, path);
    if (id !== undefined) named.set(JSON.stringify([kind, id]), { kind, id });
  }
  return [...named.values()];
}

/**
 * The stock objects that the target of a settings type names and that could not be verified to exist, each once. Empty
 * for a type that names none.
 * @param {string} type the name of the settings type
 * @param {Record<string, unknown>} target what would be written
 * @param {string} [realm] the realm, for a type of a realm
 * @param {string[][]} [keep] the paths that a preset keeps: what is there is the tenant's own and is not checked
 * @returns {Promise<StockProblem[]>} what is wrong, in the order of the references
 */
export async function stockProblemsOf(
  type: string,
  target: Record<string, unknown>,
  realm?: string,
  keep: readonly (readonly string[])[] = []
): Promise<StockProblem[]> {
  const problems: StockProblem[] = [];
  const written = stockNamesOf(type, target, (path) => !isKeptPath(path, keep));
  for (const { kind, id } of written) {
    const problem = await problemOf(kind, id, realm);
    if (problem !== undefined) problems.push(problem);
  }
  return problems;
}
