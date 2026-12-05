// Copies the open-source libraries the site uses from node_modules into web/ (served as static files; no CDN, so the
// page's Content Security Policy can block every outside request). Run after changing versions in package.json.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
const nm = new URL('../node_modules/', import.meta.url), web = new URL('../web/', import.meta.url);
mkdirSync(new URL('vendor/', web), { recursive: true });
mkdirSync(new URL('fonts/', web), { recursive: true });
copyFileSync(new URL('echarts/dist/echarts.esm.min.mjs', nm), new URL('vendor/echarts.esm.min.mjs', web));
copyFileSync(new URL('echarts/LICENSE', nm), new URL('vendor/echarts.LICENSE.txt', web));
const fonts = [['barlow', ['400', '500', '600', '700']], ['barlow-semi-condensed', ['500', '600', '700']]];
for (const [fam, weights] of fonts) {
  for (const sub of ['latin', 'latin-ext']) for (const w of weights) {
    const f = `${fam}-${sub}-${w}-normal.woff2`;
    copyFileSync(new URL(`@fontsource/${fam}/files/${f}`, nm), new URL(`fonts/${f}`, web));
  }
  copyFileSync(new URL(`@fontsource/${fam}/LICENSE`, nm), new URL(`fonts/${fam}.LICENSE.txt`, web));
}
console.log('vendored:', readdirSync(new URL('vendor/', web)).join(', '), '|', readdirSync(new URL('fonts/', web)).length, 'font files');
