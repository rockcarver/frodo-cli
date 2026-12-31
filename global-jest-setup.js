import { randomBytes } from 'node:crypto';

export default async () => {
  process.env.TZ = 'UTC';
  // An export encrypts the secrets it holds with this key, a new one for each run. Without it every export test would
  // make a master key file where the tests look for one, and a developer's own key would be read.
  process.env.FRODO_EXPORT_KEY = randomBytes(32).toString('base64');
  process.env.LANG = 'en-US';
  process.env.FRODO_NO_CACHE = 'true';
  process.env.FRODO_NO_UPDATE_CHECK = '1';
  // Tests that run a command on a terminal must not get the notice of a new release; the tests of the notice
  // (test/unit/ReleaseNotes.pty.test.js) switch it on again.
  process.env.FRODO_NO_RELEASE_NOTES = '1';
  // Every CLI the tests start (the children inherit this) runs without Node's
  // compile cache: a start with a fresh HOME would pay for filling a cache that
  // nothing uses again, and write it into the HOME. The tests of the cache itself
  // (test/unit/LauncherCompileCache.test.js) set up their own environment.
  process.env.FRODO_NO_COMPILE_CACHE = '1';
};
