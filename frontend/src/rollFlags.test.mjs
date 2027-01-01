import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

async function loadTypeScriptModule(relativePath) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(relativePath, import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const source = Buffer.from(result.outputFiles[0].text).toString('base64');
  return import(`data:text/javascript;base64,${source}`);
}

const { rollFlagTone, rollFlagClassName } = await loadTypeScriptModule('./rollFlags.ts');

test('rollFlagTone classe les réussites critiques en or', () => {
  assert.equal(rollFlagTone('critique'), 'crit');
  assert.equal(rollFlagTone('crit'), 'crit');
  assert.equal(rollFlagTone('CRITIQUE_MAJEURE'), 'crit');
});

test('rollFlagTone classe les échecs et maladresses en rouge (prioritaire sur « crit ») ', () => {
  assert.equal(rollFlagTone('maladresse'), 'fumble');
  assert.equal(rollFlagTone('echec-critique'), 'fumble', 'un échec critique reste un échec');
  assert.equal(rollFlagTone('fumble'), 'fumble');
});

test('rollFlagTone laisse les autres drapeaux en accent neutre', () => {
  assert.equal(rollFlagTone('yin-dominant'), '');
  assert.equal(rollFlagTone('yang-dominant'), '');
  assert.equal(rollFlagTone('equilibre'), '');
});

test('rollFlagClassName compose la classe de base et la teinte', () => {
  assert.equal(rollFlagClassName({ id: 'critique', label: 'Réussite critique' }), 'roll-flag crit');
  assert.equal(rollFlagClassName({ id: 'maladresse', label: 'Échec critique' }), 'roll-flag fumble');
  assert.equal(rollFlagClassName({ id: 'yin-dominant', label: 'Yin dominant' }), 'roll-flag');
});
