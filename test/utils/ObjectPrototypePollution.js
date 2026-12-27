/**
 * Runs `fn` with own properties planted on `Object.prototype`, and takes them away again (also when `fn` throws).
 * `properties` maps a name to a property descriptor. Build every fixture that needs `Object.defineProperty` before
 * calling it: the planted names reach every ordinary object in the process while `fn` runs.
 */
export function withPollution(properties, fn) {
  const before = {};
  for (const [key, descriptor] of Object.entries(properties)) {
    before[key] = Object.getOwnPropertyDescriptor(Object.prototype, key);
    Object.defineProperty(Object.prototype, key, {
      ...descriptor,
      configurable: true,
    });
  }
  try {
    return fn();
  } finally {
    for (const key of Object.keys(properties)) {
      if (before[key])
        Object.defineProperty(Object.prototype, key, before[key]);
      else delete Object.prototype[key];
    }
  }
}

/** The members of a property descriptor, and toJSON, with values that a reader could mistake for the real thing. */
export const DESCRIPTOR_POLLUTION = {
  value: { value: 'PLANTED-VALUE', writable: true },
  get: { value: () => 'PLANTED-GET', writable: true },
  set: { value: () => undefined, writable: true },
  writable: { value: false, writable: true },
  enumerable: { value: false, writable: true },
  configurable: { value: false, writable: true },
  toJSON: {
    value() {
      return 'PLANTED-JSON';
    },
    writable: true,
  },
};

/** The names that a baseline, a row, an inspection of a row or the input of a reset has, with values that a reader could mistake (`row` is a good row). */
const MEMBER_POLLUTION = {
  row: { type: 'kba', scope: 'global', default: { PLANTED: 1 }, keep: [] },
  problems: ['PLANTED'],
  reason: 'PLANTED',
  realm: 'bravo',
  keep: ['PLANTED'],
  default: { PLANTED: 1 },
  type: 'kba',
  scope: 'global',
  _rev: 'PLANTED',
  current: { PLANTED: 1 },
  extra: 1,
  manifest: { harvestedOn: '2026-12-01' },
  lists: {},
  settings: [{ type: 'PLANTED' }],
};

/** Runs `run` once for each name of {@link MEMBER_POLLUTION}, planted hidden and planted enumerable: `{ name, enumerable, result }` of each. */
export function runWithEachMemberPolluted(run) {
  const runs = [];
  for (const [name, value] of Object.entries(MEMBER_POLLUTION)) {
    for (const enumerable of [false, true]) {
      const property = { value, writable: true, enumerable };
      runs.push({
        name,
        enumerable,
        result: withPollution({ [name]: property }, run),
      });
    }
  }
  return runs;
}
