// Prints `extra=<major>` for the setup action: the one child Node major beyond Main's, needed once
// aggregation is release-ready (unless --main-only), or by the Ecosystem acceptance (--rehearsal).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export function extraNode(config, main = '22', { rehearsal = false, mainOnly = false } = {}) {
    if (mainOnly && !rehearsal) return '';
    if (!rehearsal && !config.enabled && !config.releaseReady) return '';
    const majors = [...new Set(config.applications.map(app => app.node).filter(node => node !== main))];
    if (majors.length > 1)
        throw new Error(`One extra Node toolchain is supported; the lock declares ${majors.join(', ')}`);
    return majors[0] || '';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const config = JSON.parse(fs.readFileSync(new URL('../../config/ecosystem-sources.json', import.meta.url)));
    console.log(
        `extra=${extraNode(config, '22', { rehearsal: process.argv.includes('--rehearsal'), mainOnly: process.argv.includes('--main-only') })}`
    );
}
