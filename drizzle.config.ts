import { defineConfig } from 'drizzle-kit';

// Schema changes: edit src/lib/server/db/schema.ts, then `npm run db:generate`
// and commit the new file under drizzle/. Migrations are applied on open.
export default defineConfig({
	dialect: 'sqlite',
	schema: './src/lib/server/db/schema.ts',
	out: './drizzle'
});
