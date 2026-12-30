/**
 * Where the value of a `${NAME}` placeholder in a file that the config-manager
 * commands push comes from, said once so that the help texts that mention
 * placeholders cannot say different things. A test checks that they contain it
 * and that it is still true: the library fills a placeholder from the values
 * that `-E/--env` and `--env-file` put into its state and, for a push, last from
 * the environment variable of the process (the switch of the library's state
 * that the config push commands turn on, see
 * `FrodoCommand.fillsPlaceholdersFromProcessEnvironment`).
 */
export const PLACEHOLDER_VALUES_RULE =
  'is filled from -E/--env NAME=value, else from --env-file, else from the environment variable NAME of the process (a file that names a variable copies its value into what is pushed). Credential variables of frodo, of CI systems, of cloud providers and of package registries, such as GITHUB_TOKEN or AWS_SECRET_ACCESS_KEY, are never read from the process, and the names of the variables that were read are listed.';

/** The rule as a sentence of its own. */
export const PLACEHOLDER_VALUES_SENTENCE = `Each \${NAME} ${PLACEHOLDER_VALUES_RULE}`;

/**
 * What a pull does with a key set that holds a private or secret key (decision record 0055, core
 * record 0013), for the help of the pull commands of the kinds that have a `jwkSet`.
 */
export const KEY_SET_PULL_SENTENCE =
  'A key set that holds a private or secret key is not written: the file has ${APP_<REALM>_<ID>_JWKSET} in its place (the realm and the id of the object in upper case) and a warning says so.';

/** What a push does with that placeholder, for the help of the push commands of the same kinds. */
export const KEY_SET_PUSH_SENTENCE =
  'A file that has a variable as its key set (a pull writes ${APP_<REALM>_<ID>_JWKSET} for a key set with a private or secret key) is filled from that variable, which holds the key set as JSON text.';

/**
 * Which confidential clients a pull gives no variable for a secret (the library's rule), for the help of the commands
 * that pull OAuth2 client files.
 */
export const CLIENT_WITHOUT_SECRET_SENTENCE =
  'A client that signs in with a key or a certificate (private_key_jwt, tls_client_auth or self_signed_tls_client_auth) and signs and encrypts no token with its secret gets no such variable. Neither does a client whose secret a secret label supplies (it has a secretLabelIdentifier, signs in with client_secret_basic or client_secret_post and signs and encrypts no token with its secret); a warning says so when no secret store of the realm maps the label.';

/**
 * What a pull does with the secret of an OAuth2 client, for the help of the commands that pull the OAuth2 client files
 * (core record 0013: no secret is written in the clear).
 */
export const CLIENT_SECRET_PULL_SENTENCE = `The secret of a confidential OAuth2 client is not written: the file has \${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET} as its userpassword (the realm and the client id in upper case; an override with a placeholder of your own stays) and a warning says so. ${CLIENT_WITHOUT_SECRET_SENTENCE}`;

/** What a push does with a client whose file holds no secret and that needs none. */
export const CLIENT_WITHOUT_SECRET_PUSH_SENTENCE =
  'A file without a secret, of a client that needs none, is sent with a userpassword of null: Cloud keeps the secret that it has stored, and a new client is created without one. A client whose secret a secret label supplies needs none (it has a secretLabelIdentifier, signs in with client_secret_basic or client_secret_post and signs and encrypts no token with its secret); a warning says so when no secret store of the realm maps the label.';

/** What a push does with the secret of an OAuth2 client, for the help of the commands that push those files. */
export const CLIENT_SECRET_PUSH_SENTENCE = `The OAuth2 client secret of a file is filled in the same way (a pull writes \${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET}); a confidential client that needs its secret and whose file holds none is not pushed, because the write replaces the client. ${CLIENT_WITHOUT_SECRET_PUSH_SENTENCE}`;

/**
 * What `pull apps` does with a key set of the OAuth2 client of an application that holds a
 * private or secret key (decision record 0055): the variable follows the convention of the
 * application folder, as the one of the client secret does.
 */
export const APPLICATION_KEY_SET_PULL_SENTENCE =
  'A key set of the OAuth2 client that holds a private or secret key is not written: oauth2-client.json has ${APP_<REALM>_<CLIENT ID>_JWKSET} in its place (as the variable of the client secret is named) and a warning says so.';

/** What `push apps` does with that placeholder. */
export const APPLICATION_KEY_SET_PUSH_SENTENCE =
  'A key set that a pull replaced by a variable (${APP_<REALM>_<CLIENT ID>_JWKSET}) is filled from that variable, which holds the key set as JSON text.';
