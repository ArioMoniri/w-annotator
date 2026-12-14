import { describe, expect, it, vi } from 'vitest';

// The session drives the viewer, which needs WebGL; these tests only look at the components themselves.
vi.mock('../session', () => new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : key === 'WHOLE_MASK_OFF' ? -1 : () => undefined), has: () => true }));

const MEMO = Symbol.for('react.memo');

/*
 * The dataset and files lists take no props and read the store themselves. Memoised, they skip the
 * render of the segments panel around them, which runs on every opacity slider step and segment change.
 */
describe('side panel sections', () => {
  it('memoises the dataset list', async () => {
    const { DatasetSection } = await import('./DatasetSection');
    expect((DatasetSection as unknown as { $$typeof: symbol }).$$typeof).toBe(MEMO);
  });

  it('memoises the files list', async () => {
    const { FilesSection } = await import('./FilesSection');
    expect((FilesSection as unknown as { $$typeof: symbol }).$$typeof).toBe(MEMO);
  });
});
