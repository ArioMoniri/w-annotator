import { describe, expect, it } from 'vitest';
import { directLinks } from './updater-links.mjs';

const repo = 'ArioMoniri/w-annotator';
const tag = 'v0.1.6';
const api = (id) => `https://api.github.com/repos/${repo}/releases/assets/${id}`;
const assets = [
  { apiUrl: api(1), name: 'W.Annotator_0.1.6_x64-setup.exe' },
  { apiUrl: api(2), name: 'W.Annotator_0.1.6_x64_en-US.msi' },
  { apiUrl: api(3), name: 'W.Annotator_0.1.6_universal.app.tar.gz' },
];
const latest = {
  version: '0.1.6',
  notes: '',
  pub_date: '2026-12-10T00:26:27.518Z',
  platforms: {
    'windows-x86_64': { signature: 'sig-exe', url: api(1) },
    'windows-x86_64-msi': { signature: 'sig-msi', url: api(2) },
    'darwin-universal': { signature: 'sig-app', url: api(3) },
  },
};

describe('directLinks', () => {
  it('points every platform at the release download link instead of the rate-limited API', () => {
    const out = directLinks(latest, assets, repo, tag);
    expect(out.platforms['windows-x86_64'].url).toBe(
      `https://github.com/${repo}/releases/download/${tag}/W.Annotator_0.1.6_x64-setup.exe`,
    );
    expect(out.platforms['windows-x86_64-msi'].url).toBe(
      `https://github.com/${repo}/releases/download/${tag}/W.Annotator_0.1.6_x64_en-US.msi`,
    );
    expect(out.platforms['darwin-universal'].url).toBe(
      `https://github.com/${repo}/releases/download/${tag}/W.Annotator_0.1.6_universal.app.tar.gz`,
    );
  });

  it('keeps the version, notes, date and every signature as they were', () => {
    const out = directLinks(latest, assets, repo, tag);
    expect(out.version).toBe('0.1.6');
    expect(out.notes).toBe('');
    expect(out.pub_date).toBe(latest.pub_date);
    expect(Object.keys(out.platforms)).toEqual(Object.keys(latest.platforms));
    for (const [platform, entry] of Object.entries(latest.platforms)) {
      expect(out.platforms[platform].signature).toBe(entry.signature);
    }
  });

  it('does not change what it was given', () => {
    const before = JSON.stringify(latest);
    directLinks(latest, assets, repo, tag);
    expect(JSON.stringify(latest)).toBe(before);
  });

  it('leaves a link that already points at the release as it is', () => {
    const direct = `https://github.com/${repo}/releases/download/${tag}/W.Annotator_0.1.6_x64-setup.exe`;
    const once = { ...latest, platforms: { 'windows-x86_64': { signature: 's', url: direct } } };
    expect(directLinks(once, assets, repo, tag).platforms['windows-x86_64'].url).toBe(direct);
  });

  it('escapes a file name that needs it', () => {
    const odd = [{ apiUrl: api(9), name: 'W Annotator#1.exe' }];
    const one = { ...latest, platforms: { 'windows-x86_64': { signature: 's', url: api(9) } } };
    expect(directLinks(one, odd, repo, tag).platforms['windows-x86_64'].url).toBe(
      `https://github.com/${repo}/releases/download/${tag}/W%20Annotator%231.exe`,
    );
  });

  it('refuses a link that is not one of the release files, naming the platform', () => {
    const stray = { ...latest, platforms: { 'linux-x86_64': { signature: 's', url: api(404) } } };
    expect(() => directLinks(stray, assets, repo, tag)).toThrow(/linux-x86_64/);
  });

  it('refuses a link to another release', () => {
    const other = `https://github.com/${repo}/releases/download/v0.1.5/W.Annotator_0.1.5_x64-setup.exe`;
    const stray = { ...latest, platforms: { 'windows-x86_64': { signature: 's', url: other } } };
    expect(() => directLinks(stray, assets, repo, tag)).toThrow(/windows-x86_64/);
  });
});
