/** @type {import('tailwindcss').Config} */
// Design tokens — Swiss International Style.
// Change the palette here; components only use the semantic names below.
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        swiss: {
          bg: '#FFFFFF',
          fg: '#000000',
          muted: '#F2F2F2',
          line: '#000000',
          soft: '#D9D9D9',      // hairlines inside dense tables
          dim: '#5C5C5C',       // secondary text (AA on white)
          accent: '#FF3000',
          'accent-dark': '#D42800', // red text on white (AA)
          ok: '#0B7A3E',
          warn: '#9A6700',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Helvetica Neue', 'Helvetica', 'Arial', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        none: '0', DEFAULT: '0', sm: '0', md: '0', lg: '0', xl: '0', full: '9999px',
      },
      letterSpacing: {
        label: '0.14em',
      },
    },
  },
  plugins: [],
}
