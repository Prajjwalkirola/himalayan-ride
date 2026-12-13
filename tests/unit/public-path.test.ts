import { expect, it } from 'vitest';
import { publicPath } from '../../apps/web/src/lib/publicPath';

it.each([
  ['/index.html', '/'],
  ['/contact.html', '/contact'],
  ['/routes/nainital.html', '/routes/nainital'],
  ['/routes/nainital/', '/routes/nainital'],
  ['/routes/nainital', '/routes/nainital'],
])('maps prerender or runtime path %s to public path %s', (input, expected) => {
  expect(publicPath(input)).toBe(expected);
});
