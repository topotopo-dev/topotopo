// Each frame has a saved input, a portable project and an export of that
// exact project. Order must match the frames in each preview strip.
export const settings = {
  valley: {
    control: 'Snow line', key: 'snow_line', initial: 5,
    steps: ['0.29', '0.38', '0.47', '0.56', '0.65', '0.74'].map(value => ({
      value, mb: 16.4, file: value === '0.74' ? 'Ridgewater' : 'Ridgewater-Snow-' + value.replace('.', ''),
    })),
  },
  river: {
    control: 'River width', key: 'river_width', initial: 1,
    steps: ['0.5', '1', '2', '3', '4', '5'].map((width, i) => ({
      value: width + '×', mb: [16.5, 16.4, 16, 15.6, 15.1, 14.8][i],
      file: width === '1' ? 'Ridgewater-River' : 'Ridgewater-River-' + width.replace('.', 'p') + 'x',
    })),
  },
  sofa: {
    control: 'Sections', key: 'sections', initial: 2,
    steps: ['1', '2', '3', '4', '5'].map((value, i) => ({ value, mb: [0.7, 1.1, 1.4, 1.7, 1.9][i], file: 'Cove-' + value })),
  },
  rail: {
    control: 'Arch count', key: 'spans', initial: 2,
    steps: ['5', '6', '8'].map((value, i) => ({ value, mb: [2, 2, 2.1][i], file: 'Porto-Sole-' + value })),
  },
} as const;

// These two are generated in this repository. The other files ship with
// the catalogue on the same origin and are checked against its inventory.
export const localProjects = new Set(['Ridgewater.topo', 'Ridgewater-River.topo']);
export const sampleDownloads = Object.values(settings).flatMap(({ steps }) =>
  steps.flatMap(({ file }) => [file + '.glb', file + '.topo']).filter(name => !localProjects.has(name)));
