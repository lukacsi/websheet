import { ActionIcon, Button, createTheme, type MantineColorsTuple } from '@mantine/core';

/**
 * Quiet variants without an explicit color stay neutral, so lantern gold is
 * reserved for filled primary actions, selection and key values.
 */
const QUIET_VARIANTS = new Set(['subtle', 'light', 'transparent', 'default', 'outline']);

function quietVars(prefix: 'button' | 'ai', variant: string | undefined, color: unknown) {
  if (color || !variant || !QUIET_VARIANTS.has(variant)) return {};
  const bg = variant === 'light' || variant === 'default' ? 'var(--mantine-color-dark-6)' : 'transparent';
  return {
    [`--${prefix}-color`]: 'var(--mantine-color-ash-1)',
    [`--${prefix}-hover-color`]: 'var(--mantine-color-ash-0)',
    [`--${prefix}-bg`]: bg,
    [`--${prefix}-hover`]: 'var(--mantine-color-dark-5)',
    [`--${prefix}-bd`]: variant === 'outline' || variant === 'default' ? '1px solid var(--mantine-color-dark-4)' : 'none',
  };
}

/*
 * Lantern Slate — see DESIGN.md.
 * Cool slate surfaces, neutral "ash" text, one lantern-gold accent for primary
 * actions and key values. Other hues only carry meaning (danger, success,
 * note kinds). Index 0 is lightest, 9 darkest, as Mantine expects.
 */

/** Neutral text scale. 1 = primary text, 5 = secondary, 6 = tertiary (AA on dark-7). */
const ash: MantineColorsTuple = [
  '#f6f7f9',
  '#e7e9ec',
  '#d4d8dd',
  '#bcc2c9',
  '#a6adb6',
  '#9aa1ab',
  '#8b929d',
  '#80878f',
  '#59606a',
  '#434850',
];

/** Cool blue-grey for default controls and secondary emphasis. */
const slate: MantineColorsTuple = [
  '#eef1f5',
  '#d9dfe7',
  '#b6c0cd',
  '#93a1b3',
  '#7a8aa0',
  '#66768d',
  '#56667c',
  '#475569',
  '#3a4556',
  '#2c3542',
];

/** Lantern gold: primary actions, focus, key values. */
const gold: MantineColorsTuple = [
  '#fdf6e6',
  '#f8e8c2',
  '#f1d595',
  '#eac26a',
  '#e6b85c',
  '#d9a441',
  '#c18c2c',
  '#9c7022',
  '#7a571a',
  '#5c4114',
];

/** Damage, failure and destructive actions. */
const bloodRed: MantineColorsTuple = [
  '#fdecec',
  '#f8d0d0',
  '#efa3a3',
  '#e57676',
  '#e06666',
  '#c94141',
  '#ad3232',
  '#8c2727',
  '#6e1f1f',
  '#511717',
];

/** Success, healing, places. */
const moss: MantineColorsTuple = [
  '#eef6ee',
  '#d5ead6',
  '#acd4ae',
  '#8cc28f',
  '#72b076',
  '#5d9b61',
  '#467a4a',
  '#3d6b40',
  '#305533',
  '#244026',
];

/** Loot and warnings. */
const amber: MantineColorsTuple = [
  '#fef3e6',
  '#fce1c2',
  '#f7c487',
  '#f1a95a',
  '#eb9640',
  '#d98029',
  '#b9691f',
  '#94531a',
  '#734015',
  '#552f10',
];

/** People and reference links. */
const sky: MantineColorsTuple = [
  '#ebf4fb',
  '#cfe4f4',
  '#a6cdea',
  '#7fb6df',
  '#62a3d4',
  '#4d90c3',
  '#3f7aa8',
  '#336387',
  '#284e6a',
  '#1e3a4f',
];

export const theme = createTheme({
  primaryColor: 'gold',
  primaryShade: { light: 6, dark: 6 },
  autoContrast: true,
  luminanceThreshold: 0.3,
  colors: {
    // Surfaces: 9 page, 8 bars/drawers, 7 cards, 6 raised/hover, 5 rules, 4 strong borders.
    dark: ['#e7e9ec', '#bcc2c9', '#9aa1ab', '#717883', '#3d434c', '#2b3037', '#22262c', '#1c1f24', '#17191d', '#121417'],
    ash,
    slate,
    gold,
    bloodRed,
    moss,
    amber,
    sky,
  },
  white: '#f6f7f9',
  black: '#121417',
  fontFamily: '"Inter Tight", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif',
  fontFamilyMonospace: '"JetBrains Mono", ui-monospace, "SFMono-Regular", Menlo, monospace',
  fontSizes: { xs: '0.75rem', sm: '0.84375rem', md: '0.9375rem', lg: '1.0625rem', xl: '1.25rem' },
  lineHeights: { xs: '1.4', sm: '1.45', md: '1.55', lg: '1.55', xl: '1.5' },
  headings: {
    fontFamily: '"Inter Tight", "Inter", system-ui, sans-serif',
    fontWeight: '650',
    sizes: {
      h1: { fontSize: '1.75rem', lineHeight: '1.2' },
      h2: { fontSize: '1.375rem', lineHeight: '1.25' },
      h3: { fontSize: '1.125rem', lineHeight: '1.3' },
      h4: { fontSize: '1rem', lineHeight: '1.35' },
      h5: { fontSize: '0.875rem', lineHeight: '1.4' },
      h6: { fontSize: '0.75rem', lineHeight: '1.4' },
    },
  },
  defaultRadius: 'sm',
  components: {
    Button: Button.extend({
      defaultProps: { size: 'sm' },
      styles: { root: { fontWeight: 600 }, label: { letterSpacing: '0.01em' } },
      vars: (_theme, props) => ({ root: quietVars('button', props.variant, props.color) }),
    }),
    ActionIcon: ActionIcon.extend({
      vars: (_theme, props) => ({ root: quietVars('ai', props.variant, props.color) }),
    }),
    Modal: {
      styles: { content: { backgroundColor: 'var(--mantine-color-dark-7)' }, header: { backgroundColor: 'var(--mantine-color-dark-7)' } },
    },
    Drawer: {
      styles: { content: { backgroundColor: 'var(--mantine-color-dark-8)' }, header: { backgroundColor: 'var(--mantine-color-dark-8)', borderBottom: '1px solid var(--mantine-color-dark-5)' } },
    },
    Paper: {
      defaultProps: {
        radius: 'sm',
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
          fontWeight: 600,
          letterSpacing: '0.04em',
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
          backgroundColor: 'var(--mantine-color-dark-5)',
        },
      },
    },
  },
});
