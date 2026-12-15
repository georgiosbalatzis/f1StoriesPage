const DEFAULT_OWNER = 'georgiosbalatzis';
const DEFAULT_REPO = 'f1StoriesPage';
const DEFAULT_BASE_BRANCH = 'main';
const DEFAULT_MESSAGES = {
    readBase: 'Reading main...',
    createBranch: 'Creating branch...',
    readTree: 'Reading base tree...',
    createCommit: 'Creating commit...',
    updateBranch: 'Updating branch...',
    openPullRequest: 'Opening pull request...',
};

export function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
}

export function base64ToUtf8(b64) {
    const binary = atob(String(b64 || '').replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
}

export function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(reader.error || new Error('Read failed'));
        reader.readAsDataURL(blob);
    });
}

export function slugForBranch(value) {
    const slug = String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
    return slug || 'blog-entry';
}

export function timestampForBranch() {
    return (
        new Date()
            .toISOString()
            .replace(/[-:.TZ]/g, '')
            .slice(0, 14) +
        '-' +
        Math.random().toString(36).slice(2, 6)
    );
}

export function authorBranchName(kind, identifier) {
    return `author/${kind}/${slugForBranch(identifier)}-${timestampForBranch()}`;
}

export function reviewBranchName(identifier) {
    if (!/^[\p{L}\p{N}_-]+$/u.test(identifier)) throw new Error('Invalid article folder');
    return `editorial/review/${identifier}-${timestampForBranch()}`;
}

export function reviewPullRequest(folder, title, replaceExisting) {
    if (!/^[\p{L}\p{N}_-]+$/u.test(folder)) throw new Error('Invalid article folder');
    const escapeMarkdown = value => String(value).replace(/([\\`*_{}[\]()#+.!|>~-])/g, '\\$1');
    const safeTitle = escapeMarkdown(String(title).replace(/[\r\n]+/g, ' '));
    return {
        title: `editorial(review): ${escapeMarkdown(folder)} — ${safeTitle}`,
        body:
            `Συντακτικός έλεγχος για \`content/articles/${folder}\`.\n\n` +
            `Ενέργεια: ${replaceExisting ? 'επεξεργασία υπάρχοντος άρθρου' : 'νέα δημοσίευση'}.\n` +
            'Ζητείται ανθρώπινος έλεγχος του δημόσιου diff.\n' +
            'Οι επιτυχείς τεχνικοί έλεγχοι δεν αποτελούν συντακτική έγκριση.\n' +
            'Merge από αρμόδιο άνθρωπο μετά την έγκριση του τελικού commit.',
    };
}

// Inverse of authorBranchName: the (lowercased) folder an author/* branch writes to.
export function folderFromAuthorBranch(ref) {
    const match =
        String(ref || '').match(/^editorial\/review\/([\p{L}\p{N}_-]+)-\d{14}-[a-z0-9]+$/u) ||
        String(ref || '').match(/^author\/[^/]+\/(.+)-\d{14}-[a-z0-9]+$/);
    return match ? match[1].toLowerCase() : '';
}

export function createClient(options = {}) {
    const owner = options.owner || DEFAULT_OWNER;
    const repo = options.repo || DEFAULT_REPO;
    const baseBranch = options.baseBranch || DEFAULT_BASE_BRANCH;
    const messages = { ...DEFAULT_MESSAGES, ...(options.messages || {}) };
    const fetchImpl = options.fetch || globalThis.fetch;

    function branchRefPath(branchName) {
        return `/git/refs/heads/${branchName}`;
    }

    async function fetchRepo(apiPath, token, opts = {}) {
        const url = `https://api.github.com/repos/${owner}/${repo}${apiPath}`;
        const headers = {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            ...(opts.headers || {}),
        };
        let body = opts.body;
        if (body && typeof body !== 'string') {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(body);
        }
        const resp = await fetchImpl(url, { method: opts.method || 'GET', headers, body });
        if (!resp.ok) {
            const errText = await resp.text();
            const err = new Error(`GitHub API ${resp.status} on ${apiPath}: ${errText}`);
            err.status = resp.status;
            throw err;
        }
        if (resp.status === 204) return null;
        return resp.json();
    }

    async function uploadBlob(token, content) {
        const encoded = typeof content === 'string' ? utf8ToBase64(content) : await blobToBase64(content);
        const blob = await fetchRepo('/git/blobs', token, {
            method: 'POST',
            body: { content: encoded, encoding: 'base64' },
        });
        return blob.sha;
    }

    async function articleFolderExists(token, folderName) {
        try {
            await fetchRepo(`/contents/content/articles/${encodeURIComponent(folderName)}`, token);
            return true;
        } catch (error) {
            if (error.status === 404) return false;
            throw error;
        }
    }

    async function createPullRequestFromTree(
        token,
        kind,
        identifier,
        treeEntries,
        commitMessage,
        prTitle,
        prBody,
        progress,
        needsEditorialReview
    ) {
        const tick = message => {
            if (progress) progress(message);
        };

        tick(messages.readBase);
        const ref = await fetchRepo(`/git/ref/heads/${baseBranch}`, token);
        const latestCommitSha = ref.object.sha;

        const branchName = needsEditorialReview ? reviewBranchName(identifier) : authorBranchName(kind, identifier);
        tick(messages.createBranch);
        await fetchRepo('/git/refs', token, {
            method: 'POST',
            body: { ref: `refs/heads/${branchName}`, sha: latestCommitSha },
        });

        tick(messages.readTree);
        const baseCommit = await fetchRepo(`/git/commits/${latestCommitSha}`, token);
        const newTree = await fetchRepo('/git/trees', token, {
            method: 'POST',
            body: { base_tree: baseCommit.tree.sha, tree: treeEntries },
        });

        tick(messages.createCommit);
        const newCommit = await fetchRepo('/git/commits', token, {
            method: 'POST',
            body: { message: commitMessage, tree: newTree.sha, parents: [latestCommitSha] },
        });

        tick(messages.updateBranch);
        await fetchRepo(branchRefPath(branchName), token, {
            method: 'PATCH',
            body: { sha: newCommit.sha, force: false },
        });

        tick(messages.openPullRequest);
        const prPayload = {
            title: prTitle,
            head: branchName,
            base: baseBranch,
            body: prBody,
            maintainer_can_modify: true,
        };
        if (needsEditorialReview) prPayload.draft = false;
        const pr = await fetchRepo('/pulls', token, {
            method: 'POST',
            body: prPayload,
        });

        return { branchName, commitSha: newCommit.sha, pullRequest: pr };
    }

    return {
        owner,
        repo,
        baseBranch,
        branchRefPath,
        fetch: fetchRepo,
        uploadBlob,
        articleFolderExists,
        createPullRequestFromTree,
        pullRequestsUrl: `https://github.com/${owner}/${repo}/pulls`,
    };
}

export function createAuthorClient() {
    return createClient({
        messages: {
            readBase: 'Ανάγνωση main…',
            createBranch: 'Δημιουργία branch…',
            readTree: 'Ανάγνωση δέντρου αρχείων…',
            createCommit: 'Δημιουργία commit…',
            updateBranch: 'Ενημέρωση branch…',
            openPullRequest: 'Άνοιγμα Pull Request…',
        },
    });
}
