/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope import -i e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c -f test/e2e/exports/all/allScopes.scope.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope import -n Test -f test/e2e/exports/all/allScopes.scope.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope import --file test/e2e/exports/all/allScopes.scope.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope import -af test/e2e/exports/all/allScopes.scope.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope import -AD test/e2e/exports/all-separate/iga/global/scope
 */
import { getEnv, testSuccess } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const igaEnv = getEnv(ic);

const allScopesExport = `test/e2e/exports/all/allScopes.scope.json`;
const allSeparateScopesDirectory = `test/e2e/exports/all-separate/iga/global/scope`;

describe(`frodo iga scope import`, () => {
  test(`"frodo iga scope import -i e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c -f ${allScopesExport}": should import scope by id`, async () => {
    const CMD = `frodo iga scope import -i e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c -f ${allScopesExport}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga scope import -n Test -f ${allScopesExport}": should import scope by name`, async () => {
    const CMD = `frodo iga scope import -n Test -f ${allScopesExport}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga scope import --file ${allScopesExport}": should import first scope in file`, async () => {
    const CMD = `frodo iga scope import --file ${allScopesExport}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga scope import -af ${allScopesExport}": should import all scopes in file`, async () => {
    const CMD = `frodo iga scope import -af ${allScopesExport}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga scope import -AD ${allSeparateScopesDirectory}": should import all scopes in directory`, async () => {
    const CMD = `frodo iga scope import -AD ${allSeparateScopesDirectory}`;
    await testSuccess(CMD, igaEnv);
  });
});
