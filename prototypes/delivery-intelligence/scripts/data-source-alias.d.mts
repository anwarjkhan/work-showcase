export declare const PORTFOLIO_BUNDLE_ALIAS: '@di/portfolio-bundle';
export declare const DATA_SOURCES: readonly ['synthetic', 'db'];
export declare const CLOCK_MODES: readonly ['demo', 'real'];
export declare function syntheticBundleFile(rootDir: string): string;
export declare function snapshotBundleFile(rootDir: string): string;
export declare function loadDotEnv(rootDir: string): void;
export declare function dataSourceMode(value?: string): 'synthetic' | 'db';
export declare function clockModeFor(mode: 'synthetic' | 'db', value?: string): 'demo' | 'real';
export declare function portfolioBundleFile(rootDir: string, source?: string): string;
