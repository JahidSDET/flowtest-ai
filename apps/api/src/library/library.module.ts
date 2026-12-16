import { Module } from '@nestjs/common';
import { ENV, STORAGE } from '../common/tokens.js';
import { LocalDiskStorage, defaultStorageDir } from '@flowtest/server-kit';
import type { Env } from '../config.js';
import { AccountsModule } from '../accounts/accounts.module.js';
import { AiModule } from '../ai/ai.module.js';
import { AiTestsController } from './ai-tests.controller.js';
import { AiAnalysisService } from './ai-analysis.service.js';
import { ApiTryService } from './api-try.service.js';
import { DashboardService } from './dashboard.service.js';
import { OpenApiImportService } from './openapi-import.service.js';
import { AiTestsService } from './ai-tests.service.js';
import { DataTablesService } from './data-tables.service.js';
import { EnvironmentsService } from './environments.service.js';
import { HealingService } from './healing.service.js';
import { ExportService } from './export.service.js';
import { LibraryAccess } from './library-access.service.js';
import { LibraryController } from './library.controller.js';
import { LiveRecorderController } from './live-recorder.controller.js';
import { LiveRecorderService } from './live-recorder.service.js';
import { RecordingsController } from './recordings.controller.js';
import { RecordingsService } from './recordings.service.js';
import { QueueService } from '../common/queue.service.js';
import { SchedulesController } from './schedules.controller.js';
import { SchedulesService } from './schedules.service.js';
import { IntegrationsController } from './integrations.controller.js';
import { IntegrationsService } from './integrations.service.js';
import { ReportsService } from './reports.service.js';
import { RunsController } from './runs.controller.js';
import { RunsService } from './runs.service.js';
import { OverviewController } from './overview.controller.js';
import { OverviewService } from './overview.service.js';
import { ProjectsService } from './projects.service.js';
import { StepGroupsService } from './step-groups.service.js';
import { SuitesService } from './suites.service.js';
import { TestsService } from './tests.service.js';
import { GitController } from '../git/git.controller.js';
import { GitService } from '../git/git.service.js';

@Module({
  imports: [AccountsModule, AiModule],
  controllers: [
    LibraryController,
    RecordingsController,
    LiveRecorderController,
    RunsController,
    SchedulesController,
    IntegrationsController,
    OverviewController,
    AiTestsController,
    GitController,
  ],
  providers: [
    LibraryAccess,
    ProjectsService,
    EnvironmentsService,
    SuitesService,
    TestsService,
    StepGroupsService,
    DataTablesService,
    ExportService,
    RecordingsService,
    LiveRecorderService,
    RunsService,
    HealingService,
    AiTestsService,
    AiAnalysisService,
    ApiTryService,
    OpenApiImportService,
    DashboardService,
    SchedulesService,
    IntegrationsService,
    GitService,
    ReportsService,
    OverviewService,
    QueueService,
    {
      provide: STORAGE,
      inject: [ENV],
      useFactory: (env: Env) => new LocalDiskStorage(defaultStorageDir(env)),
    },
  ],
})
export class LibraryModule {}
