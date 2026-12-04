import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        stone: {
          50: '#FAF8F5',
          100: '#F3EFE8',
          200: '#E7E0D5',
        },
        ink: {
          DEFAULT: '#1C1917',
          secondary: '#57534E',
          muted: '#78716C',
        },
        forest: {
          DEFAULT: '#14532D',
          hover: '#0F3F22',
          soft: '#ECFDF3',
        },
        terracotta: {
          DEFAULT: '#B45309',
          soft: '#FEF3C7',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
