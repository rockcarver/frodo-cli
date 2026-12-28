import { state } from '@rockcarver/frodo-lib';
import { printMessage } from '../terminal/Console';

/**
 * What the library notes about the environment of the process. A library that
 * does not note it has none of the two, and nothing is said.
 */
type NotedNames = {
  getNamesTakenFromProcessEnvironment?: () => string[];
  clearNamesTakenFromProcessEnvironment?: () => void;
};

/**
 * Says the names, never the values, of the environment variables whose values
 * the run took (for a `${NAME}` placeholder of a pushed file, or for the value
 * of a secret), and forgets them, so that the next command of the process says
 * only its own. Says nothing when none was taken.
 */
export function reportNamesTakenFromEnvironment(): void {
  const noted = state as unknown as NotedNames;
  const names = noted.getNamesTakenFromProcessEnvironment?.() ?? [];
  if (names.length === 0) return;
  noted.clearNamesTakenFromProcessEnvironment?.();
  printMessage(
    `Values were taken from these environment variables: ${names.join(', ')}`,
    'info'
  );
}
