import {
  Global,
  Inject,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { createDatabase, DB } from './database.js';
import { seedIfEmpty } from './seed.js';

const DB_HANDLE = Symbol('DB_HANDLE');

@Global()
@Module({
  providers: [
    {
      provide: DB_HANDLE,
      useFactory: async () => {
        const handle = await createDatabase();
        new Logger('Database').log(`Connected using ${handle.driver}`);
        await seedIfEmpty(handle.db);
        return handle;
      },
    },
    {
      provide: DB,
      inject: [DB_HANDLE],
      useFactory: (handle: Awaited<ReturnType<typeof createDatabase>>) =>
        handle.db,
    },
  ],
  exports: [DB],
})
export class DbModule implements OnApplicationShutdown {
  constructor(
    @Inject(DB_HANDLE)
    private readonly handle: Awaited<ReturnType<typeof createDatabase>>,
  ) {}

  async onApplicationShutdown() {
    await this.handle.close();
  }
}
