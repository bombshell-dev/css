// The `@bomb.sh/web-platform-tests` configuration for this engine: a window over the test DOM (dom.ts), the CSSOM
// interfaces as globals (CSS is the window's, so registerProperty reaches its document), and the upstream files test/wpt-run/run.ts selects (passed in WPT_SELECTION).
import { readFileSync } from 'node:fs';
import { CSSStyleDeclaration, CSSStyleProperties } from '../../src/cssom/declaration.ts';
import {
	Animation,
	AnimationEffect,
	AnimationEvent,
	AnimationPlaybackEvent,
	AnimationTimeline,
	CSSAnimation,
	CSSTransition,
	DocumentTimeline,
	KeyframeEffect,
	TransitionEvent,
} from '../../src/cssom/animations.ts';
import { MediaList } from '../../src/cssom/media.ts';
import {
	CSSConditionRule,
	CSSContainerRule,
	CSSCustomMediaRule,
	CSSGroupingRule,
	CSSImportRule,
	CSSLayerBlockRule,
	CSSLayerStatementRule,
	CSSMediaRule,
	CSSNamespaceRule,
	CSSNestedDeclarations,
	CSSRule,
	CSSRuleList,
	CSSScopeRule,
	CSSStyleRule,
	CSSStyleSheet,
	CSSSupportsRule,
} from '../../src/cssom/rules.ts';
import {
	CSSCounterStyleRule,
	CSSFontFaceDescriptors,
	CSSFontFaceRule,
	CSSFontFeatureValuesMap,
	CSSFontFeatureValuesRule,
	CSSFontPaletteValuesRule,
	CSSKeyframeRule,
	CSSKeyframesRule,
	CSSMarginRule,
	CSSPageDescriptors,
	CSSPageRule,
	CSSPositionTryDescriptors,
	CSSPositionTryRule,
	CSSPropertyRule,
	CSSStartingStyleRule,
	CSSViewTransitionRule,
} from '../../src/cssom/rules-at.ts';
import {
	CSSFunctionDeclarations,
	CSSFunctionDescriptors,
	CSSFunctionRule,
} from '../../src/cssom/function.ts';
import { dispatch } from './events.ts';
import { installInput, KeyboardEvent, MouseEvent, PointerEvent, UIEvent } from './input.ts';
import {
	CharacterData,
	Comment,
	createHTMLDocument,
	Document,
	DocumentFragment,
	DocumentType,
	DOMImplementation,
	DOMParser,
	DOMTokenList,
	Element,
	FocusEvent,
	HTMLCollection,
	htmlInterfaces,
	MathMLElement,
	MutationObserver,
	MutationRecord,
	Node,
	NodeList,
	ProcessingInstruction,
	ShadowRoot,
	SVGElement,
	Text,
	Window,
	XMLDocument,
} from './dom.ts';

/** The harness's WPTConfig, as much of it as this file uses. */
interface Config {
	createWindow(scope: object): Window;
	dispatchEvent(
		target: EventTarget,
		options: { event: Event; isTrusted: boolean; target?: EventTarget },
	): boolean;
	globals: Record<string, unknown>;
	include: Record<string, true>;
	exclude: Record<string, true>;
	timeout: number;
}

const selection = process.env.WPT_SELECTION;
const files: string[] = selection ? (JSON.parse(readFileSync(selection, 'utf8')) as string[]) : [];

function path(target: object): object[] {
	const out: object[] = [target];
	if (target instanceof Node) {
		for (let p = target._parentIncl(); p; p = p._parentIncl()) out.push(p);
		const top = out[out.length - 1];
		if (top instanceof Document && top.defaultView) out.push(top.defaultView);
	}
	return out;
}

const config: Config = {
	createWindow(scope) {
		const win = Object.setPrototypeOf(scope, Window.prototype) as Window;
		// Node's own navigator global would shadow the window's.
		const nav = Object.getOwnPropertyDescriptor(Window.prototype, 'navigator')!;
		Object.defineProperty(win, 'navigator', { ...nav, configurable: true });
		const document = createHTMLDocument();
		installInput(win, document);
		return Window.init(win, document);
	},
	dispatchEvent(target, { event, isTrusted, target: legacy }) {
		Object.defineProperty(event, 'isTrusted', { value: isTrusted, configurable: true });
		const p = path(target);
		return dispatch(event, p, legacy ?? target);
	},
	globals: {
		...htmlInterfaces,
		Animation,
		AnimationEffect,
		AnimationEvent,
		AnimationPlaybackEvent,
		AnimationTimeline,
		CSSAnimation,
		CSSTransition,
		DocumentTimeline,
		KeyframeEffect,
		TransitionEvent,
		CharacterData,
		Comment,
		CSSConditionRule,
		CSSContainerRule,
		CSSCounterStyleRule,
		CSSCustomMediaRule,
		CSSFontFaceDescriptors,
		CSSFontFaceRule,
		CSSFontFeatureValuesMap,
		CSSFontFeatureValuesRule,
		CSSFontPaletteValuesRule,
		CSSFunctionDeclarations,
		CSSFunctionDescriptors,
		CSSFunctionRule,
		CSSKeyframeRule,
		CSSKeyframesRule,
		CSSMarginRule,
		CSSPageDescriptors,
		CSSPageRule,
		CSSPositionTryDescriptors,
		CSSPositionTryRule,
		CSSPropertyRule,
		CSSStartingStyleRule,
		CSSViewTransitionRule,
		CSSGroupingRule,
		CSSImportRule,
		CSSLayerBlockRule,
		CSSLayerStatementRule,
		CSSMediaRule,
		CSSNamespaceRule,
		CSSNestedDeclarations,
		CSSRule,
		CSSRuleList,
		CSSScopeRule,
		CSSStyleDeclaration,
		CSSStyleProperties,
		CSSStyleRule,
		CSSStyleSheet,
		CSSSupportsRule,
		Document,
		DocumentFragment,
		DocumentType,
		DOMImplementation,
		DOMParser,
		DOMTokenList,
		Element,
		FocusEvent,
		HTMLCollection,
		KeyboardEvent,
		MathMLElement,
		MouseEvent,
		PointerEvent,
		UIEvent,
		MediaList,
		MutationObserver,
		MutationRecord,
		Node,
		NodeList,
		ProcessingInstruction,
		ShadowRoot,
		StyleSheet: CSSStyleSheet,
		SVGElement,
		Text,
		Window,
		XMLDocument,
	},
	include: Object.fromEntries(files.map((f) => [f, true])),
	exclude: { '**': true },
	timeout: 6000,
};

// oxlint-disable-next-line import/no-default-export -- the harness loads its config as the default export.
export default config;
