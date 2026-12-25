/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.json' }],
  },
  // ts-jest compiles TypeScript to CommonJS; TypeScript's NodeNext resolution
  // requires ".js" specifiers for relative imports (including Prisma's generated
  // client), so strip them for Jest's resolver.
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  collectCoverageFrom: ['**/*.(t|j)s', '!**/*.module.ts', '!generated/**'],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
};
