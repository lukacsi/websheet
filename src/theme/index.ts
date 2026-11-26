import { createTheme, type MantineColorsTuple } from '@mantine/core';

const parchment: MantineColorsTuple = [
  '#faf5ef',
  '#f0e6d8',
  '#e3d3ba',
  '#d4be9a',
  '#c9ad7f',
  '#c2a26e',
  '#bf9d64',
  '#a88953',
  '#967a48',
  '#836938',
];

const inkBrown: MantineColorsTuple = [
  '#f9f1e7',
  '#eedfc9',
  '#e0c9a1',
  '#d2b074',
  '#c89e55',
  '#c29442',
  '#bf8f39',
  '#a87c2d',
  '#966e24',
  '#835e17',
];

const gold: MantineColorsTuple = [
  '#fbf7ed',
  '#f1e5c8',
  '#ddc58d',
  '#ccb071',
  '#b99a58',
  '#a98b4a',
  '#96773c',
  '#7c6231',
  '#624c28',
  '#4a391f',
];

const bloodRed: MantineColorsTuple = [
  '#fce8e8',
  '#f5cccc',
  '#e89999',
  '#db6666',
  '#cc3d3d',
  '#b82222',
  '#9e1a1a',
  '#821515',
  '#6b1111',
  '#570d0d',
];

const moss: MantineColorsTuple = [
  '#f4f5ed',
  '#e8ebd8',
  '#cdd4b2',
  '#abb884',
  '#8e9e63',
  '#7a8a52',
  '#6b7a45',
  '#576238',
  '#485030',
  '#383e26',
];

const amber: MantineColorsTuple = [
  '#fef5e7',
  '#fce8c8',
  '#f7d08a',
  '#f2b94e',
  '#e8a12a',
  '#d48a17',
  '#b8750f',
  '#965e0c',
  '#7a4c0a',
  '#633e08',
];

export const theme = createTheme({
  primaryColor: 'inkBrown',
  primaryShade: { light: 6, dark: 6 },
  autoContrast: true,
  luminanceThreshold: 0.179,
  colors: {
    dark: ['#e3d9c9', '#c7bba8', '#a99b85', '#82745f', '#51473a', '#3c332a', '#302921', '#251f19', '#1c1813', '#15120f'],
    parchment,
    inkBrown,
    gold,
    bloodRed,
    moss,
    amber,
  },
  fontFamily: '"Crimson Text", Georgia, "Times New Roman", serif',
  fontSizes: { xs: '0.8125rem', sm: '0.9375rem', md: '1.0625rem', lg: '1.1875rem', xl: '1.375rem' },
  headings: {
    fontFamily: '"Cinzel", "Crimson Text", Georgia, serif',
    fontWeight: '600',
  },
  defaultRadius: 'md',
  components: {
    Button: {
      defaultProps: { size: 'sm' },
      styles: { root: { fontWeight: 600 }, label: { letterSpacing: '0.01em' } },
    },
    Modal: {
      styles: { content: { backgroundColor: 'var(--mantine-color-dark-7)' }, header: { backgroundColor: 'var(--mantine-color-dark-7)' } },
    },
    Drawer: {
      styles: { content: { backgroundColor: 'var(--mantine-color-dark-8)' }, header: { backgroundColor: 'var(--mantine-color-dark-8)', borderBottom: '1px solid var(--mantine-color-dark-5)' } },
    },
    Paper: {
      defaultProps: {
        radius: 'md',
      },
      styles: {
        root: {
          transition: 'box-shadow 0.15s, border-color 0.15s',
        },
      },
    },
    Card: {
      styles: {
        root: {
          transition: 'transform 0.15s, box-shadow 0.15s, border-color 0.15s',
        },
      },
    },
    Tabs: {
      styles: {
        tab: {
          transition: 'color 0.15s, border-color 0.15s',
          fontFamily: 'var(--mantine-font-family)',
          fontWeight: 600,
        },
      },
    },
    Table: {
      styles: {
        tr: {
          transition: 'background-color 0.1s',
        },
      },
    },
    Badge: {
      styles: {
        root: {
          fontFamily: '"Crimson Text", Georgia, serif',
        },
      },
    },
    Checkbox: {
      styles: {
        input: {
          cursor: 'pointer',
        },
      },
    },
    Select: {
      styles: {
        dropdown: {
          backgroundColor: 'var(--mantine-color-dark-7)',
          borderColor: 'var(--mantine-color-dark-4)',
        },
      },
    },
    Loader: {
      defaultProps: { color: 'gold' },
    },
    Notification: {
      styles: {
        root: {
          backgroundColor: 'var(--mantine-color-dark-7)',
          borderColor: 'var(--mantine-color-dark-5)',
        },
      },
    },
    Alert: {
      styles: {
        root: {
          backgroundColor: 'var(--mantine-color-dark-7)',
          borderColor: 'var(--mantine-color-dark-5)',
        },
      },
    },
    SegmentedControl: {
      styles: {
        indicator: {
          backgroundColor: 'var(--mantine-color-inkBrown-8)',
        },
      },
    },
  },
});
