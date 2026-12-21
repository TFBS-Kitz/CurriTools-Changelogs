import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { prepend, readRelease } from './sync.mjs';

const history = '## Version 1.0.90\n\n- Korrigierter Text.\n';
const next = {version: '1.0.100', notes: 'Version 1.0.100\n\n- Neu.'};
test('Neue Zehnerversion ergänzen und Korrekturen beibehalten', () => {
  const updated = prepend(history, next);
  assert.equal(updated, '## Version 1.0.100\n\n- Neu.\n\n' + history);
  assert.equal(prepend(updated, next), updated);
  for (const version of ['1.0.80','1.0.90','1.0.91','1.0.100-beta']) {
    assert.equal(prepend(history, {version,notes:'Version ' + version + '\n\n- Text.'}), history);
  }
  assert.equal(prepend(history,{...next,notes:'Ältere interne Freitextnotiz'}), history);
  assert.throws(() => prepend(history,{...next,notes:next.notes + '\n## Fremde Überschrift'}));
  assert.equal(prepend('Noch keine Versionshinweise veröffentlicht.\n',next),'## '+next.notes+'\n');
});
test('Nur signierte Stable-Daten für das richtige Produkt übernehmen', () => {
  const {publicKey, privateKey} = generateKeyPairSync('ed25519');
  const data = Buffer.from(JSON.stringify({...next, product:'grade', platform:'windows', arch:'x86_64', schema:1, channel:'stable'}));
  const e = {algorithm:'Ed25519', signed_payload_base64:data.toString('base64'),
    signature_base64:sign(null,data,privateKey).toString('base64'), manifest:{notes:'Falsch'}};
  const get = product => readRelease(e, product, 'windows/x86_64', publicKey);
  assert.equal(get('grade').notes, next.notes);
  assert.throws(() => get('presenterstudio'));
  e.signed_payload_base64 = Buffer.from('{}').toString('base64');
  assert.throws(() => get('grade'));
});
