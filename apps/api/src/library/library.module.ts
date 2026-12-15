import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { EnvironmentsService } from './environments.service.js';
import { LibraryAccess } from './library-access.service.js';
import { LibraryController } from './library.controller.js';
import { ProjectsService } from './projects.service.js';
import { SuitesService } from './suites.service.js';
import { TestsService } from './tests.service.js';

@Module({
  imports: [AccountsModule],
  controllers: [LibraryController],
  providers: [LibraryAccess, ProjectsService, EnvironmentsService, SuitesService, TestsService],
})
export class LibraryModule {}
