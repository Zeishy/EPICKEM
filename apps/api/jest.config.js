export default {
    displayName: '@epickem/api',
    preset: 'ts-jest',
    testEnvironment: 'node',
    rootDir: 'src',
    testRegex: '.*\\.spec\\.ts$',
    transform: {
        '^.+\\.(t|j)s$': 'ts-jest',
    },
    collectCoverageFrom: ['**/*.(t|j)s'],
    moduleNameMapper: {
        '^src/(.*)$': '<rootDir>/$1',
    },
};
//# sourceMappingURL=jest.config.js.map