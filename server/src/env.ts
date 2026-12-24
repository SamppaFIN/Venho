import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Projektin juuren .env, jos sellainen on. Valmiiksi asetetut ympäristömuuttujat voittavat.
const file = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(file)) process.loadEnvFile(file);
