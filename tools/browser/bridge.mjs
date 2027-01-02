// A stand-in for the app's Rust commands, so the webview can be driven in a
// plain browser (Playwright) against a real daemon and the real disk. It keeps
// to what the UI needs, not to every rule of the Rust side (the open gate is a
// rough copy, the sort is not natural, and past conversations are a fixed
// list), so it checks the UI, not the gate.
// node bridge.mjs <port> <vaquita home> <log file>; see run.sh.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const [port, vh, logFile] = process.argv.slice(2);
const ORIGIN = 'http://localhost:1420';
const CAP = 2000;

const log = (...a) => fs.appendFileSync(logFile, `${new Date().toISOString()} ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);

const ioError = (e) => (e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'no such file' : e.message);

const events = []; // {id, event, payload}
let nextEvent = 1;
const emit = (event, payload) => {
	events.push({ id: nextEvent++, event, payload });
	if (events.length > 500) events.shift();
	log('EMIT', event, payload);
};

// lexical -> {canonical, watcher}
const watched = new Map();
let lastGen = 0;

function setWatched(generation, folders) {
	if (generation < lastGen) {
		log('set_watched IGNORED (older generation)', generation, '<', lastGen);
		return [];
	}
	lastGen = generation;
	const refused = [];
	const want = new Map();
	for (const lex of folders) {
		try {
			want.set(lex, fs.realpathSync(lex));
		} catch (e) {
			refused.push({ path: lex, error: ioError(e) });
		}
	}
	for (const [lex, w] of watched) {
		if (!want.has(lex)) {
			w.watcher.close();
			watched.delete(lex);
		}
	}
	for (const [lex, canonical] of want) {
		if (watched.has(lex)) continue;
		try {
			const watcher = fs.watch(canonical, { recursive: false }, (_type, name) => {
				const out = [lex];
				// The watched folder a child event names: it was deleted or renamed.
				if (name) {
					const child = path.join(lex, String(name));
					if (watched.has(child) && !out.includes(child)) out.push(child);
				}
				emit('folder-changed', out);
			});
			watcher.on('error', (e) => log('watch error', lex, e.message));
			watched.set(lex, { canonical, watcher });
		} catch (e) {
			refused.push({ path: lex, error: ioError(e) });
		}
	}
	log('set_watched', { generation, folders, refused, now: [...watched.keys()] });
	return refused;
}

function readFolder(p) {
	const st = fs.statSync(p);
	if (!st.isDirectory()) throw 'not a folder';
	const canonical = fs.realpathSync(p);
	const entries = [];
	for (const d of fs.readdirSync(p, { withFileTypes: true })) {
		if (d.name === '.git') continue;
		entries.push({ name: d.name, dir: d.isDirectory() });
	}
	entries.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0));
	const total = entries.length;
	const kept = entries.slice(0, CAP);
	const r = git(p, ['check-ignore', '-z', '--stdin'], { input: kept.map((e) => e.name + '\0').join(''), encoding: 'utf8' });
	const ign = new Set(r.status === 0 ? r.stdout.split('\0').filter(Boolean) : []);
	for (const e of kept) e.ignored = ign.has(e.name);
	return { entries: kept, total, canonical };
}

const IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'];
const ext = (p) => path.extname(p).slice(1).toLowerCase();
const kindOf = (p) => (IMAGES.includes(ext(p)) ? 'image' : ['md', 'markdown'].includes(ext(p)) ? 'markdown' : 'text');

// A rough copy of files.rs's preview_image: an image inside the file's repo,
// or inside the folder of a file in none.
function viewImage(file, src, repo) {
	const inside = (p, root) => p === root || p.startsWith(root + path.sep);
	const real = fs.realpathSync(file);
	const folder = path.dirname(real);
	const repoReal = repo && fs.existsSync(repo) ? fs.realpathSync(repo) : null;
	const root = repoReal && inside(real, repoReal) ? repoReal : folder;
	const named = path.resolve(folder, src);
	if (!inside(named, root)) throw "outside the file's repo or folder";
	const image = fs.realpathSync(named);
	if (!inside(image, root)) throw "outside the file's repo or folder";
	if (kindOf(image) !== 'image') throw 'not an image the app shows';
	return image;
}

function stamp(p) {
	const st = fs.statSync(p);
	return { secs: Math.floor(st.mtimeMs / 1000), nanos: Math.round((st.mtimeMs % 1000) * 1e6), len: st.size };
}

function openPath(p) {
	const real = fs.realpathSync(p);
	const st = fs.statSync(real);
	if (st.isDirectory()) return { action: 'opened' };
	if (st.mode & 0o111) return { action: 'revealed', why: 'it is executable' };
	if (['txt', 'ts', 'js', 'md', 'png', 'svg', 'json', 'env', ''].includes(ext(real)) || path.basename(real).startsWith('.')) return { action: 'view', path: real };
	return { action: 'opened' };
}

// The one place git starts, with what changes.rs's git_in sets: nothing the repo
// configures runs, and the environment cannot point git at another repo.
const gitEnv = { ...process.env, LC_ALL: 'C' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_EXTERNAL_DIFF']) delete gitEnv[k];
const git = (cwd, args, opts = {}) => spawnSync('git', ['--no-optional-locks', '-C', cwd, '-c', 'core.fsmonitor=false', '--no-lazy-fetch', ...args], { encoding: 'utf8', maxBuffer: 1 << 28, env: gitEnv, ...opts });
const toplevelOf = (p) => {
	const r = git(p, ['rev-parse', '--show-toplevel']);
	if (r.status !== 0) throw 'not a git repository';
	return fs.realpathSync(r.stdout.trim());
};

function letterOf(xy) {
	if (xy.includes('D')) return 'D';
	if (xy.includes('R')) return 'R';
	return xy.includes('A') || xy.includes('C') ? 'A' : 'M';
}

// The repo's own filter drivers (local or worktree scope) are emptied, as in changes.rs.
function filterOverrides(top) {
	const r = git(top, ['config', '--show-scope', '--null', '--get-regexp', '^filter\\..*\\.(clean|smudge|process|required)$'], { encoding: 'buffer' });
	if (r.status === 1) return [];
	if (r.status !== 0) throw 'git config failed';
	const strict = new TextDecoder('utf-8', { fatal: true });
	const names = new Set();
	const parts = [];
	for (let at = 0; at < r.stdout.length; ) {
		let end = r.stdout.indexOf(0, at);
		if (end < 0) end = r.stdout.length;
		parts.push(r.stdout.subarray(at, end));
		at = end + 1;
	}
	for (let i = 0; i + 1 < parts.length; i += 2) {
		const scope = parts[i].toString('latin1');
		if (scope === 'system' || scope === 'global' || scope === 'command') continue;
		if (scope !== 'local' && scope !== 'worktree') throw `git config: unexpected scope ${scope}`;
		const nl = parts[i + 1].indexOf(10);
		let key;
		try {
			key = strict.decode(nl < 0 ? parts[i + 1] : parts[i + 1].subarray(0, nl));
		} catch {
			throw 'a filter driver with a name that is not UTF-8 cannot be turned off';
		}
		const m = /^filter\.(.*)\.[^.]*$/s.exec(key);
		if (!m) continue;
		// `-c` splits at the first `=`, so such a name could not be emptied.
		if (m[1].includes('=')) throw `a filter driver named ${JSON.stringify(m[1])} cannot be turned off`;
		names.add(m[1]);
	}
	return [...names].flatMap((n) => ['clean=', 'smudge=', 'process=', 'required=false'].flatMap((v) => ['-c', `filter.${n}.${v}`]));
}

function gitChanges(root) {
	const top = toplevelOf(root);
	const ov = filterOverrides(top);
	const hasHead = git(top, ['rev-parse', '--verify', '-q', 'HEAD']).status === 0;
	const st = git(top, [...ov, 'status', '--porcelain=v2', '-z', '--untracked-files=all', '--renames', '--ignore-submodules=dirty']);
	if (st.status !== 0) throw 'git status failed';
	const rows = [];
	const recs = st.stdout.split('\0').filter(Boolean);
	for (let i = 0; i < recs.length; i++) {
		const r = recs[i];
		if (r[0] === '?') rows.push({ path: r.slice(2), from: null, status: 'U' });
		else if (r[0] === '1') rows.push({ path: r.split(' ').slice(8).join(' '), from: null, status: letterOf(r.split(' ')[1]) });
		else if (r[0] === '2') rows.push({ path: r.split(' ').slice(9).join(' '), from: recs[++i], status: letterOf(r.split(' ')[1]) });
		else if (r[0] === 'u') rows.push({ path: r.split(' ').slice(10).join(' '), from: null, status: 'C' });
	}
	const counts = new Map();
	if (hasHead) {
		const ns = git(top, [...ov, '-c', 'diff.autoRefreshIndex=false', 'diff', '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', 'HEAD']);
		const parts = ns.stdout.split('\0');
		for (let i = 0; i < parts.length; i++) {
			const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(parts[i]);
			if (!m) continue;
			let name = m[3];
			if (name === '') {
				i += 2; // a rename: old, then new
				name = parts[i];
			}
			counts.set(name, m[1] === '-' ? [null, null] : [+m[1], +m[2]]);
		}
	}
	// A path removed from the index but kept on disk is listed once, as its tracked change.
	const tracked = new Set(rows.filter((r) => r.status !== 'U').map((r) => r.path));
	rows.splice(0, rows.length, ...rows.filter((r) => r.status !== 'U' || !tracked.has(r.path)));
	const total = rows.length;
	const entries = rows.slice(0, CAP).map((r) => {
		const abs = path.join(top, r.path);
		let status = hasHead || r.status === 'D' ? r.status : 'U';
		let added, removed;
		if (status === 'U') {
			try {
				const buf = fs.readFileSync(abs);
				if (buf.includes(0)) throw 0;
				const t = buf.toString('utf8');
				added = t === '' ? 0 : t.split('\n').length - (t.endsWith('\n') ? 1 : 0);
				removed = 0;
			} catch {
				added = removed = null;
			}
		} else {
			[added, removed] = counts.get(r.path) ?? (r.from && counts.get(r.from)) ?? [0, 0];
		}
		return { path: r.path, abs, status, added, removed, from: r.from };
	});
	const br = git(top, ['symbolic-ref', '--short', '-q', 'HEAD']);
	const branch = br.status === 0 && br.stdout.trim() ? br.stdout.trim() : null;
	return { root: top, entries, total, branch };
}

function diffSides(root, given) {
	const top = toplevelOf(root);
	// Reached through a symlinked path (/tmp on macOS): the canonical parent names it.
	let abs = given;
	try {
		abs = path.join(fs.realpathSync(path.dirname(given)), path.basename(given));
	} catch {} // the folder is gone with the file: HEAD's side still shows
	const rel = path.relative(top, abs);
	if (rel.split(path.sep)[0] === '..' || path.isAbsolute(rel)) throw 'outside the repository';
	const id = git(top, ['rev-parse', '--verify', '-q', `HEAD:${rel}`]);
	let head = null;
	if (id.status === 0) {
		const blob = git(top, ['cat-file', 'blob', id.stdout.trim()], { encoding: 'buffer' });
		if (blob.stdout.includes(0)) throw 'binary';
		head = blob.stdout.toString('utf8');
	}
	let work = null;
	try {
		const buf = fs.readFileSync(abs);
		if (buf.includes(0)) throw 'binary';
		work = buf.toString('utf8');
	} catch (e) {
		if (typeof e === 'string') throw e;
		if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw ioError(e);
	}
	return { head, work };
}

// One recursive watch of a repo at a time; .git is reduced to what moves on a
// commit or a checkout, and one event goes out 300 ms after a batch's first.
let repoGen = 0;
let repoWatch = null;
function watchRepo(generation, root) {
	if (generation < repoGen) return;
	repoGen = generation;
	if (repoWatch) {
		repoWatch.watcher.close();
		clearTimeout(repoWatch.timer);
		repoWatch = null;
	}
	if (root == null) return log('watch_repo off', generation);
	const top = toplevelOf(root);
	const w = { watcher: null, timer: null, batch: new Set() };
	const flush = () => {
		const paths = [...w.batch];
		w.batch.clear();
		w.timer = null;
		const r = git(top, ['check-ignore', '-z', '--stdin'], { input: paths.map((x) => x + '\0').join(''), encoding: 'utf8' });
		const ign = new Set(r.status === 0 ? r.stdout.split('\0').filter(Boolean) : []);
		if (paths.some((x) => !ign.has(x))) emit('repo-changed', root);
	};
	w.watcher = fs.watch(top, { recursive: true }, (_t, name) => {
		if (!name) return;
		const rel = String(name);
		const parts = rel.split(path.sep);
		if (parts[0] === '.git') {
			const keep = parts.length === 2 ? ['index', 'HEAD'].includes(parts[1]) : parts.join('/') === '.git/info/exclude' || parts[1] === 'refs' && parts[2] === 'heads';
			if (!keep) return;
		} else if (parts.includes('.git')) return;
		w.batch.add(rel);
		if (!w.timer) w.timer = setTimeout(flush, 300);
	});
	w.watcher.on('error', (e) => log('repo watch error', e.message));
	repoWatch = w;
	log('watch_repo', { generation, root: top });
}

// Past conversations are a fixed answer built from the root, not a copy of the
// Rust side's discovery, ordering or ownership rules (its tests cover those).
// checks/past.mjs repeats the ids.
const ID_RENAME = 'c0ffee00-0000-4000-8000-000000000001';
const ID_SORT = 'c0ffee00-0000-4000-8000-000000000002';
const ID_CODEX = 'c0ffee00-0000-4000-8000-000000000003';
const ID_LOGIN = 'c0ffee00-0000-4000-8000-000000000004';
const HOUR = 3600_000;
function pastConversations(root) {
	const now = Date.now();
	const entries = [
		{ agent: 'claude', id: ID_RENAME, title: 'Rename util to helpers', cwd: root, last_active: now - 2 * HOUR },
		{ agent: 'claude', id: ID_SORT, title: 'Sort the tree', cwd: path.join(root, 'src'), last_active: now - 24 * HOUR },
		{ agent: 'codex', id: ID_CODEX, title: 'Codex in the repo', cwd: root, last_active: now - 3 * 24 * HOUR },
		{ agent: 'claude', id: ID_LOGIN, title: 'Fix the login form', cwd: root, last_active: now - 6 * 24 * HOUR },
	];
	return { entries };
}

// A rough copy of the Rust paths_exist: true, false, or null when the disk
// could not say.
function pathExists({ path: p, host }) {
	if (host && host !== 'localhost') return false;
	try {
		fs.statSync(p === '~' || p.startsWith('~/') ? os.homedir() + p.slice(1) : p);
		return true;
	} catch (e) {
		return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? false : null;
	}
}

// A rough copy of the Rust find_names: per name, the one file of that name
// among what git lists at the folder's toplevel (none outside a repo) and the
// folder's own, counted once, when the disk has it; else false. It reads git's
// list on every call and has none of the Rust side's bounds.
function findNames(folder, names) {
	const dir = folder === '~' || folder.startsWith('~/') ? os.homedir() + folder.slice(1) : folder;
	let top;
	let listed = [];
	try {
		top = toplevelOf(dir);
	} catch {
		// Outside a repo the folder's own file is all there is.
	}
	if (top) {
		const r = git(top, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
		if (r.status !== 0) return names.map(() => null);
		listed = r.stdout.split('\0').filter((p) => p && !p.endsWith('/'));
	}
	const real = (p) => {
		try {
			return fs.realpathSync(p);
		} catch {
			return p;
		}
	};
	return names.map((name) => {
		if (!name || name.includes('/') || name === '.' || name === '..') return false;
		const files = new Map();
		for (const p of listed) if (path.basename(p) === name) files.set(real(path.join(top, p)), path.join(top, p));
		const own = path.join(dir, name);
		if (fs.existsSync(own) && !files.has(real(own))) files.set(real(own), own);
		const [only] = files.values();
		return files.size === 1 && fs.existsSync(only) ? only : false;
	});
}

const unknown = new Set();
function run(cmd, args) {
	switch (cmd) {
		case 'endpoint':
			try {
				return JSON.parse(fs.readFileSync(path.join(vh, 'endpoint.json'), 'utf8'));
			} catch {
				throw 'not-running';
			}
		case 'read_folder':
			try {
				return readFolder(args.path);
			} catch (e) {
				throw typeof e === 'string' ? e : ioError(e);
			}
		case 'set_watched':
			return setWatched(args.generation, args.folders);
		case 'git_changes':
			return gitChanges(args.root);
		case 'diff_sides':
			return diffSides(args.root, args.path);
		case 'watch_repo':
			return watchRepo(args.generation, args.root);
		case 'past_conversations':
			return pastConversations(args.root);
		case 'view_path': {
			const real = fs.realpathSync(args.path);
			return { path: real, kind: kindOf(real) };
		}
		case 'view_image':
			try {
				return viewImage(args.file, args.src, args.repo);
			} catch (e) {
				throw typeof e === 'string' ? e : ioError(e);
			}
		case 'peek_image':
			try {
				const r = openPath(args.path);
				return r.action === 'view' && kindOf(r.path) === 'image' ? r.path : null;
			} catch (e) {
				throw ioError(e);
			}
		case 'open_path':
			try {
				return openPath(args.path);
			} catch (e) {
				throw ioError(e);
			}
		case 'paths_exist':
			return args.paths.map(pathExists);
		case 'find_names':
			return findNames(args.folder, args.names);
		case 'read_text': {
			const text = fs.readFileSync(args.path, 'utf8');
			return { text, stamp: stamp(args.path) };
		}
		case 'plugin:path|resolve_directory':
			return os.homedir();
		case 'plugin:window|is_focused':
			return true;
		case 'plugin:app|version':
			return '0.0.0-browser';
		case 'notification_permission':
			return true;
		case 'app_build':
		case 'check_app_update':
		case 'take_notification_click':
			return null;
		default:
			if (!unknown.has(cmd)) log('UNKNOWN/no-op command', cmd, args);
			unknown.add(cmd);
			log('noop', cmd, args);
			return null;
	}
}

http
	.createServer((req, res) => {
		res.setHeader('Access-Control-Allow-Origin', ORIGIN);
		res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
		res.setHeader('Access-Control-Allow-Headers', 'content-type');
		if (req.method === 'OPTIONS') return res.end();
		const url = new URL(req.url, 'http://x');
		if (url.pathname === '/events') {
			const since = Number(url.searchParams.get('since') ?? 0);
			res.setHeader('content-type', 'application/json');
			return res.end(JSON.stringify(events.filter((e) => e.id > since)));
		}
		if (url.pathname === '/emit') {
			emit(url.searchParams.get('event'), JSON.parse(url.searchParams.get('payload')));
			return res.end('ok');
		}
		if (url.pathname === '/file') {
			try {
				const p = url.searchParams.get('path');
				res.setHeader('content-type', { png: 'image/png', svg: 'image/svg+xml' }[ext(p)] ?? 'application/octet-stream');
				return res.end(fs.readFileSync(p));
			} catch {
				res.statusCode = 404;
				return res.end();
			}
		}
		if (url.pathname === '/invoke' && req.method === 'POST') {
			let body = '';
			req.on('data', (c) => (body += c));
			req.on('end', () => {
				const { cmd, args } = JSON.parse(body);
				const t0 = performance.now();
				res.setHeader('content-type', 'application/json');
				try {
					const value = run(cmd, args ?? {});
					if (cmd !== 'endpoint' && !cmd.startsWith('plugin:path')) log('invoke', cmd, cmd === 'read_folder' ? { path: args.path, ms: +(performance.now() - t0).toFixed(1), n: value.entries.length, total: value.total } : cmd === 'git_changes' ? { root: args.root, n: value.entries.length, total: value.total, ms: +(performance.now() - t0).toFixed(1) } : cmd === 'past_conversations' ? { root: args.root, n: value.entries.length } : args);
					res.end(JSON.stringify({ ok: true, value: value ?? null }));
				} catch (e) {
					log('invoke-err', cmd, args, String(e));
					res.end(JSON.stringify({ ok: false, err: String(e) }));
				}
			});
			return;
		}
		res.statusCode = 404;
		res.end();
	})
	.listen(Number(port), '127.0.0.1', () => log('bridge listening', port));
