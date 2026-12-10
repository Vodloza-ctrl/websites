import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const [output, mode] = process.argv.slice(2);
if (!output || (mode && mode !== '--staging')) {
  throw new Error('Usage: node scripts/build-static.mjs OUTPUT [--staging]');
}

const root = resolve(import.meta.dirname, '..');
const target = resolve(output);
if (target === root || !target.startsWith(root + '/')) {
  throw new Error('Build output must be a new directory inside the repository');
}
await mkdir(target);

const publicFiles = [
  'index.html', '_redirects', 'robots.txt', 'sitemap.xml', 'checkout', 'dashboard',
  'editor', 'for', 'marketing', 'new', 'privacy', 'shared', 'templates', 'terms',
];

const stagingOrigins = {
  'www.websites.co.zw': '',
  'assets.websites.co.zw': '/assets',
  'app.websites.co.zw': '/__stage/auth',
  'api.websites.co.zw': '/__stage/payments',
  'bookings.websites.co.zw': '/__stage/bookings',
  'products.websites.co.zw': '/__stage/products',
  'preview.websites.co.zw': '/__stage/render',
};

async function stageHtml(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      await stageHtml(path);
    } else if (/\.(html|js)$/.test(entry.name)) {
      let content = await readFile(path, 'utf8');
      for (const [host, route] of Object.entries(stagingOrigins)) {
        content = content.replaceAll('https://' + host, route);
      }
      await writeFile(path, content);
    }
  }
}

for (const entry of publicFiles) await cp(resolve(root, entry), resolve(target, entry), { recursive: true });
if (mode === '--staging') {
  await stageHtml(target);
  await writeFile(resolve(target, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
}
