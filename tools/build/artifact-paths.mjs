import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DIST_ROOT = path.join(REPO_ROOT, 'dist');
export const SITE_ORIGIN = 'https://f1-stories.gr';

export function toPosix(relPath) {
    return relPath.split(path.sep).join('/');
}
