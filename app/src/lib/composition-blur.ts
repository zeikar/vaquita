// xterm reads a composition's text from its hidden textarea a tick after
// compositionend, and empties that textarea when it loses focus. In WKWebView
// emptying it cancels a composition still in progress, which then ends with no
// text, so leaving the window mid-syllable (recorded on 2026-12-19) or clicking
// away just as one ends sent nothing. On blur the composed text is sent first:
// the element's capture listener runs before xterm's on the textarea, and xterm
// finds the textarea empty afterwards, so the text is not sent twice.
export function sendCompositionOnBlur(element: HTMLElement, textarea: HTMLTextAreaElement, send: (text: string) => void): () => void {
	// Where the composition in progress starts in the textarea.
	let composing: number | undefined;
	// Where an ended one starts until xterm has read it.
	let ending: number | undefined;
	const onStart = () => {
		composing = textarea.value.length;
	};
	const onEnd = () => {
		ending ??= composing;
		composing = undefined;
		// Set after xterm's, so it runs after xterm has sent the text.
		setTimeout(() => {
			ending = undefined;
		}, 0);
	};
	const onBlur = (e: FocusEvent) => {
		const from = ending ?? composing;
		if (e.target !== textarea || from === undefined) return;
		ending = composing = undefined;
		const text = textarea.value.slice(from);
		if (text) send(text);
	};
	textarea.addEventListener('compositionstart', onStart);
	textarea.addEventListener('compositionend', onEnd);
	element.addEventListener('blur', onBlur, true);
	return () => {
		textarea.removeEventListener('compositionstart', onStart);
		textarea.removeEventListener('compositionend', onEnd);
		element.removeEventListener('blur', onBlur, true);
	};
}
