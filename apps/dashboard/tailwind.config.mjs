/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50:  '#edfaf5',
          100: '#d2f4e6',
          200: '#a8e9cf',
          300: '#6fd8b4',
          400: '#37c093',
          500: '#18a678',
          600: '#0d8762',
          700: '#0b6c4f',
          800: '#0b5540',
          900: '#0a4635',
        },
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
    },
  },
  plugins: [],
}
