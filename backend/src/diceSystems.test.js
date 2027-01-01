import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-dice-systems-'));
process.env.DATA_DIR = directory;
const store = await import('./store.js');
const auth = await import('./auth.js');
const { validateDiceSystem, validateDiceSystemList, sanitizeDiceSystems } = await import('../../shared/diceSystems.js');
const { validateSheetSchema } = await import('../../shared/characterSheet.js');

const QIN_SYSTEM = {
  id: 'dQin',
  label: 'Qin — Yin/Yang',
  dice: [
    { role: 'yin', count: 1, sides: 10, min: 0, color: '#000000', label: 'Yin' },
    { role: 'yang', count: 1, sides: 10, min: 0, color: '#FFFFFF', label: 'Yang' },
  ],
  result: 'abs(yin - yang)',
  flags: [
    { id: 'critique', label: 'Réussite critique', when: '(yin == yang) * (yin > 0)' },
    { id: 'maladresse', label: 'Échec critique', when: '(yin == yang) * (yin == 0)' },
  ],
};

// --- Validation déclarative ---------------------------------------------------

test('validateDiceSystem normalise un système valide (défauts, casse des couleurs)', () => {
  const system = validateDiceSystem(QIN_SYSTEM);
  assert.equal(system.id, 'dQin');
  assert.equal(system.label, 'Qin — Yin/Yang');
  assert.equal(system.dice[1].color, '#ffffff', 'couleur normalisée en minuscules');
  assert.equal(system.dice[0].min, 0);
  assert.equal(system.flags.length, 2);

  const minimal = validateDiceSystem({ id: 'dSimple', dice: [{ role: 'de', sides: 6 }], result: 'de' });
  assert.equal(minimal.label, 'dSimple', 'label par défaut = id');
  assert.equal(minimal.dice[0].count, 1, 'count par défaut = 1');
  assert.equal(minimal.dice[0].min, 1, 'min par défaut = 1 (faces 1..N)');
  assert.deepEqual(minimal.flags, []);
});

test('validateDiceSystem refuse les définitions invalides', () => {
  const base = { id: 'dTest', dice: [{ role: 'de', sides: 6 }], result: 'de' };
  const cases = [
    [{ ...base, id: 'test' }, /commencer par|identifiant invalide/],
    [{ ...base, id: 'd6' }, /identifiant invalide/],
    [{ ...base, dice: [] }, /groupes de dés/],
    [{ ...base, dice: [{ role: 'de', sides: 1 }] }, /entre 2 et 1000/],
    [{ ...base, dice: [{ role: 'de', sides: 6, min: 2 }] }, /entre 0 et 1/],
    [{ ...base, dice: [{ role: 'de', sides: 6, color: 'red' }] }, /#rrggbb/],
    [{ ...base, dice: [{ role: 'de', sides: 6 }, { role: 'de', sides: 8 }] }, /rôle dupliqué/],
    [{ ...base, result: 'inconnu + 1' }, /référence\(s\) inconnue\(s\)/],
    [{ ...base, result: 'de +' }, /Formule|attendu|inattendu/],
    [{ ...base, result: 'foo(de)' }, /fonction inconnue/],
    [{ ...base, flags: [{ id: 'f', label: 'F', when: 'autre > 1' }] }, /référence\(s\) inconnue\(s\)/],
    [{ ...base, flags: [{ id: 'f', label: 'F', when: 'de > 1' }, { id: 'f', label: 'F2', when: 'de > 2' }] }, /dupliqué/],
    [{ ...base, dice: Array.from({ length: 11 }, (_, i) => ({ role: `r${i}`, sides: 6 })) }, /1 à 10/],
  ];
  for (const [input, pattern] of cases) {
    assert.throws(() => validateDiceSystem(input), pattern, JSON.stringify(input).slice(0, 80));
  }
});

test('validateDiceSystemList impose l’unicité des identifiants (insensible à la casse)', () => {
  assert.throws(() => validateDiceSystemList([QIN_SYSTEM, { ...QIN_SYSTEM, id: 'DQIN' }]), /dupliqué/);
  assert.throws(() => validateDiceSystemList('pas un tableau'), /tableau/);
  assert.equal(validateDiceSystemList([QIN_SYSTEM]).length, 1);
});

test('sanitizeDiceSystems ignore les entrées invalides ou dupliquées (migration)', () => {
  const systems = sanitizeDiceSystems([QIN_SYSTEM, { id: 'invalide' }, { ...QIN_SYSTEM, id: 'dqin' }, null]);
  assert.equal(systems.length, 1);
  assert.equal(systems[0].id, 'dQin');
  assert.deepEqual(sanitizeDiceSystems(undefined), []);
});

test('validateSheetSchema conserve la clé diceSystems des templates', () => {
  const schema = validateSheetSchema({
    format: 'hugginn.character-sheet',
    version: 1,
    id: 'qin',
    name: 'Qin',
    sections: [{ id: 'main', title: 'Personnage', elements: [{ id: 'name', label: 'Nom', type: 'text', default: '' }] }],
    diceSystems: [QIN_SYSTEM],
  });
  assert.equal(schema.diceSystems.length, 1);
  assert.equal(schema.diceSystems[0].id, 'dQin');
  // Un système invalide fait échouer la validation du template entier.
  assert.throws(() => validateSheetSchema({
    format: 'hugginn.character-sheet',
    version: 1,
    id: 'qin',
    name: 'Qin',
    sections: [{ id: 'main', title: 'Personnage', elements: [{ id: 'name', label: 'Nom', type: 'text', default: '' }] }],
    diceSystems: [{ ...QIN_SYSTEM, result: 'reference_inconnue' }],
  }), /référence/);
});

// --- État de salle : systèmes manuels et contribués ---------------------------

test('setManualDiceSystems remplace les systèmes manuels et refuse les collisions avec les templates', () => {
  const roomId = 'dice-systems-store';
  store.syncTemplateDiceSystems(roomId, [{ system: QIN_SYSTEM, templateId: 'tpl-1', templateName: 'Qin' }]);
  let systems = store.getRoom(roomId).diceSystems;
  assert.equal(systems.length, 1);
  assert.equal(systems[0].source, 'template');
  assert.equal(systems[0].sourceTemplateName, 'Qin');

  const manual = { id: 'dMaison', label: 'Maison', dice: [{ role: 'de', sides: 6 }], result: 'de', flags: [] };
  systems = store.setManualDiceSystems(roomId, [manual]);
  assert.deepEqual(systems.map((entry) => [entry.id, entry.source]), [['dMaison', 'manual'], ['dQin', 'template']]);

  assert.throws(() => store.setManualDiceSystems(roomId, [{ ...manual, id: 'dQIN' }]), /déjà utilisé par un template/);
  assert.throws(() => store.setManualDiceSystems(roomId, [{ ...manual, result: 'inconnue' }]), /référence/);

  // Remplacer par une liste vide ne supprime pas les systèmes des templates.
  systems = store.setManualDiceSystems(roomId, []);
  assert.deepEqual(systems.map((entry) => entry.id), ['dQin']);
});

test('syncTemplateDiceSystems réconcilie les contributions en préservant le manuel', () => {
  const roomId = 'dice-systems-sync';
  const manual = { id: 'dMaison', label: 'Maison', dice: [{ role: 'de', sides: 6 }], result: 'de', flags: [] };
  store.setManualDiceSystems(roomId, [manual]);

  const autre = { id: 'dAutre', label: 'Autre', dice: [{ role: 'de', sides: 8 }], result: 'de', flags: [] };
  let systems = store.syncTemplateDiceSystems(roomId, [
    { system: QIN_SYSTEM, templateId: 'tpl-1', templateName: 'Qin' },
    { system: autre, templateId: 'tpl-2', templateName: 'Autre' },
    // Collision avec le manuel : ignorée, le manuel l'emporte.
    { system: { ...autre, id: 'dMaison' }, templateId: 'tpl-3', templateName: 'Collision' },
  ]);
  assert.deepEqual(systems.map((entry) => [entry.id, entry.source]), [
    ['dMaison', 'manual'], ['dQin', 'template'], ['dAutre', 'template'],
  ]);

  // Retrait du template Qin : son système disparaît, les autres restent.
  systems = store.syncTemplateDiceSystems(roomId, [{ system: autre, templateId: 'tpl-2', templateName: 'Autre' }]);
  assert.deepEqual(systems.map((entry) => entry.id), ['dMaison', 'dAutre']);

  // Les entrées invalides stockées sont assainies à la lecture.
  systems = store.getRoom(roomId).diceSystems;
  assert.ok(systems.every((entry) => typeof entry.id === 'string'));
});

// --- Synchronisation pilotée par les templates (auth.js) ----------------------

const templateSchema = (diceSystems) => ({
  format: 'hugginn.character-sheet',
  version: 1,
  id: 'qin',
  name: 'Qin',
  sections: [{ id: 'main', title: 'Personnage', elements: [{ id: 'name', label: 'Nom', type: 'text', default: '' }] }],
  ...(diceSystems ? { diceSystems } : {}),
});

test('associer un template ajoute ses systèmes de dés à la campagne, le retirer les enlève', () => {
  const campaignId = 'dice-systems-campaign';
  auth.registerCampaign({ id: campaignId, name: 'Campagne Qin' });
  const template = auth.createTemplate({ name: 'Qin', schema: templateSchema([QIN_SYSTEM]) });
  const sansSysteme = auth.createTemplate({ name: 'Simple', schema: templateSchema(null) });

  auth.setCampaignTemplates(campaignId, [template.id, sansSysteme.id]);
  let systems = store.getRoom(campaignId).diceSystems;
  assert.deepEqual(systems.map((entry) => [entry.id, entry.source, entry.sourceTemplateId]), [['dQin', 'template', template.id]]);

  // Un système manuel survit aux changements d'association.
  store.setManualDiceSystems(campaignId, [{ id: 'dMaison', label: 'Maison', dice: [{ role: 'de', sides: 6 }], result: 'de', flags: [] }]);
  auth.setCampaignTemplates(campaignId, [sansSysteme.id]);
  systems = store.getRoom(campaignId).diceSystems;
  assert.deepEqual(systems.map((entry) => entry.id), ['dMaison'], 'le système du template retiré disparaît, le manuel reste');

  auth.setCampaignTemplates(campaignId, [template.id]);
  systems = store.getRoom(campaignId).diceSystems;
  assert.deepEqual(systems.map((entry) => entry.id), ['dMaison', 'dQin']);
});

test('mettre à jour ou supprimer un template resynchronise les campagnes associées', () => {
  const campaignId = 'dice-systems-campaign-2';
  auth.registerCampaign({ id: campaignId, name: 'Campagne 2' });
  const template = auth.createTemplate({ name: 'Qin', schema: templateSchema([QIN_SYSTEM]) });
  auth.setCampaignTemplates(campaignId, [template.id]);
  assert.deepEqual(store.getRoom(campaignId).diceSystems.map((entry) => entry.id), ['dQin']);

  const modifie = { ...QIN_SYSTEM, id: 'dQinV2', result: 'yin - yang' };
  auth.updateTemplate(template.id, { name: 'Qin', schema: templateSchema([modifie]) });
  assert.deepEqual(store.getRoom(campaignId).diceSystems.map((entry) => entry.id), ['dQinV2'], 'le système mis à jour remplace l’ancien');

  auth.deleteTemplate(template.id);
  assert.deepEqual(store.getRoom(campaignId).diceSystems.map((entry) => entry.id), [], 'la suppression retire le système contribué');
});
