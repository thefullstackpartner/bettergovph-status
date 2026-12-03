import fs from 'node:fs';
import path from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { globSync } from 'glob';

const TREE_URL =
  'https://api.github.com/repos/bettergovph/openbayan.org/git/trees/master?recursive=1';
const RAW_BASE =
  'https://raw.githubusercontent.com/bettergovph/openbayan.org/master/';

const CRITICAL_PROJECT_SLUGS = new Set([
  'bettergov',
  'openbayan',
  'transparency-portal',
  'budget-portal',
  'open-data-portal',
  'betterlgu',
  'saln-tracker-ph',
  'philgeps-browser',
  'open-congress-api',
  'juris-ph',
  'scamcheck',
]);

type MonitorRecord = {
  slug: string;
  name: string;
  agency: string;
  department: string | null;
  category: string;
  type: 'http';
  url: string;
  tier: 'critical' | 'standard';
  method: 'GET';
  degradedMs: number;
  source: 'curated' | 'bettergov-websites' | 'openbayan';
  enabled: boolean;
};

export function normalizeProjectUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const pathname =
      parsed.pathname === '/' ? '/' : parsed.pathname.replace(/\/+$/, '');
    return `https://${parsed.hostname.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

export function normalizeUrlKey(url: string): string {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  return `${host}${pathname}${parsed.search}`;
}

function parseFrontmatter(markdown: string): Record<string, string> {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const result: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    let val = kv[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

async function fetchProjectPaths(): Promise<string[]> {
  const res = await fetch(TREE_URL, {
    headers: { 'User-Agent': 'bettergovph-status-importer' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch openbayan.org tree: ${res.status}`);
  }
  const data = (await res.json()) as {
    tree?: Array<{ path: string; type: string }>;
  };
  return (data.tree ?? [])
    .map(item => item.path)
    .filter(p => p.startsWith('content/projects/') && p.endsWith('/index.md'));
}

async function main() {
  const existingFiles = globSync('src/data/monitors/**/*.json').filter(
    f => !f.endsWith('openbayan.json')
  );
  const seenUrls = new Set<string>();
  const seenSlugs = new Set<string>();

  for (const file of existingFiles) {
    const items = JSON.parse(fs.readFileSync(file, 'utf8')) as MonitorRecord[];
    for (const item of items) {
      seenSlugs.add(item.slug);
      seenUrls.add(normalizeUrlKey(item.url));
    }
  }

  const projectPaths = await fetchProjectPaths();
  console.log(`Found ${projectPaths.length} projects in openbayan.org`);

  const fetched: Array<{ dirSlug: string; fm: Record<string, string> }> = [];
  let idx = 0;
  const concurrency = 20;

  async function worker() {
    while (idx < projectPaths.length) {
      const p = projectPaths[idx++];
      const dirSlug = p.split('/')[2];
      try {
        const res = await fetch(`${RAW_BASE}${p}`, {
          headers: { 'User-Agent': 'bettergovph-status-importer' },
        });
        if (!res.ok) continue;
        const text = await res.text();
        fetched.push({ dirSlug, fm: parseFrontmatter(text) });
      } catch {
        // skip transient network error
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const records: MonitorRecord[] = [];
  for (const { dirSlug, fm } of fetched) {
    const rawUrl = fm.website || fm.url || fm.link || fm.liveUrl || '';
    if (!rawUrl) continue;
    const url = normalizeProjectUrl(rawUrl);
    if (!url) continue;

    const urlKey = normalizeUrlKey(url);
    if (seenUrls.has(urlKey)) continue;

    const baseSlug = dirSlug
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!baseSlug) continue;

    let slug = baseSlug;
    let suffix = 2;
    while (seenSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }

    seenUrls.add(urlKey);
    seenSlugs.add(slug);

    const isLgu = dirSlug.startsWith('betterlgu-');
    const title = fm.title?.trim() || dirSlug;

    records.push({
      slug,
      name: title,
      agency: isLgu ? 'BetterLGU' : 'BetterGov.ph',
      department: isLgu ? 'BetterLGU Initiative' : 'OpenBayan Directory',
      category: isLgu ? 'bettergov-lgu' : 'bettergov-core',
      type: 'http',
      url,
      tier: CRITICAL_PROJECT_SLUGS.has(dirSlug) ? 'critical' : 'standard',
      method: 'GET',
      degradedMs: 3000,
      source: 'openbayan',
      enabled: true,
    });
  }

  records.sort((a, b) => a.slug.localeCompare(b.slug));

  const schema = JSON.parse(
    fs.readFileSync(
      path.resolve('src/data/schema/monitors.schema.json'),
      'utf8'
    )
  );
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);

  if (!validate(records)) {
    throw new Error(
      `Validation failed for openbayan.json: ${ajv.errorsText(validate.errors)}`
    );
  }

  const outFile = path.resolve('src/data/monitors/openbayan.json');
  fs.writeFileSync(outFile, JSON.stringify(records, null, 2) + '\n');
  console.log(`Wrote ${records.length} monitors -> ${outFile}`);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith('import-openbayan-projects.ts');
if (isMain) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
