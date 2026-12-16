import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { fullName, loadLeafCommands } from '../utils/CommandExamples.js';

const { getEntityPicks } =
  await import('../../src/utils/interactive/EntityPickers.ts');
const { frodo, state } = await import('@rockcarver/frodo-lib');

/**
 * The entity pickers of `frodo iga event`: an event named by -i or -n gets its
 * picker from the framework
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md),
 * the commands that name an existing event get both picks and no other command
 * gets them, a tenant without IGA offers nothing and reads nothing, and the
 * rows tell two events of one name apart, because event names are not unique.
 */

const picksNamed = (leaf, name) =>
  getEntityPicks(leaf).filter((pick) => pick.name === name);

let leaves = [];
const leafNamed = (name) => leaves.find((leaf) => fullName(leaf) === name);

beforeAll(async () => {
  leaves = await loadLeafCommands();
});
afterEach(() => {
  jest.restoreAllMocks();
});

const COMMANDS = [
  'frodo iga event delete',
  'frodo iga event describe',
  'frodo iga event export',
];

describe('which commands get a pick', () => {
  it.each(COMMANDS)('%s gets one for -i and one for -n', (command) => {
    const picks = getEntityPicks(leafNamed(command));

    expect(picks.map((pick) => pick.name).sort()).toEqual([
      'eventId',
      'eventName',
    ]);
    expect(picks.every((pick) => pick.kind === 'event')).toBe(true);
  });

  it('no command outside the group has a pick for -i or -n of an event', () => {
    const withPick = leaves
      .filter(
        (leaf) =>
          picksNamed(leaf, 'eventId').length +
            picksNamed(leaf, 'eventName').length >
          0
      )
      .map(fullName)
      .sort();

    // import is on the list of commands whose -i and -n name no existing event (EntityPickLegacyExceptions.js)
    expect(withPick).toEqual(
      expect.arrayContaining(COMMANDS.map((name) => name))
    );
    expect(
      withPick.filter((name) => !name.startsWith('frodo iga event '))
    ).toEqual([]);
    expect(
      getEntityPicks(leafNamed('frodo iga scope delete')).map(
        (pick) => pick.name
      )
    ).not.toContain('eventId');
    expect(
      getEntityPicks(leafNamed('frodo iga workflow delete')).map(
        (pick) => pick.name
      )
    ).not.toContain('eventName');
  });
});

describe('the list of events', () => {
  const events = [
    { id: 'b-2', name: 'Zion Onboarding', description: 'Welcome new hires' },
    { id: 'a-1', name: 'Zion Onboarding', description: '' },
    { id: 'c-3', name: 'Matrix Audit', description: 'Audit logins' },
  ];
  const pickOf = (name) =>
    picksNamed(leafNamed('frodo iga event describe'), name)[0];

  it('by id is sorted by id, shows the name, and has the id as its value', async () => {
    jest.spyOn(state, 'getIsIGA').mockReturnValue(true);
    jest
      .spyOn(frodo.cloud.iga.event, 'readEvents')
      .mockResolvedValue([...events]);

    const entries = await pickOf('eventId').load();

    expect(entries.map((entry) => pickOf('eventId').value(entry))).toEqual([
      'a-1',
      'b-2',
      'c-3',
    ]);
    expect(entries.map((entry) => pickOf('eventId').label(entry))).toEqual([
      'Zion Onboarding',
      'Zion Onboarding',
      'Matrix Audit',
    ]);
  });

  it('by name is sorted by name, and the label is the name', async () => {
    jest.spyOn(state, 'getIsIGA').mockReturnValue(true);
    jest
      .spyOn(frodo.cloud.iga.event, 'readEvents')
      .mockResolvedValue([...events]);

    const entries = await pickOf('eventName').load();

    expect(entries.map((entry) => pickOf('eventName').label(entry))).toEqual([
      'Matrix Audit',
      'Zion Onboarding',
      'Zion Onboarding',
    ]);
  });

  it('by name copes with an event that has no name: it sorts first, as an empty name, and the others are still offered', async () => {
    jest.spyOn(state, 'getIsIGA').mockReturnValue(true);
    jest
      .spyOn(frodo.cloud.iga.event, 'readEvents')
      .mockResolvedValue([events[0], { id: 'x-9' }, events[2], events[1]]);

    const entries = await pickOf('eventName').load();

    expect(entries.map((entry) => pickOf('eventName').label(entry))).toEqual([
      '',
      'Matrix Audit',
      'Zion Onboarding',
      'Zion Onboarding',
    ]);
    expect(entries[0].id).toBe('x-9');
  });

  it('by name says on the row of a name that other events share how many they are, and to pick by id; the value stays the name', async () => {
    jest.spyOn(state, 'getIsIGA').mockReturnValue(true);
    jest
      .spyOn(frodo.cloud.iga.event, 'readEvents')
      .mockResolvedValue([
        ...events,
        { id: 'd-4', name: 'Zion Onboarding', description: 'Third of them' },
      ]);
    const pick = pickOf('eventName');

    const rows = (await pick.load()).map((entry) => [
      pick.label(entry),
      pick.description(entry),
    ]);

    expect(rows).toEqual([
      ['Matrix Audit', 'c-3  Audit logins'],
      [
        'Zion Onboarding',
        'b-2  Welcome new hires  shares its name with 2 other events: pick it by id',
      ],
      [
        'Zion Onboarding',
        'a-1  shares its name with 2 other events: pick it by id',
      ],
      [
        'Zion Onboarding',
        'd-4  Third of them  shares its name with 2 other events: pick it by id',
      ],
    ]);
    // the pick has no value of its own: the value is the name that the label shows
    expect(pick.value).toBeUndefined();
  });

  it('by name says "1 other event" for a pair, and says nothing on a name that no other event has', async () => {
    jest.spyOn(state, 'getIsIGA').mockReturnValue(true);
    jest
      .spyOn(frodo.cloud.iga.event, 'readEvents')
      .mockResolvedValue([...events]);
    const pick = pickOf('eventName');

    const descriptions = (await pick.load()).map((entry) =>
      pick.description(entry)
    );

    expect(descriptions).toEqual([
      'c-3  Audit logins',
      'b-2  Welcome new hires  shares its name with 1 other event: pick it by id',
      'a-1  shares its name with 1 other event: pick it by id',
    ]);
  });

  it('by name never calls two events without a name a shared name: they have none to share, and the id pick is the way', async () => {
    jest.spyOn(state, 'getIsIGA').mockReturnValue(true);
    jest
      .spyOn(frodo.cloud.iga.event, 'readEvents')
      .mockResolvedValue([{ id: 'x-1' }, { id: 'x-2', name: '' }]);
    const pick = pickOf('eventName');

    expect((await pick.load()).map((entry) => pick.description(entry))).toEqual(
      ['x-1', 'x-2']
    );
  });

  it('by id never says anything about a shared name: the id is the value, and it is unique', async () => {
    jest.spyOn(state, 'getIsIGA').mockReturnValue(true);
    jest
      .spyOn(frodo.cloud.iga.event, 'readEvents')
      .mockResolvedValue([...events]);
    const pick = pickOf('eventId');

    const descriptions = (await pick.load()).map((entry) =>
      pick.description(entry)
    );

    expect(descriptions).toEqual([
      'a-1',
      'b-2  Welcome new hires',
      'c-3  Audit logins',
    ]);
  });

  it('falls back to the id for an event without a name, as the label of the id pick', () => {
    expect(pickOf('eventId').label({ id: 'x-9' })).toBe('x-9');
    expect(pickOf('eventId').label({ id: 'x-9', name: '' })).toBe('x-9');
    expect(pickOf('eventName').label({ id: 'x-9' })).toBe('');
  });

  it.each(['eventId', 'eventName'])(
    'the row of the %s pick says the id under the name, so that two events of one name can be told apart',
    (name) => {
      const [first, second, third] = events;
      const describe = pickOf(name).description;

      expect(describe(first)).toBe('b-2  Welcome new hires');
      // no description: the id alone, with no blanks after it
      expect(describe(second)).toBe('a-1');
      expect(describe(third)).toBe('c-3  Audit logins');
      expect(describe(first)).not.toBe(describe(second));
    }
  );

  it.each(['eventId', 'eventName'])(
    'is empty on a tenant without IGA, and the %s pick reads nothing there',
    async (name) => {
      jest.spyOn(state, 'getIsIGA').mockReturnValue(false);
      const read = jest
        .spyOn(frodo.cloud.iga.event, 'readEvents')
        .mockResolvedValue([...events]);

      expect(await pickOf(name).load()).toEqual([]);
      expect(read).not.toHaveBeenCalled();
    }
  );

  it('is empty when the tenant has none', async () => {
    jest.spyOn(state, 'getIsIGA').mockReturnValue(true);
    jest.spyOn(frodo.cloud.iga.event, 'readEvents').mockResolvedValue([]);

    expect(await pickOf('eventId').load()).toEqual([]);
    expect(await pickOf('eventName').load()).toEqual([]);
  });
});
