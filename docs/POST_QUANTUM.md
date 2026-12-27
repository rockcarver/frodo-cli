# Post-quantum TLS

A recording of today's traffic could be decrypted later by a quantum computer if the key exchange of its TLS connection is a classical one. The hybrid key exchange `X25519MLKEM768` (X25519 together with ML-KEM-768, FIPS 203) stops that. frodo offers it by default where the other side supports it; `--require-pqc` makes it a condition.

## What is covered, and what is not

**Covered: the key exchange of the connections that frodo makes.** It says nothing about signatures: the certificates of servers, the signatures of tokens and logins, and the signatures of frodo's releases and packages stay classical (RSA or elliptic curve). Stored connection profiles, token caches and the secrets in export files are encrypted with symmetric AES-256-GCM, which a quantum computer does not break.

## Require it

```console
frodo journey list --require-pqc <host>
export FRODO_REQUIRE_PQC=1     # the same for every command
```

`FRODO_REQUIRE_PQC` requires it with any value except `0`, `false`, `no`, `off` and the empty one.

While it is required:

- only TLS 1.3 with `X25519MLKEM768` is offered, to the tenant, inside a proxy tunnel, to an `https:` proxy, by the update check on GitHub and npm, by the download of the application template catalog, and by the requests that the MCP server makes to an external identity provider;
- a connection that does not check the certificate (`-k`, a connection profile saved with it, or `NODE_TLS_REJECT_UNAUTHORIZED=0`) is refused;
- plain HTTP is refused, except to this computer with no proxy: with `HTTP_PROXY` set, `NO_PROXY` has to name the address (`localhost`, `127.0.0.1`);
- a runtime without the group is refused.

A refused connection ends the command with an error that says why. Nothing is sent to the server.

The requirement is off unless you ask for it. It is never saved as a default of a command.

## See what was negotiated

`frodo info <host>` shows the TLS version, the cipher and the key exchange group of the connection; with `--json` or `-s` they are in the member `tls`:

```json
"tls": {
  "host": "openam-matrix.id.forgerock.io:443",
  "protocol": "TLSv1.3",
  "cipher": "TLS_AES_256_GCM_SHA384",
  "keyExchangeGroup": "X25519MLKEM768"
}
```

The member is not there over plain HTTP, and when the connection for it cannot be made (`--verbose` says why). Library users call `frodo.info.getTlsInfo()`.

## Node.js versions

The binaries, the Homebrew formula and the npm package run on Node.js 26, which has OpenSSL 3.5 and so the group. frodo-lib runs on older releases; the requirement needs Node.js 22.20 or later, 24.5 or later, or 26.

## Proxies

- A proxy that only tunnels (`CONNECT`, SOCKS) passes the TLS connection through: the requirement holds from frodo to the tenant.
- A proxy that inspects TLS ends frodo's connection and opens its own. The requirement then covers the first leg only, from frodo to the proxy; what the proxy offers to the tenant is its own setting.
- With an `http:` proxy, the traffic to the tenant stays inside TLS, but the user name and password of the proxy go to the proxy unencrypted. Use an `https:` proxy to keep them encrypted.

## What is outside the requirement

- **Browser login.** The browser makes its own TLS connections.
- **The local servers.** The MCP HTTP server (`frodo mcp server start`) and the web console (`frodo shell --web`) speak plain HTTP and are meant for this computer. An MCP server that listens on another address needs a TLS terminator in front of it that enforces the key exchange you require.
- **The web console page.** It loads its editor from cdnjs: the browser fetches it over its own TLS connection.
- **Scripts of `frodo shell`.** The requests of frodo-lib are held to the requirement. A script that calls `fetch` itself gets the TLS settings, but plain HTTP is not refused for it.
- **Tools that download frodo.** curl, npm, Homebrew and the browser use their own TLS.

## Service account keys

The signing algorithm follows from the key that `--sa-jwk-file` gives: RS256 for an RSA key, ES256, ES384 or ES512 for an elliptic curve key, EdDSA for an Ed25519 key, and the algorithm that an ML-DSA key names. PingOne Advanced Identity Cloud accepts RS256 and ES256. It did not accept ML-DSA (checked in December 2026): a login with such a key fails with an error that names the algorithm. `frodo conn save` creates service accounts with RSA keys.

## Releases without the option

A release that has no `--require-pqc` can be held to the same TLS settings with an OpenSSL configuration file (measured with frodo 5.0.0-45 on macOS arm64, the standalone binary and the npm package, against local servers):

```ini
nodejs_conf = openssl_init
[openssl_init]
ssl_conf = ssl_sect
[ssl_sect]
system_default = sd
[sd]
Groups = X25519MLKEM768
MinProtocol = TLSv1.3
Protocol = -ALL, TLSv1.3
```

```console
OPENSSL_CONF=/path/to/this-file frodo info <host>
```

`Protocol` is the line that keeps TLS 1.2 out. Node.js sets a minimum version of its own after it has read the file, so with `MinProtocol` alone a TLS 1.2 server is still used when it offers a `DHE` key exchange, which is classical. The standalone binary reads the file named in `OPENSSL_CONF` as the npm package does (it ignores `NODE_OPTIONS`). This changes the TLS defaults only: it does not refuse plain HTTP, and `-k` still connects without checking the certificate.
