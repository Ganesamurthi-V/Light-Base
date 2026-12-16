/** @type {import('tailwindcss').Config} */
// Design tokens — dark developer-console theme.
// Colours are CSS variables (see globals.css) so a light theme can be added later.
// Components only use the semantic names below.
const v = name => `rgb(var(--${name}) / <alpha-value>)`

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: v('canvas'),          // app background
        surface: {
          DEFAULT: v('surface'),      // panels, cards, sidebars
          2: v('surface-2'),          // inputs, table headers, hover
          3: v('surface-3'),          // selected rows and items
        },
        line: {
          DEFAULT: v('line'),         // default borders
          strong: v('line-strong'),   // control borders
        },
        fg: {
          DEFAULT: v('fg'),           // primary text
          light: v('fg-light'),       // secondary text
        },
        dim: v('dim'),                // muted text
        brand: {
          DEFAULT: v('brand'),        // accent text and icons
          button: v('brand-button'),  // primary button fill
          hover: v('brand-hover'),
        },
        danger: { DEFAULT: v('danger'), bg: v('danger-bg') },
        warn: { DEFAULT: v('warn'), bg: v('warn-bg') },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Source Code Pro"', 'JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        '2xs': ['11px', '16px'],
      },
      borderRadius: {
        DEFAULT: '6px',
      },
    },
  },
  plugins: [],
}
