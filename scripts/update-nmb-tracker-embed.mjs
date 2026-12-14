// Refreshes the saved copy of the NMB tracker data embedded in
// public/nmbtracker.html (shown instantly, and used if the live API is down).
//
//   node scripts/update-nmb-tracker-embed.mjs path/to/NMB_P2P_Item_Tracker.xlsx
//
// Requires backend dependencies: cd backend && npm install
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNmbTrackerWorkbook } from '../backend/nmb-tracker.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const xlsx = process.argv[2];
if (!xlsx) {
  console.error('Usage: node scripts/update-nmb-tracker-embed.mjs <path-to-xlsx>');
  process.exit(1);
}

const data = await parseNmbTrackerWorkbook(readFileSync(xlsx));
const htmlPath = join(root, 'public', 'nmbtracker.html');
const html = readFileSync(htmlPath, 'utf8');
const re = /^const EMBED=.*;\r?$/m;
if (!re.test(html)) throw new Error('Could not find the `const EMBED=` line in nmbtracker.html');
// Escape "</" so data can never close the <script> tag.
const json = JSON.stringify(data).replace(/<\//g, '<\\/');
writeFileSync(htmlPath, html.replace(re, () => `const EMBED=${json};`));
console.log(`Updated ${htmlPath}: ${data.items.length} items, status date ${data.date}`);
