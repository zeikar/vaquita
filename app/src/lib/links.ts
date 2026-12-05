import { isTauri } from './tauri';

export type Opener = (uri: string) => void | Promise<void>;

const ALLOWED = new Set(['http:', 'https:', 'mailto:']);

const defaultOpener: Opener = async (uri) => {
	if (isTauri()) {
		const { openUrl } = await import('@tauri-apps/plugin-opener');
		await openUrl(uri);
	} else {
		window.open(uri, '_blank', 'noopener');
	}
};

// Terminal output is untrusted, so only web and mail links are opened.
export function openExternal(uri: string, onError: (e: unknown) => void, opener: Opener = defaultOpener): void {
	let protocol: string;
	try {
		protocol = new URL(uri).protocol;
	} catch {
		return;
	}
	if (!ALLOWED.has(protocol)) return;
	void Promise.resolve(opener(uri)).catch(onError);
}

// The target of a web link a program marked, given the text of the line it is
// on (wrapped rows joined). Claude Code marks an address up to the next space,
// so one in parentheses, `(https://example.com/)에`, takes the prose after it
// into its target. When the line shows the target itself right after a `(`,
// as it is or decoded, the target is cut as trimUrl says; a link with a label
// of its own keeps its target, an unmatched `)` included.
export function shownUrl(uri: string, line: string): string {
	let decoded = uri;
	try {
		decoded = decodeURI(uri);
	} catch {
		// A malformed escape: only the target as given can be on the line.
	}
	return line.includes(`(${uri}`) || line.includes(`(${decoded}`) ? trimUrl(uri) : uri;
}

// As in GitHub's autolinks, a `)` with no `(` before it ends a web address.
// Text after an address with no parenthesis is kept, since a real address can
// hold letters of any script.
export function trimUrl(uri: string): string {
	if (!/^https?:\/\//i.test(uri)) return uri;
	let depth = 0;
	for (let i = 0; i < uri.length; i++) {
		if (uri[i] === '(') depth++;
		else if (uri[i] === ')' && depth-- === 0) return uri.slice(0, i);
	}
	return uri;
}
