/**
 * The config-manager kind `oauth-issuers`: OAuth2 trusted JWT issuers (the agent type
 * `TrustedJwtIssuer`: the issuers whose signed JWTs an OAuth 2.0 provider accepts as grants, a trust
 * anchor) as files of the fr-config-manager tree,
 * `realms/<realm>/realm-config/agents/TrustedJwtIssuer/<id>.json`.
 *
 * The pull and the push are the library's file-set functions (`pullTrustedJwtIssuersConfig`,
 * `pushTrustedJwtIssuersConfig`), run through the runners for one agent type of {@link ./ConfigManagerAgentKind}, which hold
 * what every command of the family does with a command line (the realm, a name, the root realm of a Cloud tenant,
 * `--allow-failures`). What is specific to issuers is here, and in the library:
 * - the type exists on every deployment, so there is no check of availability: a realm that cannot be read is a failed
 *   realm;
 * - the file is the single read of the issuer in the plain shape (a property that is set on the object as its value;
 *   nothing for one that is unset or inherited), the same shape of file that `pull agents` writes for the types it handles;
 * - an issuer is a trust anchor: a `jwkSet` that holds private or secret key material is not written: the file has
 *   `${<ID>_JWKSET}` in its place, a notice says so and never prints the key, and a push fills the variable and never
 *   deletes.
 */
import { frodo } from '@rockcarver/frodo-lib';
import {
  agentKindFilePath,
  pullAgentKindFileSet,
  pushAgentKindFileSet,
  showAgentKindDeletePlan,
  type AgentKindSpec,
  type DeleteHooks,
} from './ConfigManagerAgentKind';

const { issuer } = frodo.oauth2oidc;

/** The agent type of a trusted JWT issuer, which names the folder of its files. */
export const TRUSTED_JWT_ISSUER_AGENT_TYPE = 'TrustedJwtIssuer';

/** The name of the kind, which is the name of its commands. */
export const OAUTH_ISSUERS_KIND = 'oauth-issuers';

/** What the kind is called in its messages. */
export const TRUSTED_JWT_ISSUER_KIND: AgentKindSpec = {
  agentType: TRUSTED_JWT_ISSUER_AGENT_TYPE,
  label: 'trusted JWT issuer',
  plural: 'trusted JWT issuers',
};

/**
 * The path of the file of a trusted JWT issuer, relative to the working directory.
 * @param {string} realm the realm, as the state names it
 * @param {string} fileName the file name without the extension
 * @returns {string} `realms/<realm or root>/realm-config/agents/TrustedJwtIssuer/<fileName>.json`
 */
export const trustedJwtIssuerFilePath = (
  realm: string,
  fileName: string
): string => agentKindFilePath(TRUSTED_JWT_ISSUER_AGENT_TYPE, realm, fileName);

/**
 * Export the trusted JWT issuers of every realm (or one realm, or one issuer) as one file per
 * issuer. The library lists the issuers of a realm and reads them one by one (there are few); with a name
 * the list is not read: the issuer is read by its name (the name of the object, not its `iss` URL), and an
 * issuer that does not exist fails.
 *
 * Every issuer is one operation of an {@link OperationRun}: an issuer that cannot be read or
 * written, and a realm whose issuers cannot be listed, are named in one summary and the others are
 * still pulled. A named issuer that does not exist, a name without a single realm and an
 * overrides file that cannot be read fail the command whatever `--allow-failures` says. A `jwkSet`
 * with private or secret key material is replaced by a placeholder and a notice, not a failure,
 * and the key is never printed.
 * @param {string} name optional name: pull only that issuer (needs a single realm)
 * @param {string} realm optional realm: pull only from that realm. Default: every realm (the root realm of a Cloud tenant has no trusted JWT issuers)
 * @param {boolean} quiet true for the step of `pull all`: say nothing when there is nothing to export
 * @param {boolean} allowFailures true to report issuers that could not be pulled but still succeed. Default: false
 * @param {string | null} overridesFile optional JSON file with `{ "<realm>": [ { "id": "<issuer>", "overrides": { ... } } ] }`, for values that differ between environments
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerExportTrustedJwtIssuers(
  name?: string,
  realm?: string,
  quiet: boolean = false,
  allowFailures: boolean = false,
  overridesFile?: string | null
): Promise<boolean> {
  return pullAgentKindFileSet(
    TRUSTED_JWT_ISSUER_KIND,
    ({ realm: one, select, overrides }) =>
      issuer.pullTrustedJwtIssuersConfig(one, select, overrides),
    { name, realm, quiet, allowFailures, overridesFile }
  );
}

/**
 * Import the trusted JWT issuers of the files `realms/<realm>/realm-config/agents/TrustedJwtIssuer/<name>.json`
 * (what `pull oauth-issuers` writes) into the realms they are in: an
 * issuer that does not exist is created and one that does is replaced by the file. An issuer is a
 * trust anchor (a JWT signed by it is accepted as a grant), so a pull request that changes a file
 * changes who may obtain tokens after the next push: read the files before pushing them. Nothing
 * is ever deleted. The id is the `_id` of the file (a file without one fails: an id is never read from
 * the name of a file); `${NAME}` is filled from
 * `-E/--env`, else from `--env-file`, else from the environment variable of the process (see
 * `src/utils/domain/PlaceholderValues.ts`); a file of another `_type` is refused before anything is sent
 * for it, and a file without `_type` is accepted.
 *
 * The server completes an object it creates with its defaults, so an issuer that did not exist is
 * written a second time to make the tenant equal to the file; if that second write fails the issuer is a failure
 * that says it was created. An attribute that the server refuses is left out by the library, which tells the caller;
 * the issuer stays stored without it, and counts as a failure unless failures are allowed (cli#1338). The type
 * exists on every deployment, so there is no check of availability. See {@link pushAgentKindFileSet} for how files,
 * failures and the name work.
 * @param {string} name optional name: push only the file of that issuer (needs a single realm)
 * @param {string} realm optional realm: push only that realm. Default: every realm folder of the tree (the root realm of a Cloud tenant has no trusted JWT issuers)
 * @param {boolean} allowFailures true to report issuers that could not be pushed but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportTrustedJwtIssuers(
  name?: string,
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  return pushAgentKindFileSet(
    TRUSTED_JWT_ISSUER_KIND,
    (reader, one) => issuer.pushTrustedJwtIssuersConfig(reader, one),
    { name, realm, allowFailures }
  );
}

/** What the delete of trusted JWT issuers reads and deletes. */
const deleteHooks: DeleteHooks = {
  list: () => issuer.readOAuth2TrustedJwtIssuers(),
  remove: (id) => issuer.deleteOAuth2TrustedJwtIssuer(id),
  effect:
    'Tokens and JWT grants signed by these issuers are rejected until a trusted JWT issuer for them exists again.',
};

/**
 * Show which trusted JWT issuers a delete would delete and what that does to the grants they
 * allow, without deleting anything.
 * @param {string} name optional name: only that issuer
 * @param {string} realm optional realm: only that realm
 * @returns {Promise<boolean>} false, after printing why, if the issuers cannot be read
 */
export async function showTrustedJwtIssuerDeletePlan(
  name?: string,
  realm?: string
): Promise<boolean> {
  return showAgentKindDeletePlan(
    TRUSTED_JWT_ISSUER_KIND,
    deleteHooks,
    name,
    realm
  );
}
