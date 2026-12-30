import { beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * The operations of the delete commands of the types that were never deleted by
 * a per-type command of `frodo config`, with the library and the delete
 * functions of the configuration types mocked. The
 * operation is the one function of the plan, of the dry run and of the delete,
 * so what it hands to the leaf function is what a preview and a delete do:
 * every argument arrives, and what the leaf answers is what the command exits
 * with.
 */
const leafLocales = jest.fn();
jest.unstable_mockModule(
  '../../src/ops/configManager/FrConfigLocalesOps',
  () => ({ configManagerDeleteLocales: leafLocales })
);

const leafSchedules = jest.fn();
jest.unstable_mockModule(
  '../../src/ops/configManager/FrConfigSchedulesOps',
  () => ({ configManagerDeleteSchedules: leafSchedules })
);

const leafEndpoints = jest.fn();
jest.unstable_mockModule(
  '../../src/ops/configManager/FrConfigEndpointsOps',
  () => ({ configManagerDeleteEndpoints: leafEndpoints })
);

const leafTerms = jest.fn();
jest.unstable_mockModule(
  '../../src/ops/configManager/FrConfigTermsAndConditionsOps',
  () => ({ configManagerDeleteTermsAndConditions: leafTerms })
);

const leafCors = jest.fn();
jest.unstable_mockModule('../../src/ops/configManager/FrConfigCorsOps', () => ({
  configManagerDeleteCors: leafCors,
  configManagerResetCorsFilter: jest.fn(),
}));

const leafTelemetry = jest.fn();
jest.unstable_mockModule(
  '../../src/ops/configManager/FrConfigTelemetryOps',
  () => ({ configManagerDeleteTelemetry: leafTelemetry })
);

const leafPublishers = jest.fn();
const leafPublisherPlan = jest.fn();
jest.unstable_mockModule('../../src/ops/SoftwarePublisherConfigOps', () => ({
  configManagerDeleteSoftwarePublishers: leafPublishers,
  showSoftwarePublisherDeletePlan: leafPublisherPlan,
}));

const { frodo, state } = await import('@rockcarver/frodo-lib');
const { deleteLocales } = await import('../../src/ops/LocaleOps.ts');
const { deleteSoftwarePublishers, showSoftwarePublisherPlan } =
  await import('../../src/ops/SoftwarePublisherOps.ts');
const { deleteLogExporters } = await import('../../src/ops/LogExporterOps.ts');
const { deleteCors } = await import('../../src/ops/CorsOps.ts');
const { deleteTermsAndConditions } =
  await import('../../src/ops/TermsAndConditionsOps.ts');
const { deleteEndpoints } = await import('../../src/ops/EndpointOps.ts');
const { isDeletableEndpoint } =
  await import('../../src/utils/domain/EndpointSelection.ts');
const { deleteSchedules } = await import('../../src/ops/ScheduleOps.ts');

beforeEach(() => {
  jest.resetAllMocks();
  leafLocales.mockResolvedValue(true);
  leafSchedules.mockResolvedValue(true);
  leafEndpoints.mockResolvedValue(true);
  leafTerms.mockResolvedValue(true);
  leafCors.mockResolvedValue(true);
  leafTelemetry.mockResolvedValue(true);
  leafPublishers.mockResolvedValue(true);
  leafPublisherPlan.mockResolvedValue(true);
  state.setRealm('alpha');
});

describe('deleteLocales', () => {
  it('hands the name, the dry run and the allowance for failures to the delete of locales, as they are', async () => {
    await deleteLocales('en', true, true);
    expect(leafLocales).toHaveBeenCalledWith('en', true, true);
    await deleteLocales(undefined, false, false);
    expect(leafLocales).toHaveBeenLastCalledWith(undefined, false, false);
  });

  it('defaults to a real delete without the allowance for failures', async () => {
    await deleteLocales('en');
    expect(leafLocales).toHaveBeenCalledWith('en', false, false);
  });

  it('answers what the delete answers', async () => {
    leafLocales.mockResolvedValue(false);
    expect(await deleteLocales()).toBe(false);
    leafLocales.mockResolvedValue(true);
    expect(await deleteLocales()).toBe(true);
  });
});

describe('deleteSchedules', () => {
  it('hands the name, the dry run and the allowance for failures to the delete of schedules, as they are', async () => {
    await deleteSchedules('zion-sync', true, true);
    expect(leafSchedules).toHaveBeenCalledWith('zion-sync', true, true);
    await deleteSchedules(undefined, false, false);
    expect(leafSchedules).toHaveBeenLastCalledWith(undefined, false, false);
  });

  it('defaults to a real delete without the allowance for failures, and answers what the delete answers', async () => {
    await deleteSchedules('zion-sync');
    expect(leafSchedules).toHaveBeenCalledWith('zion-sync', false, false);
    leafSchedules.mockResolvedValue(false);
    expect(await deleteSchedules()).toBe(false);
  });
});

describe('deleteEndpoints', () => {
  it('hands the name, the dry run and the allowance for failures to the delete of endpoints, as they are', async () => {
    await deleteEndpoints('zion-health', true, true);
    expect(leafEndpoints).toHaveBeenCalledWith('zion-health', true, true);
    await deleteEndpoints(undefined, false, false);
    expect(leafEndpoints).toHaveBeenLastCalledWith(undefined, false, false);
  });

  it('defaults to a real delete without the allowance for failures, and answers what the delete answers', async () => {
    await deleteEndpoints('zion-health');
    expect(leafEndpoints).toHaveBeenCalledWith('zion-health', false, false);
    leafEndpoints.mockResolvedValue(false);
    expect(await deleteEndpoints()).toBe(false);
  });
});

describe('isDeletableEndpoint: what a delete of custom endpoints may select', () => {
  it.each([
    [{ _id: 'endpoint/zion-health' }, true],
    [{ _id: 'endpoint/zion-health', context: 'endpoint/zion-health' }, true],
    [{ _id: 'endpoint/zion-health', context: 123 }, true],
    // runs a script from a file
    [{ _id: 'endpoint/zion-file', file: 'zion.js' }, false],
    // the context util
    [{ _id: 'endpoint/zion-util', context: 'util/zion' }, false],
    [{ _id: 'endpoint/zion-util', context: 'utility' }, false],
    // the linked view
    [{ _id: 'endpoint/linkedView' }, false],
    // an id that starts with endpoint and has no name after the prefix
    [{ _id: 'endpointX' }, false],
    [{ _id: 'endpoint' }, false],
    [{ _id: 'endpointX/zion-health' }, false],
    // another kind of configuration, and no id at all
    [{ _id: 'uilocale/en' }, false],
    [{}, false],
  ])('%j is selected: %s', (entity, selected) => {
    expect(isDeletableEndpoint(entity)).toBe(selected);
  });
});

describe('deleteTermsAndConditions', () => {
  it('hands the version, the dry run and the allowance for failures to the delete of versions, as they are', async () => {
    await deleteTermsAndConditions('0.1', true, true);
    expect(leafTerms).toHaveBeenCalledWith('0.1', true, true);
    await deleteTermsAndConditions(undefined, false, false);
    expect(leafTerms).toHaveBeenLastCalledWith(undefined, false, false);
  });

  it('defaults to a real delete without the allowance for failures, and answers what the delete answers', async () => {
    await deleteTermsAndConditions('0.1');
    expect(leafTerms).toHaveBeenCalledWith('0.1', false, false);
    leafTerms.mockResolvedValue(false);
    expect(await deleteTermsAndConditions()).toBe(false);
  });
});

describe('deleteCors', () => {
  it('hands the id, the dry run, the allowance for failures and the options to the delete of CORS configurations, as they are', async () => {
    await deleteCors('cors', true, true, { deep: true, plan: true });
    expect(leafCors).toHaveBeenCalledWith('cors', true, true, {
      deep: true,
      plan: true,
    });
    await deleteCors(undefined, false, false, { deep: false });
    expect(leafCors).toHaveBeenLastCalledWith(undefined, false, false, {
      deep: false,
    });
  });

  it('defaults to a real delete without the allowance for failures and without --deep, and answers what the delete answers', async () => {
    await deleteCors('cors');
    expect(leafCors).toHaveBeenCalledWith('cors', false, false, {});
    leafCors.mockResolvedValue(false);
    expect(await deleteCors()).toBe(false);
  });
});

describe('deleteLogExporters', () => {
  it('hands the category, the id, the dry run and the allowance for failures to the delete of exporters, as they are', async () => {
    await deleteLogExporters('otlp', 'zion-otlp', true, true);
    expect(leafTelemetry).toHaveBeenCalledWith('otlp', 'zion-otlp', true, true);
    await deleteLogExporters(undefined, undefined, false, false);
    expect(leafTelemetry).toHaveBeenLastCalledWith(
      undefined,
      undefined,
      false,
      false
    );
  });

  it('defaults to a real delete without the allowance for failures, and answers what the delete answers', async () => {
    await deleteLogExporters('splunk');
    expect(leafTelemetry).toHaveBeenCalledWith(
      'splunk',
      undefined,
      false,
      false
    );
    leafTelemetry.mockResolvedValue(false);
    expect(await deleteLogExporters()).toBe(false);
  });
});

describe('the software publisher operations give the delete the one realm of the connection', () => {
  it('hands the realm of the connection, and the id, the dry run and the allowance for failures as they are, to the delete', async () => {
    state.setRealm('bravo');
    await deleteSoftwarePublishers('zion-publisher', true, true);
    expect(leafPublishers).toHaveBeenCalledWith(
      'zion-publisher',
      'bravo',
      true,
      true
    );
    await deleteSoftwarePublishers();
    expect(leafPublishers).toHaveBeenLastCalledWith(
      undefined,
      'bravo',
      false,
      false
    );
  });

  it('hands the realm of the connection to the plan too', async () => {
    state.setRealm('bravo');
    await showSoftwarePublisherPlan('zion-publisher');
    expect(leafPublisherPlan).toHaveBeenCalledWith('zion-publisher', 'bravo');
  });

  it.each([[undefined], [''], ['__default__realm__']])(
    'refuses a realm that is %j: the delete that is given none visits every realm of the tenant, so it is never reached',
    async (realm) => {
      state.setRealm(realm);
      expect(await deleteSoftwarePublishers(undefined, false, false)).toBe(
        false
      );
      expect(await deleteSoftwarePublishers('zion-publisher', true)).toBe(
        false
      );
      expect(await showSoftwarePublisherPlan()).toBe(false);
      expect(leafPublishers).not.toHaveBeenCalled();
      expect(leafPublisherPlan).not.toHaveBeenCalled();
    }
  );

  it('answers what the delete answers', async () => {
    leafPublishers.mockResolvedValue(false);
    expect(await deleteSoftwarePublishers()).toBe(false);
    leafPublishers.mockResolvedValue(true);
    expect(await deleteSoftwarePublishers()).toBe(true);
  });
});

describe('deleteLogExporters without a category (an id that was typed or picked)', () => {
  const telemetry = (otlp, splunk) => ({
    otlp: otlp.map((id) => ({ id })),
    splunk: splunk.map((id) => ({ id })),
  });

  it('deletes an id that exists in one category, handing the delete that category', async () => {
    jest
      .spyOn(frodo.cloud.telemetry, 'readTelemetry')
      .mockResolvedValue(telemetry(['zion-otlp', 'shared'], ['shared']));

    expect(await deleteLogExporters(undefined, 'zion-otlp', false, true)).toBe(
      true
    );
    expect(leafTelemetry).toHaveBeenCalledWith(
      'otlp',
      'zion-otlp',
      false,
      true
    );
  });

  it('refuses an id that exists in both categories, naming them and -c, and deletes nothing, also as a dry run', async () => {
    jest
      .spyOn(frodo.cloud.telemetry, 'readTelemetry')
      .mockResolvedValue(telemetry(['shared'], ['shared']));

    expect(await deleteLogExporters(undefined, 'shared')).toBe(false);
    expect(await deleteLogExporters(undefined, 'shared', true)).toBe(false);
    expect(leafTelemetry).not.toHaveBeenCalled();
  });

  it('leaves an id that exists nowhere to the delete, which says that it is not found', async () => {
    jest
      .spyOn(frodo.cloud.telemetry, 'readTelemetry')
      .mockResolvedValue(telemetry(['zion-otlp'], []));

    await deleteLogExporters(undefined, 'nope');
    expect(leafTelemetry).toHaveBeenCalledWith(undefined, 'nope', false, false);
  });

  it('fails, after saying that it could not read the exporters', async () => {
    jest
      .spyOn(frodo.cloud.telemetry, 'readTelemetry')
      .mockRejectedValue(new Error('read failed'));

    expect(await deleteLogExporters(undefined, 'zion-otlp')).toBe(false);
    expect(leafTelemetry).not.toHaveBeenCalled();
  });

  it('does not read the exporters when a category is given, or when no id is', async () => {
    const read = jest
      .spyOn(frodo.cloud.telemetry, 'readTelemetry')
      .mockResolvedValue(telemetry([], []));

    await deleteLogExporters('otlp', 'zion-otlp');
    await deleteLogExporters(undefined, undefined, true);
    expect(read).not.toHaveBeenCalled();
  });
});
