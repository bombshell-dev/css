// Constraint validation for the test DOM (HTML §4.10.20 and §4.10.21): ValidityState, candidates for constraint
// validation, form owners and radio groups, the sanitized values of the date and time types, and the keyboard model of
// their multi-field editors (month, day and year fields, then a picker stop). dom.ts's form controls use these; the
// engine reads the result through `State.ValidityFailed` (docs/host-api.md).
import type { Element } from './dom.ts';

const HTML_NS = 'http://www.w3.org/1999/xhtml';

/** A form control as the validation here reads it. */
export interface Control extends Element {
	value: string;
	checked: boolean;
	multiple: boolean;
	defaultValue: string;
	readonly options: Element[];
	/** @internal The setCustomValidity message. */
	_custom: string;
	/** @internal Whether the user's last edit set the value, which tooShort and tooLong need. */
	_userDirty: boolean;
}

export const FLAGS = [
	'valueMissing',
	'typeMismatch',
	'patternMismatch',
	'tooLong',
	'tooShort',
	'rangeUnderflow',
	'rangeOverflow',
	'stepMismatch',
	'badInput',
	'customError',
] as const;

type Flag = (typeof FLAGS)[number];
type Flags = Record<Flag, boolean>;

const TYPES = new Set([
	'hidden',
	'text',
	'search',
	'tel',
	'url',
	'email',
	'password',
	'date',
	'month',
	'week',
	'time',
	'datetime-local',
	'number',
	'range',
	'color',
	'checkbox',
	'radio',
	'file',
	'submit',
	'image',
	'reset',
	'button',
]);

/** An input's type state: its type attribute, lowercased, or text when that names none. */
export function inputType(el: Element): string {
	const t = (el.getAttribute('type') ?? '').replace(/[A-Z]/g, (c) => c.toLowerCase());
	return TYPES.has(t) ? t : 'text';
}

// ---- Form owners ----

/** A listed element's form owner: the form its `form` attribute names, else its closest form ancestor. */
export function formOwner(el: Element): Element | null {
	if (el.hasAttribute('form')) {
		const root = el.getRootNode() as { getElementById?(id: string): Element | null };
		const f = root.getElementById?.(el.getAttribute('form')!) ?? null;
		return f && f.localName === 'form' && f.namespaceURI === HTML_NS ? f : null;
	}
	let p = el.parentElement;
	while (p && !(p.localName === 'form' && p.namespaceURI === HTML_NS)) p = p.parentElement;
	return p;
}

const LISTED = new Set(['button', 'fieldset', 'input', 'object', 'output', 'select', 'textarea']);

/** The listed elements a form owns, in tree order. */
export function formElements(form: Element): Element[] {
	const root = form.getRootNode() as unknown as { _descendants?(): Element[] };
	return (root._descendants?.() ?? []).filter(
		(e) =>
			e.namespaceURI === HTML_NS &&
			LISTED.has(e.localName) &&
			!(e.localName === 'input' && inputType(e) === 'image') &&
			formOwner(e) === form,
	);
}

/** The radio buttons that share el's group: the same form owner, root and non-empty name. */
function radioGroup(el: Control): Control[] {
	const name = el.getAttribute('name') ?? '';
	if (name === '') return [el];
	const root = el.getRootNode() as unknown as { _descendants?(): Element[] };
	const owner = formOwner(el);
	return (root._descendants?.() ?? []).filter(
		(e) =>
			e.localName === 'input' &&
			inputType(e) === 'radio' &&
			e.getAttribute('name') === name &&
			formOwner(e) === owner,
	) as Control[];
}

// ---- Candidates for constraint validation ----

const READONLY_TYPES = new Set([
	'text',
	'search',
	'url',
	'tel',
	'email',
	'password',
	'date',
	'month',
	'week',
	'time',
	'datetime-local',
	'number',
]);
const REQUIRED_TYPES = new Set([...READONLY_TYPES, 'checkbox', 'radio', 'file']);
const PATTERN_TYPES = new Set(['text', 'search', 'tel', 'url', 'email', 'password']);
const LENGTH_TYPES = PATTERN_TYPES;
const RANGE_TYPES = new Set(['number', 'range', 'date', 'month', 'week', 'time', 'datetime-local']);

/** Whether el is a candidate for constraint validation. */
export function willValidate(el: Element): boolean {
	if (el.namespaceURI !== HTML_NS) return false;
	const name = el.localName;
	if (name === 'input') {
		const t = inputType(el);
		if (t === 'hidden' || t === 'reset' || t === 'button') return false;
		if (READONLY_TYPES.has(t) && el.hasAttribute('readonly')) return false;
	} else if (name === 'button') {
		const t = (el.getAttribute('type') ?? '').toLowerCase();
		if (t === 'reset' || t === 'button') return false;
	} else if (name === 'textarea') {
		if (el.hasAttribute('readonly')) return false;
	} else if (name !== 'select') {
		return false;
	}
	if (el.matches(':disabled')) return false;
	return el.closest('datalist') === null;
}

// ---- Parsing ----

const FLOAT = /^-?(?:\d+|\d*\.\d+)(?:[eE][-+]?\d+)?$/;
const DATE = /^(\d{4,})-(\d\d)-(\d\d)$/;
const TIME = /^(\d\d):(\d\d)(?::(\d\d)(?:\.\d{1,3})?)?$/;
const MONTH = /^(\d{4,})-(\d\d)$/;
const WEEK = /^(\d{4,})-W(\d\d)$/;

function daysIn(month: number, year: number): number {
	if (month === 2) return year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0) ? 29 : 28;
	return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function validDate(s: string): boolean {
	const m = DATE.exec(s);
	if (!m) return false;
	const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
	return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= daysIn(month, year);
}

function validTime(s: string): boolean {
	const m = TIME.exec(s);
	return !!m && Number(m[1]) < 24 && Number(m[2]) < 60 && Number(m[3] ?? 0) < 60;
}

function validDatetimeLocal(s: string): boolean {
	const [d, t, ...rest] = s.split(/[T ]/);
	return rest.length === 0 && d !== undefined && t !== undefined && validDate(d) && validTime(t);
}

function validMonth(s: string): boolean {
	const m = MONTH.exec(s);
	return !!m && Number(m[1]) > 0 && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

function validWeek(s: string): boolean {
	const m = WEEK.exec(s);
	return !!m && Number(m[1]) > 0 && Number(m[2]) >= 1 && Number(m[2]) <= 53;
}

const VALID: Record<string, (s: string) => boolean> = {
	date: validDate,
	time: validTime,
	'datetime-local': validDatetimeLocal,
	month: validMonth,
	week: validWeek,
};

/** An input's value after its type's value sanitization algorithm. */
export function sanitize(type: string, value: string): string {
	switch (type) {
		case 'date':
		case 'time':
		case 'month':
		case 'week':
			return VALID[type]!(value) ? value : '';
		case 'datetime-local': {
			if (!validDatetimeLocal(value)) return '';
			return value.replace(' ', 'T');
		}
		case 'number':
			return FLOAT.test(value) ? value : '';
		case 'text':
		case 'search':
		case 'tel':
		case 'password':
			return value.replace(/[\r\n]/g, '');
		case 'url':
		case 'email':
			return value.replace(/[\r\n]/g, '').trim();
		default:
			return value;
	}
}

/** A value of a type with a range as something comparable, or NaN when it isn't valid. */
function comparable(type: string, s: string): number | string {
	if (type === 'number' || type === 'range') return FLOAT.test(s) ? Number(s) : Number.NaN;
	return VALID[type]?.(s) ? s : Number.NaN;
}

// ---- ValidityState ----

const EMAIL =
	/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

function emailOk(value: string, multiple: boolean): boolean {
	const parts = multiple ? value.split(',').map((s) => s.trim()) : [value];
	return parts.every((p) => EMAIL.test(p));
}

function urlOk(value: string): boolean {
	try {
		new URL(value);
		return true;
	} catch {
		return false;
	}
}

function patternMismatch(el: Control, value: string, multiple: boolean): boolean {
	const pattern = el.getAttribute('pattern');
	if (pattern === null || value === '') return false;
	let re: RegExp;
	try {
		re = new RegExp(`^(?:${pattern})$`, 'v');
	} catch {
		return false;
	}
	const parts = multiple ? value.split(',').map((s) => s.trim()) : [value];
	return !parts.every((p) => re.test(p));
}

/** The number an attribute holds as a valid floating-point number, or NaN. */
function attrNumber(el: Element, name: string): number {
	const v = el.getAttribute(name);
	return v !== null && FLOAT.test(v) ? Number(v) : Number.NaN;
}

function inputFlags(el: Control, f: Flags): void {
	const type = inputType(el);
	const value = el.value;
	const multi = multiOf(el);
	if (el.hasAttribute('required') && REQUIRED_TYPES.has(type)) {
		if (type === 'checkbox') f.valueMissing = !el.checked;
		else if (type === 'radio') f.valueMissing = !radioGroup(el).some((r) => r.checked);
		else if (type !== 'file') f.valueMissing = value === '';
	}
	const multiple = el.hasAttribute('multiple');
	if (type === 'email' && value !== '') f.typeMismatch = !emailOk(value, multiple);
	if (type === 'url' && value !== '') f.typeMismatch = !urlOk(value);
	if (PATTERN_TYPES.has(type))
		f.patternMismatch = patternMismatch(el, value, type === 'email' && multiple);
	if (LENGTH_TYPES.has(type) && el._userDirty && value !== '') {
		const max = attrNumber(el, 'maxlength');
		const min = attrNumber(el, 'minlength');
		f.tooLong = Number.isInteger(max) && max >= 0 && value.length > max;
		f.tooShort = Number.isInteger(min) && min >= 0 && value.length < min;
	}
	if (RANGE_TYPES.has(type) && value !== '') {
		const v = comparable(type, value);
		const lo = comparable(type, el.getAttribute('min') ?? '');
		const hi = comparable(type, el.getAttribute('max') ?? '');
		if (v === v) {
			f.rangeUnderflow = lo === lo && v < lo;
			f.rangeOverflow = hi === hi && v > hi;
		}
		if (type === 'number' || type === 'range') {
			const stepAttr = el.getAttribute('step');
			let step = 1;
			if (stepAttr !== null && stepAttr.toLowerCase() === 'any') step = 0;
			else if (stepAttr !== null && FLOAT.test(stepAttr) && Number(stepAttr) > 0)
				step = Number(stepAttr);
			if (step > 0 && typeof v === 'number' && v === v) {
				const dv = attrNumber(el, 'value');
				const base = lo === lo ? (lo as number) : dv === dv ? dv : 0;
				const q = (v - base) / step;
				f.stepMismatch = Math.abs(q - Math.round(q)) > 1e-9;
			}
		}
	}
	if (multi) f.badInput = multi.partial();
}

function selectFlags(el: Control, f: Flags): void {
	if (!el.hasAttribute('required')) return;
	const selected = el.options.filter((o) => o.matches(':checked'));
	if (el.multiple) f.valueMissing = selected.length === 0;
	else {
		const first = selected[0];
		const placeholder =
			first !== undefined &&
			first === el.options[0] &&
			first.parentElement === el &&
			(first as unknown as Control).value === '';
		f.valueMissing = first === undefined || placeholder;
	}
}

/** The validity flags of a control, none when it isn't a candidate for constraint validation. */
export function controlFlags(el: Control): Flags {
	const f = Object.fromEntries(FLAGS.map((k) => [k, false])) as Flags;
	if (!willValidate(el)) return f;
	f.customError = el._custom !== '';
	if (el.localName === 'input') inputFlags(el, f);
	else if (el.localName === 'textarea') {
		const value = el.value;
		f.valueMissing = el.hasAttribute('required') && value === '';
		if (el._userDirty && value !== '') {
			const max = attrNumber(el, 'maxlength');
			const min = attrNumber(el, 'minlength');
			f.tooLong = Number.isInteger(max) && max >= 0 && value.length > max;
			f.tooShort = Number.isInteger(min) && min >= 0 && value.length < min;
		}
	} else if (el.localName === 'select') selectFlags(el, f);
	return f;
}

export class ValidityState {
	readonly #el: Control;

	/** @internal */
	constructor(el: Control) {
		this.#el = el;
	}

	get valueMissing(): boolean {
		return controlFlags(this.#el).valueMissing;
	}

	get typeMismatch(): boolean {
		return controlFlags(this.#el).typeMismatch;
	}

	get patternMismatch(): boolean {
		return controlFlags(this.#el).patternMismatch;
	}

	get tooLong(): boolean {
		return controlFlags(this.#el).tooLong;
	}

	get tooShort(): boolean {
		return controlFlags(this.#el).tooShort;
	}

	get rangeUnderflow(): boolean {
		return controlFlags(this.#el).rangeUnderflow;
	}

	get rangeOverflow(): boolean {
		return controlFlags(this.#el).rangeOverflow;
	}

	get stepMismatch(): boolean {
		return controlFlags(this.#el).stepMismatch;
	}

	get badInput(): boolean {
		return controlFlags(this.#el).badInput;
	}

	get customError(): boolean {
		return controlFlags(this.#el).customError;
	}

	get valid(): boolean {
		return isValid(this.#el);
	}
}

/** Whether none of the control's validity flags is set. */
export function isValid(el: Control): boolean {
	const f = controlFlags(el);
	return !FLAGS.some((k) => f[k]);
}

// ---- Multi-field editors ----

type Kind = 'month' | 'day' | 'year' | 'hour' | 'minute' | 'ampm';

const FIELDS: Record<string, Kind[]> = {
	date: ['month', 'day', 'year'],
	time: ['hour', 'minute', 'ampm'],
	'datetime-local': ['month', 'day', 'year', 'hour', 'minute', 'ampm'],
};
const MAX: Record<string, number> = { month: 12, day: 31, hour: 12, minute: 59 };

/**
 * The editor of a date, time or datetime-local input: one text per field, the field the cursor is in, and after the
 * last field a stop for the picker button (index = fields.length). Typing a digit fills the field and moves on when no
 * further digit could extend it; Tab moves between fields and then out. The value is set only when every field is,
 * and clearing a field clears the value. None of this is in a specification: WPT's
 * user-valid-user-invalid-multifield-inputs.tentative says as much.
 */
export class MultiField {
	readonly kinds: Kind[];
	readonly texts: string[];
	index = 0;

	readonly type: string;

	constructor(type: string) {
		this.type = type;
		this.kinds = FIELDS[type]!;
		this.texts = this.kinds.map(() => '');
	}

	/** Loads a valid value into the fields; anything else empties them. */
	load(value: string): void {
		this.texts.fill('');
		if (value === '') return;
		const [d = '', t = ''] = this.type === 'time' ? ['', value] : value.split('T');
		const set = (kind: Kind, text: string) => {
			const i = this.kinds.indexOf(kind);
			if (i >= 0) this.texts[i] = text;
		};
		if (d !== '') {
			const [y, m, day] = d.split('-');
			set('year', y!);
			set('month', m!);
			set('day', day!);
		}
		if (t !== '') {
			const [h, min] = t.split(':');
			const hour = Number(h);
			set('hour', String(hour % 12 === 0 ? 12 : hour % 12));
			set('minute', min!);
			set('ampm', hour >= 12 ? 'PM' : 'AM');
		}
	}

	private text(kind: Kind): string {
		return this.texts[this.kinds.indexOf(kind)] ?? '';
	}

	/** The value the fields make: empty unless every field is filled and they form a valid date and time. */
	value(): string {
		let date = '';
		if (this.kinds.includes('year')) {
			const [y, m, d] = [this.text('year'), this.text('month'), this.text('day')];
			if (y === '' || m === '' || d === '') return '';
			date = `${y.padStart(4, '0')}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
			if (!validDate(date)) return '';
		}
		let time = '';
		if (this.kinds.includes('hour')) {
			const [h, min, ap] = [this.text('hour'), this.text('minute'), this.text('ampm')];
			if (h === '' || min === '' || ap === '') return '';
			const hour = (Number(h) % 12) + (ap === 'PM' ? 12 : 0);
			time = `${String(hour).padStart(2, '0')}:${min.padStart(2, '0')}`;
			if (!validTime(time)) return '';
		}
		return date !== '' && time !== '' ? `${date}T${time}` : date + time;
	}

	/** Whether some field is filled but the fields make no value. */
	partial(): boolean {
		return this.texts.some((t) => t !== '') && this.value() === '';
	}

	/** Types a character into the current field; whether the control used it. */
	press(ch: string): boolean {
		if (this.index >= this.kinds.length) return false;
		const kind = this.kinds[this.index]!;
		if (kind === 'ampm') {
			const c = ch.toLowerCase();
			if (c !== 'a' && c !== 'p') return false;
			this.texts[this.index] = c === 'a' ? 'AM' : 'PM';
		} else if (/^\d$/.test(ch)) {
			const t = this.texts[this.index]!;
			if (kind === 'year') this.texts[this.index] = t.length >= 6 ? ch : t + ch;
			else {
				const max = MAX[kind]!;
				const lo = kind === 'minute' ? 0 : 1;
				const n = Number(t + ch);
				if (t.length === 1 && n >= lo && n <= max) {
					this.texts[this.index] = t + ch;
					this.index = Math.min(this.index + 1, this.kinds.length - 1);
				} else {
					this.texts[this.index] = ch;
					if (Number(ch) * 10 > max) this.index = Math.min(this.index + 1, this.kinds.length - 1);
				}
			}
		} else return false;
		return true;
	}

	/** Clears the current field. */
	clear(): void {
		if (this.index < this.kinds.length) this.texts[this.index] = '';
	}

	/** Moves between fields for Tab; false when the focus leaves the control. */
	tab(back: boolean): boolean {
		if (back) {
			if (this.index === 0) return false;
			this.index--;
			return true;
		}
		if (this.index >= this.kinds.length) return false;
		this.index++;
		return true;
	}
}

const MULTI = new WeakMap<Element, MultiField>();

/** The editor of el when it is a date, time or datetime-local input. */
export function multiOf(el: Element): MultiField | null {
	if (el.localName !== 'input' || !FIELDS[inputType(el)]) return null;
	const type = inputType(el);
	let m = MULTI.get(el);
	if (!m || m.type !== type) {
		m = new MultiField(type);
		m.load((el as Control).value);
		MULTI.set(el, m);
	}
	return m;
}

/** Forgets the fields a programmatic value or a reset replaced. */
export function resetMulti(el: Element): void {
	MULTI.delete(el);
}
