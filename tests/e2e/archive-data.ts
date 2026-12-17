import archive from '../../data/colors.json' with { type: 'json' };

const { years } = archive;

export const latest = years.at(-1)!;
export const yearCount = years.length;
export const colorCount = years.flatMap((entry) => entry.colors).length;
export const unpublished = '/years/' + (latest.year + 1) + '/';
