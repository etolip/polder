/**
 * TypeORM DataSource for Polder's local-first SQLite database.
 *
 * - synchronize is OFF: the schema is owned by `migrations/` and applied
 *   via `pnpm --filter @polder-ai/api migration:run`.
 * - The DB file path comes from the platform config (`threads.databasePath`),
 *   resolved relative to the project root.
 * - The CLI (typeorm-ts-node-commonjs) imports the default export directly,
 *   which is why we instantiate at module load.
 */

import 'reflect-metadata';
import { DataSource } from 'typeorm';

import { buildDataSourceOptions } from './data-source-options';

export { buildDataSourceOptions, resolveDatabasePath } from './data-source-options';

const dataSource = new DataSource(buildDataSourceOptions());
export default dataSource;
