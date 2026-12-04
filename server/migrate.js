import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const db = new DatabaseSync(process.env.DB_PATH || 'station.db');
const directory = path.join(process.cwd(), 'server', 'migrations');
for (const file of fs.readdirSync(directory).filter(name => name.endsWith('.sql')).sort()) {
  db.exec(fs.readFileSync(path.join(directory, file), 'utf8'));
  console.log(`Applied ${file}`);
}
