/**
 * The configuration types of the library that this checkout is built with, for a test that stubs the library and whose
 * subject makes its list of steps from them: the stub answers `frodo.config.getSupportedConfigTypes()` with the real
 * answer, so the list and the order of the test are those of the commands. A static import of a test file is evaluated
 * before the file registers its stub, so this reads the real library.
 */
import { frodo } from '@rockcarver/frodo-lib';

const types = frodo.config.getSupportedConfigTypes();

/** The `frodo.config` of a stub of the library. */
export const configOfStub = {
  getSupportedConfigTypes: () => types,
};
