import 'dotenv/config';
import { loadConfig } from '../src/server/config/env.ts';
import { createDatabase } from '../src/server/database/db.ts';

const config = loadConfig(process.env);
const db = createDatabase(config.dbPath);
const versions = db.prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC').all();
console.log(`[MANSOURKO CONTROL] SQLite database ready at: ${config.dbPath}`);
console.log('[MANSOURKO CONTROL] Applied migrations:', versions);
db.close();
