// Bundle core.js + bin/cli.js into one ESM file for node SEA (windows exe build).
// Both files' builtin imports are collected, de-duplicated, and emitted as a
// single import block at the top; the bodies are concatenated into one scope.
import fs from 'node:fs';

// src -> { def: localName|null, named: [localNames] }
const imports = new Map();

function collect(line) {
  const d = line.match(/^import\s+(\w+)\s+from\s+'(node:[^']+)'\s*;?$/m);
  const ns = line.match(/^import\s+\{([^}]+)\}\s+from\s+'(node:[^']+)'\s*;?$/m);
  const slot = (src) => {
    if (!imports.has(src)) imports.set(src, { def: null, named: [] });
    return imports.get(src);
  };
  if (d) { slot(d[2]).def = d[1]; return true; }
  if (ns) {
    const s = slot(ns[2]);
    for (const x of ns[1].split(',').map(x => x.trim()).filter(Boolean)) s.named.push(x);
    return true;
  }
  return false;
}

function stripImports(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('import ') && collect(line)) continue;
    out.push(line);
  }
  return out.join('\n');
}

function importBlock() {
  const lines = [];
  for (const [src, s] of imports) {
    if (s.def && s.named.length) lines.push(`import ${s.def}, { ${s.named.join(', ')} } from '${src}';`);
    else if (s.def) lines.push(`import ${s.def} from '${src}';`);
    else if (s.named.length) lines.push(`import { ${s.named.join(', ')} } from '${src}';`);
  }
  return lines.join('\n');
}

let core = fs.readFileSync('core.js', 'utf8').replace(/^export\s*\{[\s\S]*?\};$/gm, '');
core = stripImports(core);

const cliLines = fs.readFileSync('bin/cli.js', 'utf8').split('\n');
if (cliLines[0].startsWith('#!')) cliLines.shift();
let cli = cliLines.join('\n')
  .replace(/^import\s*\{[\s\S]*?\}\s*from\s*'\.\.\/core\.js';$/gm, '')
  .replace(/const PKG = JSON\.parse\(fs\.readFileSync\(new URL\('\.\.\/package\.json', import\.meta\.url\), 'utf8'\)\);/,
           () => `const PKG = ${fs.readFileSync('package.json', 'utf8').trim()};`)
  .replace(/const SELF = fileURLToPath\(import\.meta\.url\);/, 'const SELF = process.execPath;')
  .replace(/import\.meta\.url/g, 'process.execPath');
cli = stripImports(cli);

fs.writeFileSync('bundle.mjs', importBlock() + '\n' + core + '\n' + cli);
console.error('bundle.mjs written:', ((importBlock().length + core.length + cli.length) >> 10), 'KB');
