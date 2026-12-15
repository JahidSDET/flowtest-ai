import { Module } from '@nestjs/common';
import { ENV, STORAGE } from '../common/tokens.js';
import { LocalDiskStorage, defaultStorageDir } from '../common/storage.js';
import type { Env } from '../config.js';
import { AccountsModule } from '../accounts/accounts.module.js';
import { EnvironmentsService } from './environments.service.js';
import { LibraryAccess } from './library-access.service.js';
import { LibraryController } from './library.controller.js';
import { RecordingsController } from './recordings.controller.js';
import { RecordingsService } from './recordings.service.js';
import { ProjectsService } from './projects.service.js';
import { SuitesService } from './suites.service.js';
import { TestsService } from './tests.service.js';

@Module({
  imports: [AccountsModule],
  controllers: [LibraryController, RecordingsController],
  providers: [
    LibraryAccess,
    ProjectsService,
    EnvironmentsService,
    SuitesService,
    TestsService,
    RecordingsService,
    {
      provide: STORAGE,
      inject: [ENV],
      useFactory: (env: Env) => new LocalDiskStorage(defaultStorageDir(env)),
    },
  ],
})
export class LibraryModule {}
