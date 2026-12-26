/**
 * What a TLS client offers, read from its first message: a server that reads the ClientHello and closes the connection,
 * so that no certificate is needed and nothing has to be answered.
 */
import http from 'http';
import net from 'net';

/** The key exchange groups that the tests name. */
export const X25519 = 0x001d;
export const X25519MLKEM768 = 0x11ec;

/** The versions that the tests name. */
export const TLS_1_3 = 0x0304;
export const TLS_1_2 = 0x0303;

/** The list of 2-byte numbers in `body`, after a length of `lengthBytes` bytes. */
function numbers(body, lengthBytes) {
  const found = [];
  for (let at = lengthBytes; at + 1 < body.length; at += 2) {
    found.push(body.readUInt16BE(at));
  }
  return found;
}

/**
 * The groups and versions of a ClientHello.
 * @param {Buffer} data what the client sent so far
 * @returns {{ groups: number[], versions: number[] } | undefined} undefined while the first record is not complete
 */
export function parseClientHello(data) {
  if (data.length < 5 || data.length < 5 + data.readUInt16BE(3)) {
    return undefined;
  }
  // record header (5), handshake header (4), version (2), random (32)
  let at = 5 + 4 + 2 + 32;
  at += 1 + data.readUInt8(at);
  at += 2 + data.readUInt16BE(at);
  at += 1 + data.readUInt8(at);
  const end = at + 2 + data.readUInt16BE(at);
  at += 2;
  const hello = { groups: [], versions: [] };
  while (at + 4 <= end) {
    const type = data.readUInt16BE(at);
    const length = data.readUInt16BE(at + 2);
    const body = data.subarray(at + 4, at + 4 + length);
    if (type === 10) hello.groups = numbers(body, 2);
    if (type === 43) hello.versions = numbers(body, 1);
    at += 4 + length;
  }
  return hello;
}

/** Read one ClientHello of a socket and close it. */
function readHello(socket, first, found) {
  let data = first;
  const look = () => {
    const hello = parseClientHello(data);
    if (!hello) return;
    socket.removeAllListeners('data');
    found(hello);
    socket.destroy();
  };
  socket.on('data', (chunk) => {
    data = Buffer.concat([data, chunk]);
    look();
  });
  socket.on('error', () => undefined);
  look();
}

/**
 * A server on a loopback port that records what each connection offers.
 * @returns {Promise<{ port: number, hellos: object[], stop: () => Promise<void> }>}
 */
export async function startHelloRecorder() {
  const hellos = [];
  const server = net.createServer((socket) =>
    readHello(socket, Buffer.alloc(0), (hello) => hellos.push(hello))
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    hellos,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * A forward proxy on a loopback port that opens every tunnel it is asked for and then only reads what the client offers
 * inside it. It connects to nothing, so no request leaves the machine.
 * @returns {Promise<{ port: number, hellos: { target: string, groups: number[], versions: number[] }[], stop: () => Promise<void> }>}
 */
export async function startHelloProxy() {
  const hellos = [];
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    response.writeHead(502);
    response.end();
  });
  server.on('connect', (request, socket, head) => {
    sockets.add(socket);
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    readHello(socket, head, (hello) =>
      hellos.push({ target: request.url, ...hello })
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    hellos,
    stop: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
