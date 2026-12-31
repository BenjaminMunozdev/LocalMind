/**
 * Aplica patches/llama.rn.patch a node_modules/llama.rn: lee del
 * almacenamiento los expertos de un MoE que no cabe en la RAM.
 *
 * Corre al instalar y al compilar. Si llama.rn cambió y el parche ya no
 * entra, falla: sin él la app compilaría igual y esos modelos volverían a ir
 * a 0,1 tok/s sin que nada lo dijera.
 */
const {spawnSync} = require('child_process');
const {existsSync} = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const target = 'node_modules/llama.rn';
const patch = 'patches/llama.rn.patch';

function apply(...flags) {
  return spawnSync(
    'git',
    ['-c', 'core.autocrlf=false', 'apply', `--directory=${target}`, ...flags, patch],
    {cwd: root, encoding: 'utf8'},
  );
}

function fail(reason) {
  console.error(`\n[parche llama.rn] ${reason}\n`);
  process.exit(1);
}

if (!existsSync(path.join(root, target, 'package.json'))) {
  fail(`no está ${target}: corre npm install.`);
}
const {version} = require(path.join(root, target, 'package.json'));

const applied = apply('--check', '--reverse');
if (applied.error) {
  fail(`no se pudo ejecutar git: ${applied.error.message}`);
}
if (applied.status === 0) {
  console.log(`[parche llama.rn] ya estaba aplicado (${version})`);
} else {
  const result = apply();
  if (result.status !== 0) {
    fail(
      `${patch} no entra en llama.rn ${version}. Hay que rehacerlo para esta versión.\n${result.stderr}`,
    );
  }
  console.log(`[parche llama.rn] aplicado (${version})`);
}
