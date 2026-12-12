import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactPlugin from 'eslint-plugin-react';
import reactNativePlugin from 'eslint-plugin-react-native';

export default tseslint.config(
    { ignores: ['android/**', '.expo/**', 'dist/**', '.review/**', '.local/**', 'output/**'] },
    eslint.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['tests/**/*.mjs', 'scripts/**/*.{cjs,mjs}', 'plugins/**/*.cjs'],
        languageOptions: { globals: { require: 'readonly', module: 'readonly', __dirname: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', AbortController: 'readonly', fetch: 'readonly' } },
        rules: {
            '@typescript-eslint/no-require-imports': 'off',
            // Tooling and tests get the hard limit; source is held to the tighter one below.
            'max-lines': ['error', { max: 700, skipBlankLines: true, skipComments: true }],
        },
    },
    {
        files: ['src/**/*.{ts,tsx}'],
        plugins: {
            react: reactPlugin,
            'react-native': reactNativePlugin,
        },
        languageOptions: {
            parserOptions: {
                ecmaFeatures: {
                    jsx: true,
                },
            },
        },
        rules: {
            'react-native/no-inline-styles': 'error',
            'react-native/no-color-literals': 'error',
            'max-lines': ['error', { max: 500, skipBlankLines: true, skipComments: true }],
            '@typescript-eslint/no-explicit-any': 'warn',
            'react/react-in-jsx-scope': 'off',
            'no-console': 'warn',
        },
        settings: {
            react: {
                version: 'detect',
            },
        },
    }
);
