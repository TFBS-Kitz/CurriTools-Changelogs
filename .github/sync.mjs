// Public inputs only. Signatures cover the original bytes, not the convenience copy.
import { createPublicKey, verify } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const products = [
  ['Grade', 'windows/x86_64'],
  ['PresenterStudio', 'windows/x86_64', 'macos/aarch64', 'macos/x86_64', 'linux/x86_64'],
  ['Lernbegleitung', 'windows/x86_64'],
  ['GradeCollect', 'android/aarch64', 'android/universal'],
  ['StoryTeller', 'windows/x86_64'],
  ['KeyMaster', 'windows/x86_64'],
  ['ExamMaster', 'windows/x86_64'],
];

const releaseKey = createPublicKey({
  format: 'jwk',
  key: { kty: 'OKP', crv: 'Ed25519', x: 'cIx8dL2oFjJ8FRvwwzWUW6VHpfia3hiKlQ1tFpcROOo' },
});
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const empty = 'Noch keine Versionshinweise veröffentlicht.';

function newer(a, b) {
  const x = a.split('.').map(BigInt), y = b.split('.').map(BigInt);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

export function readRelease(envelope, product, target, key = releaseKey) {
  const bytes = Buffer.from(envelope.signed_payload_base64, 'base64');
  if (envelope.algorithm !== 'Ed25519' || bytes.length > 36 * 1024 ||
      !verify(null, bytes, key, Buffer.from(envelope.signature_base64, 'base64'))) {
    throw Error('Ungültige Freigabesignatur');
  }
  const m = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  if (m.schema !== 1 || m.product !== product || m.channel !== 'stable' ||
      m.platform + '/' + m.arch !== target) throw Error('Falsche Freigabe');
  return m;
}

export function prepend(history, release) {
  const {version, notes} = release;
  if (!versionPattern.test(version) || BigInt(version.split('.')[2]) % 10n !== 0n) return history;
  // A new release must explicitly use the customer-notes format.
  const text = notes.replace(/\r\n/g, '\n').trim();
  if (!text.startsWith('Version ' + version + '\n\n')) return history;
  const items = text.split('\n').slice(2);
  if (Buffer.byteLength(text) > 6000 || !items.every(line => /^- \S/.test(line) && !/[<>\x00-\x1f]|\]\(/.test(line))) {
    throw Error('Ungültiger Hinweistext');
  }
  const old = history.trim();
  if (old !== empty) {
    const current = old.split('\n', 1)[0].trim().match(/^## Version (\d+\.\d+\.\d+)$/)?.[1];
    if (!current || !versionPattern.test(current)) throw Error('Versionsüberschrift fehlt');
    if (!newer(version, current)) return history; // Keep corrections to published text.
  }
  const next = '## ' + text + (old === empty ? '' : '\n\n' + old) + '\n';
  if (Buffer.byteLength(next) > 256 * 1024) throw Error('Dateigrenze erreicht');
  return next;
}

async function latest(product, target) {
  const [platform, arch] = target.split('/');
  const url = new URL('https://curritools.at/api/license/v1/releases/check');
  url.search = new URLSearchParams({product, version: '0.0.0', platform, arch, channel: 'stable', format: 'any'});
  const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(15000)});
  if (response.status !== 200) throw Error('Updatekanal HTTP ' + response.status);
  const chunks = [];
  let size = 0;
  for await (const bytes of response.body) {
    size += bytes.length;
    if (size > 256 * 1024) throw Error('Antwort zu groß');
    chunks.push(bytes);
  }
  const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (result.update_available === false) return null;
  if (result.update_available !== true) throw Error('Unerwartete Antwort');
  return readRelease(result.release, product, target);
}

async function sync() {
  for (const [directory, ...targets] of products) {
    const path = directory + '/Changelog.md';
    const old = await readFile(path, 'utf8');
    let next = old;
    try {
      const releases = await Promise.all(targets.map(t => latest(directory.toLowerCase(), t)));
      const candidates = releases.filter(r => r && versionPattern.test(r.version));
      candidates.sort((a,b) => a.version === b.version ? 0 : newer(a.version,b.version) ? 1 : -1);
      for (const release of candidates) next = prepend(next, release);
      if (next !== old) await writeFile(path, next);
      console.log(directory, next === old ? 'unverändert' : 'aktualisiert');
    } catch (error) {
      console.error(directory, error.message);
      process.exitCode = 1;
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await sync();
