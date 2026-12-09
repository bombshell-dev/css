/* oxlint-disable max-classes-per-file -- a preference object and the set of them are one interface. */
// navigator.preferences (Media Queries 5 §auto-pref, the tentative Web Preferences API) for the test DOM: each
// user preference media feature's value, which a page may override. An override writes the environment record
// (engine/layout.zena's ENV_*) of the window's document, so media queries see it.

/** The environment fields the preferences write, by byte offset in the record. */
const FIELDS = {
	colorScheme: { offset: 24, values: ['light', 'dark'], valid: ['light', 'dark'] },
	contrast: {
		offset: 36,
		values: ['no-preference', 'more', 'less', 'custom'],
		valid: ['no-preference', 'more', 'less'],
	},
	reducedMotion: {
		offset: 28,
		values: ['no-preference', 'reduce'],
		valid: ['no-preference', 'reduce'],
	},
	reducedTransparency: {
		offset: 40,
		values: ['no-preference', 'reduce'],
		valid: ['no-preference', 'reduce'],
	},
	reducedData: {
		offset: 44,
		values: ['no-preference', 'reduce'],
		valid: ['no-preference', 'reduce'],
	},
} as const;

type Name = keyof typeof FIELDS;

/** Writes an i32 into the environment record. */
export type EnvWriter = (offset: number, value: number) => void;

export class PreferenceObject extends EventTarget {
	readonly #name: Name;
	readonly #write: EnvWriter;
	#override: string | null = null;
	onchange: ((e: Event) => void) | null = null;

	/** @internal */
	constructor(name: Name, write: EnvWriter) {
		super();
		this.#name = name;
		this.#write = write;
	}

	get override(): string | null {
		return this.#override;
	}

	get value(): string {
		return this.#override ?? FIELDS[this.#name].values[0];
	}

	get validValues(): string[] {
		return [...FIELDS[this.#name].valid];
	}

	clearOverride(): void {
		this.#set(null);
	}

	requestOverride(value: string | null): Promise<void> {
		if (value === null || value === '') {
			this.#set(null);
			return Promise.resolve();
		}
		const v = String(value);
		if (!(FIELDS[this.#name].valid as readonly string[]).includes(v))
			return Promise.reject(new DOMException(`'${v}' is not a valid value`, 'TypeError'));
		this.#set(v);
		return Promise.resolve();
	}

	#set(value: string | null): void {
		this.#override = value;
		const field = FIELDS[this.#name];
		this.#write(field.offset, (field.values as readonly string[]).indexOf(this.value));
		// Fired at once, as browsers do: WPT's async tests count on it before their next override.
		const event = new Event('change');
		this.dispatchEvent(event);
		if (typeof this.onchange === 'function') this.onchange.call(this, event);
	}
}

export class PreferenceManager {
	readonly colorScheme: PreferenceObject;
	readonly contrast: PreferenceObject;
	readonly reducedMotion: PreferenceObject;
	readonly reducedTransparency: PreferenceObject;
	readonly reducedData: PreferenceObject;

	/** @internal */
	constructor(write: EnvWriter) {
		this.colorScheme = new PreferenceObject('colorScheme', write);
		this.contrast = new PreferenceObject('contrast', write);
		this.reducedMotion = new PreferenceObject('reducedMotion', write);
		this.reducedTransparency = new PreferenceObject('reducedTransparency', write);
		this.reducedData = new PreferenceObject('reducedData', write);
	}
}
