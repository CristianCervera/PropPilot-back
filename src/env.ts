// Imported first from main.ts so variables exist before any module reads them.
try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}
