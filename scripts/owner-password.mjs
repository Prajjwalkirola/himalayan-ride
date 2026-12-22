import { randomBytes, pbkdf2Sync } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { writeFileSync } from 'node:fs';
const rl = createInterface({ input: process.stdin, output: process.stdout });
const username = (await rl.question('Owner username: ')).trim().toLowerCase();
rl.close();
if (!/^[a-z0-9_.-]{3,64}$/.test(username)) throw Error('Invalid username');
process.stdout.write('Password (minimum 14 characters, hidden): ');
const silent = new Writable({
  write(_c, _e, cb) {
    cb();
  },
});
const secret = createInterface({
  input: process.stdin,
  output: silent,
  terminal: true,
});
const password = await secret.question('');
secret.close();
process.stdout.write('\n');
if (password.length < 14 || password.length > 256)
  throw Error('Invalid password length');
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
writeFileSync(
  'owner-password.local.sql',
  `UPDATE owner_accounts SET login_identifier='${username}',password_hash='pbkdf2-sha256:${salt.toString('hex')}:${hash}',external_identity=NULL,updated_at=unixepoch() WHERE id='himalayan-owner';\nUPDATE admin_sessions SET revoked_at=unixepoch() WHERE revoked_at IS NULL;\n`,
  { mode: 0o600 },
);
console.log(
  'Created owner-password.local.sql. Apply privately, then delete. Never commit it.',
);
