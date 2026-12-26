/**
 * Reads the compressed response bodies of the recordings, for the check of the
 * committed files (test/unit/KeyMaterial.test.js).
 */
import { Buffer } from 'buffer';
import zlib from 'zlib';

/**
 * The text of a response body and the way to write a changed one back in the
 * same form: a recording keeps a compressed body as chunks in base64.
 */
export function openContent(content, headers = []) {
  const plain = {
    text: content.text,
    write: (text) => {
      content.text = text;
    },
  };
  if (content.encoding !== 'base64') return plain;
  let chunks = [content.text];
  let listed = false;
  try {
    const parsed = JSON.parse(content.text);
    if (Array.isArray(parsed)) {
      chunks = parsed;
      listed = true;
    }
  } catch {
    // one chunk that is not written as a list
  }
  const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c, 'base64')));
  const encoding = headers.find(
    (h) => h.name.toLowerCase() === 'content-encoding'
  )?.value;
  const codec = {
    br: [zlib.brotliDecompressSync, zlib.brotliCompressSync],
    gzip: [zlib.gunzipSync, zlib.gzipSync],
    deflate: [zlib.inflateSync, zlib.deflateSync],
  }[encoding];
  let text;
  try {
    text = (codec ? codec[0](bytes) : bytes).toString('utf8');
  } catch {
    return plain;
  }
  return {
    text,
    write: (next) => {
      const buffer = Buffer.from(next, 'utf8');
      const chunk = (codec ? codec[1](buffer) : buffer).toString('base64');
      content.text = listed ? JSON.stringify([chunk]) : chunk;
    },
  };
}
