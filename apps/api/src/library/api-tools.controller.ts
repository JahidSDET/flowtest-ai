import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { OpenApiImportService } from './openapi-import.service.js';
import { CollectionImportService } from './collection-import.service.js';
import { PlaywrightImportService } from './playwright-import.service.js';
import { ApiTryService } from './api-try.service.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard.js';

@Controller()
@UseGuards(RateLimitGuard)
export class ApiToolsController {
  constructor(
    @Inject(ApiTryService) private readonly apiTry: ApiTryService,
    @Inject(OpenApiImportService) private readonly openapi: OpenApiImportService,
    @Inject(CollectionImportService) private readonly collections: CollectionImportService,
    @Inject(PlaywrightImportService) private readonly playwright: PlaywrightImportService,
  ) {}

  @Get('api-tests')
  listApiTests(@CurrentUser() u: AuthUser) {
    return this.collections.listApiTests(u.id);
  }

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

  @Post('projects/:projectId/postman/import')
  @RateLimit(10)
  @HttpCode(200)
  importPostman(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.ImportPostmanSchema)) b: C.ImportPostmanInput,
  ) {
    return this.collections.postman(u.id, projectId, b);
  }

  @Post('projects/:projectId/curl/import')
  @RateLimit(30)
  @HttpCode(200)
  importCurl(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.ImportCurlSchema)) b: C.ImportCurlInput,
  ) {
    return this.collections.curl(u.id, projectId, b);
  }

  @Post('projects/:projectId/playwright/preview')
  @RateLimit(20)
  @HttpCode(200)
  previewPlaywright(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.PreviewPlaywrightSchema)) b: C.PreviewPlaywrightInput,
  ) {
    return this.playwright.preview(u.id, projectId, b);
  }

  @Post('projects/:projectId/playwright/import')
  @RateLimit(10)
  @HttpCode(200)
  importPlaywright(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.ImportPlaywrightSchema)) b: C.ImportPlaywrightInput,
  ) {
    return this.playwright.import(u.id, projectId, b, u.viaClaude === true);
  }
}
