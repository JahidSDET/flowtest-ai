import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { AiAnalysisService } from './ai-analysis.service.js';
import { OpenApiImportService } from './openapi-import.service.js';
import { ApiTryService } from './api-try.service.js';
import { AiTestsService } from './ai-tests.service.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard.js';

@Controller()
@UseGuards(RateLimitGuard)
export class AiTestsController {
  constructor(
    @Inject(AiTestsService) private readonly ai: AiTestsService,
    @Inject(AiAnalysisService) private readonly analysis: AiAnalysisService,
    @Inject(ApiTryService) private readonly apiTry: ApiTryService,
    @Inject(OpenApiImportService) private readonly openapi: OpenApiImportService,
  ) {}

  @Post('projects/:projectId/openapi/preview')
  @RateLimit(20)
  @HttpCode(200)
  previewOpenApi(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.PreviewOpenApiSchema)) b: C.PreviewOpenApiInput,
  ) {
    return this.openapi.preview(u.id, projectId, b);
  }

  @Post('projects/:projectId/openapi/import')
  @RateLimit(20)
  @HttpCode(200)
  importOpenApi(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.ImportOpenApiSchema)) b: C.ImportOpenApiInput,
  ) {
    return this.openapi.import(u.id, projectId, b);
  }

  @Post('projects/:projectId/api-requests/send')
  @RateLimit(60)
  @HttpCode(200)
  sendApi(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.SendApiRequestSchema)) b: ReturnType<typeof C.SendApiRequestSchema.parse>,
  ) {
    return this.apiTry.send(u.id, projectId, b);
  }

  @Post('runs/:runId/ai/explain')
  @RateLimit(30)
  @HttpCode(200)
  explain(
    @CurrentUser() u: AuthUser,
    @Param('runId') runId: string,
    @Body(new ZodPipe(C.ExplainFailureSchema)) b: ReturnType<typeof C.ExplainFailureSchema.parse>,
  ) {
    return this.analysis.explain(u.id, runId, b);
  }
  @Post('suite-runs/:suiteRunId/ai/group-failures')
  @RateLimit(30)
  @HttpCode(200)
  group(@CurrentUser() u: AuthUser, @Param('suiteRunId') id: string) {
    return this.analysis.groupFailures(u.id, id);
  }
  @Post('projects/:projectId/ai/ask')
  @RateLimit(30)
  @HttpCode(200)
  ask(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.AskAssistantSchema)) b: ReturnType<typeof C.AskAssistantSchema.parse>,
  ) {
    return this.analysis.ask(u.id, projectId, b);
  }

  @Get('projects/:projectId/ai/status')
  status(@CurrentUser() u: AuthUser, @Param('projectId') projectId: string) {
    return this.ai.status(u.id, projectId);
  }
  @Post('projects/:projectId/ai/generate-test')
  @RateLimit(30)
  @HttpCode(200)
  generate(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.GenerateTestSchema)) b: ReturnType<typeof C.GenerateTestSchema.parse>,
  ) {
    return this.ai.generate(u.id, projectId, b);
  }
  @Post('tests/:testId/ai/rewrite-step')
  @RateLimit(30)
  @HttpCode(200)
  rewrite(
    @CurrentUser() u: AuthUser,
    @Param('testId') testId: string,
    @Body(new ZodPipe(C.RewriteStepSchema)) b: ReturnType<typeof C.RewriteStepSchema.parse>,
  ) {
    return this.ai.rewriteStep(u.id, testId, b);
  }
}
