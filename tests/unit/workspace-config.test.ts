import { afterEach, expect, it, vi } from 'vitest';
import { config, resetConfigForTests } from '../../packages/core/src/config';

afterEach(() => {
  vi.unstubAllEnvs();
  resetConfigForTests();
});

it('defaults the workspace name to Celtic FC and honors an explicit name', () => {
  vi.stubEnv('WORKSPACE_NAME', undefined);
  expect(config().WORKSPACE_NAME).toBe('Celtic FC');

  vi.stubEnv('WORKSPACE_NAME', 'Custom workspace');
  resetConfigForTests();
  expect(config().WORKSPACE_NAME).toBe('Custom workspace');
});
