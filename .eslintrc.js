module.exports = {
  root: true,
  extends: '@react-native',
  overrides: [
    {
      // El setup de jest corre fuera de __tests__/ pero usa los globales de jest.
      files: ['jest.setup.js'],
      env: {jest: true, es2020: true},
    },
  ],
};
