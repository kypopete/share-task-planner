import type { CapacitorConfig } from '@capacitor/cli';

// CAP_TEST_BUILD=1 builds an APK that talks to Firebase emulators on the host (10.0.2.2) for CI testing.
const testBuild = process.env.CAP_TEST_BUILD === '1';

const config: CapacitorConfig = {
  appId: 'uk.kypopete.planner',
  appName: 'Planner',
  webDir: 'dist',
  backgroundColor: '#120a1dff',
  android: {
    allowMixedContent: testBuild,
    webContentsDebuggingEnabled: testBuild,
  },
  server: testBuild ? { cleartext: true, androidScheme: 'http' } : { androidScheme: 'https' },
};

export default config;
