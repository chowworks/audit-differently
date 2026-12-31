import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import jsxA11y from 'eslint-plugin-jsx-a11y'

export default tseslint.config(js.configs.recommended, ...tseslint.configs.recommended, {
  files: ['src/**/*.{ts,tsx}'],
  plugins: {
    'react-hooks': reactHooks,
    'jsx-a11y': jsxA11y,
  },
  rules: {
    ...reactHooks.configs.recommended.rules,
    // Accessibility (#118): the plugin's recommended rules, so a new screen can't drop a label, an alt text or a
    // keyboard way in without the lint failing.
    ...jsxA11y.flatConfigs.recommended.rules,
    // A dialog or a search that opens on purpose puts the cursor in its first field, which is what a keyboard user
    // wants there (WAI-ARIA dialog pattern); the rule can't tell that from a page stealing focus on load.
    'jsx-a11y/no-autofocus': 'off',
    // A label whose words sit a few elements down (a bold title and a note under it) still names its control.
    'jsx-a11y/label-has-associated-control': ['error', { depth: 4 }],
    // `role` on our own components is a prop (a member's role), not an ARIA role.
    'jsx-a11y/aria-role': ['error', { ignoreNonDOM: true }],
  },
})
