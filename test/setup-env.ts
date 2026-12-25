// Optional local convenience: loads .env.test when running e2e tests on the host.
// Inside the docker-compose.test.yml stack the variables are injected directly.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as dotenv from 'dotenv';

const envTestPath = path.resolve(process.cwd(), '.env.test');
if (fs.existsSync(envTestPath)) {
  dotenv.config({ path: envTestPath, override: false, quiet: true });
}
