import base from '@flowtest/config/eslint';
import globals from 'globals';
export default [...base, { languageOptions: { globals: { ...globals.browser, ...globals.node } } }];
