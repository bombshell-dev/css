// Logical property groups (https://drafts.csswg.org/css-logical-1/#logical-property-group): each set of flow-relative
// and physical longhands for the sides, corners or dimensions of a box. A longhand's mapping logic is flow-relative or
// physical. The groups are engine/cascade-logical.zena's, which @webref/css lists.

interface Membership {
	group: string;
	flowRelative: boolean;
}

const GROUPS = new Map<string, Membership>();

function add(group: string, [physical, flowRelative]: [string[], string[]]): void {
	for (const name of physical) GROUPS.set(name, { group, flowRelative: false });
	for (const name of flowRelative) GROUPS.set(name, { group, flowRelative: true });
}

const SIDES = ['top', 'right', 'bottom', 'left'];
const FLOW_SIDES = ['block-start', 'block-end', 'inline-start', 'inline-end'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const FLOW_CORNERS = ['start-start', 'start-end', 'end-start', 'end-end'];

for (const [prefix, suffix] of [
	['margin-', ''],
	['padding-', ''],
	['border-', '-width'],
	['border-', '-style'],
	['border-', '-color'],
	['border-', '-clip'],
	['scroll-margin-', ''],
	['scroll-padding-', ''],
	['overflow-clip-margin-', ''],
] as const) {
	add(`${prefix}*${suffix}`, [
		SIDES.map((s) => `${prefix}${s}${suffix}`),
		FLOW_SIDES.map((s) => `${prefix}${s}${suffix}`),
	]);
}
add('inset', [SIDES, FLOW_SIDES.map((s) => `inset-${s}`)]);
for (const [prefix, suffix] of [
	['border-', '-radius'],
	['corner-', '-shape'],
] as const) {
	add(`${prefix}*${suffix}`, [
		CORNERS.map((c) => `${prefix}${c}${suffix}`),
		FLOW_CORNERS.map((c) => `${prefix}${c}${suffix}`),
	]);
}
for (const prefix of ['', 'min-', 'max-', 'contain-intrinsic-']) {
	add(`${prefix}size`, [
		[`${prefix}width`, `${prefix}height`],
		[`${prefix}inline-size`, `${prefix}block-size`],
	]);
}
for (const prefix of [
	'overflow',
	'overscroll-behavior',
	'background-position',
	'background-repeat',
]) {
	add(prefix, [
		[`${prefix}-x`, `${prefix}-y`],
		[`${prefix}-inline`, `${prefix}-block`],
	]);
}

/** Whether longhands a and b are in the same logical property group with different mapping logics. */
export function differentMapping(a: string, b: string): boolean {
	const x = GROUPS.get(a);
	const y = GROUPS.get(b);
	return !!x && !!y && x.group === y.group && x.flowRelative !== y.flowRelative;
}
