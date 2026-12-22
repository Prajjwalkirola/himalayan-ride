import { copyFileSync, constants } from 'node:fs';
for (const [source, target] of [
  ['apps/web/.env.example', 'apps/web/.env'],
  ['apps/api/.dev.vars.example', 'apps/api/.dev.vars'],
  ['apps/api/wrangler.deploy.example.jsonc', 'apps/api/wrangler.deploy.jsonc'],
]) {
  try {
    copyFileSync(source, target, constants.COPYFILE_EXCL);
    console.log(`Created ${target}`);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    console.log(`Preserved ${target}`);
  }
}
