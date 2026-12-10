#!/usr/bin/env node
// Rewrites the download links in a release's latest.json from the GitHub API
// (api.github.com/.../releases/assets/<id>, which tauri-action writes while the
// release is a draft) to the release's own download links. The API allows 60
// requests an hour per network without a login, so on a busy network the app
// could find an update and then fail to download it. The signatures cover the
// files, not the links, so they stay as they are.
//
//   node .github/scripts/updater-links.mjs <latest.json> <assets.json> <owner/repo> <tag>
//
// assets.json is `gh release view <tag> --json assets --jq .assets`. The
// rewritten latest.json goes to stdout.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Returns a copy of `latest` whose every platform links to
 * https://github.com/<repo>/releases/download/<tag>/<file>. Throws, naming the
 * platform, when a link is not one of this release's files.
 */
export function directLinks(latest, assets, repo, tag) {
  const base = `https://github.com/${repo}/releases/download/${tag}/`;
  const byApi = new Map(assets.map((a) => [a.apiUrl, a.name]));
  const names = new Set(assets.map((a) => a.name));
  const platforms = {};
  for (const [platform, entry] of Object.entries(latest.platforms)) {
    let name = byApi.get(entry.url);
    if (name === undefined && entry.url.startsWith(base)) {
      const own = decodeURIComponent(entry.url.slice(base.length));
      if (names.has(own)) name = own;
    }
    if (name === undefined) {
      throw new Error(`latest.json: the link for ${platform} is not a file of release ${tag}: ${entry.url}`);
    }
    platforms[platform] = { ...entry, url: base + encodeURIComponent(name) };
  }
  return { ...latest, platforms };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [latestPath, assetsPath, repo, tag] = process.argv.slice(2);
  if (!latestPath || !assetsPath || !repo || !tag) {
    console.error('Usage: updater-links.mjs <latest.json> <assets.json> <owner/repo> <tag>');
    process.exit(2);
  }
  const latest = JSON.parse(readFileSync(latestPath, 'utf8'));
  const assets = JSON.parse(readFileSync(assetsPath, 'utf8'));
  process.stdout.write(JSON.stringify(directLinks(latest, assets, repo, tag), null, 2) + '\n');
}
