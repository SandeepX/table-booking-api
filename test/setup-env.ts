import * as fs from 'node:fs';
import * as path from 'node:path';
import * as dotenv from 'dotenv';

const envTestPath = path.resolve(process.cwd(), '.env.test');
if (fs.existsSync(envTestPath)) {
  dotenv.config({ path: envTestPath, override: false, quiet: true });
}
