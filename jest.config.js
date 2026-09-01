module.exports = {
  preset: 'react-native',
  setupFiles: ['<rootDir>/jest.setup.js'],
  // El primer render de RN paga el coste de transformación en frío.
  testTimeout: 20000,
  // llama.rn y safe-area-context publican TS/TSX sin compilar en sus mocks;
  // mmkv y nitro-modules publican ESM. Babel tiene que verlos a todos.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|llama\\.rn|react-native-safe-area-context|react-native-mmkv|react-native-nitro-modules)/)',
  ],
};
