import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { DataTablesService } from './data-tables.service.js';
import { EnvironmentsService } from './environments.service.js';
import { ProjectsService } from './projects.service.js';
import { ExportService } from './export.service.js';
import { PagesService } from './pages.service.js';
import { StepGroupsService } from './step-groups.service.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard.js';
import { CustomItemsService } from './custom-items.service.js';
import { SuitesService } from './suites.service.js';
import { TestsService } from './tests.service.js';

type Out<T extends { parse: (x: unknown) => unknown }> = ReturnType<T['parse']>;

const versionNumber = (raw: string) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new NotFoundException('That version was not found.');
  return n;
};

@Controller()
export class LibraryController {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(EnvironmentsService) private readonly envs: EnvironmentsService,
    @Inject(SuitesService) private readonly suites: SuitesService,
    @Inject(TestsService) private readonly tests: TestsService,
    @Inject(StepGroupsService) private readonly groups: StepGroupsService,
    @Inject(CustomItemsService) private readonly customItems: CustomItemsService,
    @Inject(PagesService) private readonly pages: PagesService,
    @Inject(DataTablesService) private readonly tables: DataTablesService,
    @Inject(ExportService) private readonly exports: ExportService,
  ) {}

  // ---- projects ----
  @Get('projects')
  listProjects(
    @CurrentUser() u: AuthUser,
    @Query(new ZodPipe(C.ProjectListQuerySchema)) q: Out<typeof C.ProjectListQuerySchema>,
  ) {
    return this.projects.list(u.id, q, u.token);
  }
  @Post('projects/sample')
  createSampleProject(@CurrentUser() u: AuthUser) {
    if (u.token)
      throw new ForbiddenException('Add the demo project from the app, signed in as a person.');
    return this.projects.createSample(u.id);
  }
  @Post('projects')
  createProject(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(C.CreateProjectSchema)) b: Out<typeof C.CreateProjectSchema>,
  ) {
    // A token limited to some projects cannot make a new one: it would be unable to see it.
    if (u.token && u.token.projectIds.length > 0)
      throw new ForbiddenException(
        'This token is limited to some projects, so it cannot create a new one. Use a token for all projects, or create the project in the app.',
      );
    return this.projects.create(u.id, b);
  }
  @Get('projects/:projectId')
  getProject(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.projects.get(u.id, id);
  }
  @Patch('projects/:projectId')
  updateProject(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.UpdateProjectSchema)) b: Out<typeof C.UpdateProjectSchema>,
  ) {
    return this.projects.update(u.id, id, b);
  }
  @Delete('projects/:projectId')
  @HttpCode(204)
  async deleteProject(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    await this.projects.remove(u.id, id);
  }
  @Put('projects/:projectId/sign-in')
  setProjectSignIn(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.SetSignInSchema)) b: Out<typeof C.SetSignInSchema>,
  ) {
    return this.projects.setSignIn(u.id, id, b);
  }
  @Delete('projects/:projectId/saved-login')
  @HttpCode(204)
  async forgetSavedLogin(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    await this.projects.forgetLogin(u.id, id);
  }
  @Post('projects/:projectId/archive')
  @HttpCode(200)
  archiveProject(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.projects.setArchived(u.id, id, true);
  }
  @Post('projects/:projectId/unarchive')
  @HttpCode(200)
  unarchiveProject(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.projects.setArchived(u.id, id, false);
  }

  // ---- environments ----
  @Get('projects/:projectId/environments')
  listEnvironments(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.envs.listEnvironments(u.id, id);
  }
  @Post('projects/:projectId/environments')
  createEnvironment(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.CreateEnvironmentSchema)) b: Out<typeof C.CreateEnvironmentSchema>,
  ) {
    return this.envs.createEnvironment(u.id, id, b);
  }
  @Patch('environments/:environmentId')
  updateEnvironment(
    @CurrentUser() u: AuthUser,
    @Param('environmentId') id: string,
    @Body(new ZodPipe(C.UpdateEnvironmentSchema)) b: Out<typeof C.UpdateEnvironmentSchema>,
  ) {
    return this.envs.updateEnvironment(u.id, id, b);
  }
  @Delete('environments/:environmentId')
  @HttpCode(204)
  async deleteEnvironment(@CurrentUser() u: AuthUser, @Param('environmentId') id: string) {
    await this.envs.deleteEnvironment(u.id, id);
  }

  @Get('environments/:environmentId/headers')
  listEnvironmentHeaders(@CurrentUser() u: AuthUser, @Param('environmentId') id: string) {
    return this.envs.listHeaders(u.id, id);
  }
  @Put('environments/:environmentId/headers')
  setEnvironmentHeaders(
    @CurrentUser() u: AuthUser,
    @Param('environmentId') id: string,
    @Body(new ZodPipe(C.SetEnvironmentHeadersSchema)) b: Out<typeof C.SetEnvironmentHeadersSchema>,
  ) {
    return this.envs.setHeaders(u.id, id, b);
  }

  // ---- variables ----
  @Get('projects/:projectId/variables')
  listVariables(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Query(new ZodPipe(C.VariableListQuerySchema)) q: Out<typeof C.VariableListQuerySchema>,
  ) {
    return this.envs.listVariables(u.id, id, q.environmentId);
  }
  @Post('projects/:projectId/variables')
  createVariable(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.CreateVariableSchema)) b: Out<typeof C.CreateVariableSchema>,
  ) {
    return this.envs.createVariable(u.id, id, b);
  }
  @Post('projects/:projectId/variables/bulk')
  @HttpCode(200)
  saveVariables(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.SaveVariablesSchema)) b: Out<typeof C.SaveVariablesSchema>,
  ) {
    return this.envs.saveVariables(u.id, id, b);
  }
  @Patch('variables/:variableId')
  updateVariable(
    @CurrentUser() u: AuthUser,
    @Param('variableId') id: string,
    @Body(new ZodPipe(C.UpdateVariableSchema)) b: Out<typeof C.UpdateVariableSchema>,
  ) {
    return this.envs.updateVariable(u.id, id, b);
  }
  @Delete('variables/:variableId')
  @HttpCode(204)
  async deleteVariable(@CurrentUser() u: AuthUser, @Param('variableId') id: string) {
    await this.envs.deleteVariable(u.id, id);
  }
  @Post('variables/:variableId/reveal')
  @HttpCode(200)
  reveal(@CurrentUser() u: AuthUser, @Param('variableId') id: string) {
    return this.envs.reveal(u.id, id);
  }

  // ---- suites and tags ----
  @Get('projects/:projectId/suites')
  listSuites(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.suites.list(u.id, id);
  }
  @Post('projects/:projectId/suites')
  createSuite(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.CreateSuiteSchema)) b: Out<typeof C.CreateSuiteSchema>,
  ) {
    return this.suites.create(u.id, id, b);
  }
  @Post('projects/:projectId/suites/reorder')
  @HttpCode(204)
  async reorderSuites(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.ReorderSchema)) b: Out<typeof C.ReorderSchema>,
  ) {
    await this.suites.reorder(u.id, id, b);
  }
  @Patch('suites/:suiteId')
  updateSuite(
    @CurrentUser() u: AuthUser,
    @Param('suiteId') id: string,
    @Body(new ZodPipe(C.UpdateSuiteSchema)) b: Out<typeof C.UpdateSuiteSchema>,
  ) {
    return this.suites.update(u.id, id, b);
  }
  @Delete('suites/:suiteId')
  @HttpCode(204)
  async deleteSuite(@CurrentUser() u: AuthUser, @Param('suiteId') id: string) {
    await this.suites.delete(u.id, id);
  }
  @Get('projects/:projectId/tags')
  listTags(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.suites.listTags(u.id, id);
  }
  @Post('projects/:projectId/tags')
  createTag(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.CreateTagSchema)) b: Out<typeof C.CreateTagSchema>,
  ) {
    return this.suites.createTag(u.id, id, b);
  }
  @Delete('tags/:tagId')
  @HttpCode(204)
  async deleteTag(@CurrentUser() u: AuthUser, @Param('tagId') id: string) {
    await this.suites.deleteTag(u.id, id);
  }

  // ---- tests ----
  @Get('projects/:projectId/tests')
  listTests(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Query(new ZodPipe(C.TestListQuerySchema)) q: Out<typeof C.TestListQuerySchema>,
  ) {
    return this.tests.list(u.id, id, q);
  }
  @Post('projects/:projectId/tests')
  createTest(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.CreateTestSchema)) b: Out<typeof C.CreateTestSchema>,
  ) {
    return this.tests.create(u.id, id, b, u.viaClaude === true);
  }
  @Post('projects/:projectId/tests/reorder')
  @HttpCode(204)
  async reorderTests(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.ReorderSchema)) b: Out<typeof C.ReorderSchema>,
  ) {
    await this.tests.reorder(u.id, id, b);
  }
  @Post('projects/:projectId/tests/bulk')
  @HttpCode(200)
  bulk(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.BulkTestsSchema)) b: Out<typeof C.BulkTestsSchema>,
  ) {
    return this.tests.bulk(u.id, id, b);
  }
  @Get('tests/:testId')
  getTest(@CurrentUser() u: AuthUser, @Param('testId') id: string) {
    return this.tests.get(u.id, id);
  }
  @Patch('tests/:testId')
  updateTest(
    @CurrentUser() u: AuthUser,
    @Param('testId') id: string,
    @Body(new ZodPipe(C.UpdateTestSchema)) b: Out<typeof C.UpdateTestSchema>,
  ) {
    return this.tests.update(u.id, id, b);
  }
  @Delete('tests/:testId')
  @HttpCode(204)
  async deleteTest(@CurrentUser() u: AuthUser, @Param('testId') id: string) {
    await this.tests.remove(u.id, id);
  }
  @Post('tests/:testId/review')
  @HttpCode(200)
  approveTest(@CurrentUser() u: AuthUser, @Param('testId') id: string) {
    return this.tests.markReviewed(u.id, id);
  }
  @Post('tests/:testId/archive')
  @HttpCode(200)
  archiveTest(@CurrentUser() u: AuthUser, @Param('testId') id: string) {
    return this.tests.setArchived(u.id, id, true);
  }
  @Post('tests/:testId/unarchive')
  @HttpCode(200)
  unarchiveTest(@CurrentUser() u: AuthUser, @Param('testId') id: string) {
    return this.tests.setArchived(u.id, id, false);
  }
  @Get('tests/:testId/versions')
  listVersions(@CurrentUser() u: AuthUser, @Param('testId') id: string) {
    return this.tests.listVersions(u.id, id);
  }
  @Post('tests/:testId/versions')
  saveVersion(
    @CurrentUser() u: AuthUser,
    @Param('testId') id: string,
    @Body(new ZodPipe(C.SaveVersionSchema)) b: Out<typeof C.SaveVersionSchema>,
  ) {
    return this.tests.saveVersion(u.id, id, b);
  }
  @Get('tests/:testId/versions/:version')
  getVersion(
    @CurrentUser() u: AuthUser,
    @Param('testId') id: string,
    @Param('version') version: string,
  ) {
    return this.tests.getVersion(u.id, id, versionNumber(version));
  }
  @Post('tests/:testId/versions/:version/restore')
  restoreVersion(
    @CurrentUser() u: AuthUser,
    @Param('testId') id: string,
    @Param('version') version: string,
  ) {
    return this.tests.restoreVersion(u.id, id, versionNumber(version));
  }

  // ---- step groups ----
  @Get('projects/:projectId/custom-items')
  listCustomItems(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Query(new ZodPipe(C.CustomItemListQuerySchema)) q: Out<typeof C.CustomItemListQuerySchema>,
  ) {
    return this.customItems.list(u.id, projectId, q);
  }
  @Post('projects/:projectId/custom-items/try')
  @UseGuards(RateLimitGuard)
  @RateLimit(20)
  @HttpCode(200)
  tryNewCustomItem(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.TryNewCustomSchema)) b: Out<typeof C.TryNewCustomSchema>,
  ) {
    return this.customItems.tryNew(u.id, projectId, b);
  }
  @Post('projects/:projectId/custom-items')
  createCustomItem(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.CreateCustomItemSchema)) b: Out<typeof C.CreateCustomItemSchema>,
  ) {
    return this.customItems.create(u.id, projectId, b);
  }
  @Get('custom-items/:itemId')
  getCustomItem(@CurrentUser() u: AuthUser, @Param('itemId') id: string) {
    return this.customItems.get(u.id, id);
  }
  @Patch('custom-items/:itemId')
  updateCustomItem(
    @CurrentUser() u: AuthUser,
    @Param('itemId') id: string,
    @Body(new ZodPipe(C.UpdateCustomItemSchema)) b: Out<typeof C.UpdateCustomItemSchema>,
  ) {
    return this.customItems.update(u.id, id, b);
  }
  @Delete('custom-items/:itemId')
  @HttpCode(204)
  async deleteCustomItem(@CurrentUser() u: AuthUser, @Param('itemId') id: string) {
    await this.customItems.remove(u.id, id);
  }
  @Post('custom-items/:itemId/versions')
  saveCustomVersion(
    @CurrentUser() u: AuthUser,
    @Param('itemId') id: string,
    @Body(new ZodPipe(C.SaveCustomVersionSchema)) b: Out<typeof C.SaveCustomVersionSchema>,
  ) {
    return this.customItems.saveVersion(u.id, id, b);
  }
  @Post('custom-items/:itemId/versions/:version/try')
  @UseGuards(RateLimitGuard)
  @RateLimit(20)
  @HttpCode(200)
  tryCustomVersion(
    @CurrentUser() u: AuthUser,
    @Param('itemId') id: string,
    @Param('version') version: string,
    @Body(new ZodPipe(C.TryCustomSchema)) b: Out<typeof C.TryCustomSchema>,
  ) {
    return this.customItems.tryVersion(u.id, id, Number(version), b);
  }
  @Post('custom-items/:itemId/versions/:version/publish')
  @HttpCode(200)
  publishCustomVersion(
    @CurrentUser() u: AuthUser,
    @Param('itemId') id: string,
    @Param('version') version: string,
    @Body(new ZodPipe(C.PublishCustomSchema)) b: Out<typeof C.PublishCustomSchema>,
  ) {
    return this.customItems.publish(u.id, id, Number(version), b);
  }

  @Get('projects/:projectId/step-groups')
  listStepGroups(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Query(new ZodPipe(C.StepGroupListQuerySchema)) q: Out<typeof C.StepGroupListQuerySchema>,
  ) {
    return this.groups.list(u.id, id, q);
  }
  @Post('projects/:projectId/step-groups')
  createStepGroup(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.CreateStepGroupSchema)) b: Out<typeof C.CreateStepGroupSchema>,
  ) {
    return this.groups.create(u.id, id, b);
  }
  @Get('step-groups/:stepGroupId')
  getStepGroup(@CurrentUser() u: AuthUser, @Param('stepGroupId') id: string) {
    return this.groups.get(u.id, id);
  }
  @Patch('step-groups/:stepGroupId')
  updateStepGroup(
    @CurrentUser() u: AuthUser,
    @Param('stepGroupId') id: string,
    @Body(new ZodPipe(C.UpdateStepGroupSchema)) b: Out<typeof C.UpdateStepGroupSchema>,
  ) {
    return this.groups.update(u.id, id, b);
  }
  @Delete('step-groups/:stepGroupId')
  @HttpCode(204)
  async deleteStepGroup(@CurrentUser() u: AuthUser, @Param('stepGroupId') id: string) {
    await this.groups.delete(u.id, id);
  }
  @Post('step-groups/:stepGroupId/archive')
  @HttpCode(200)
  archiveStepGroup(@CurrentUser() u: AuthUser, @Param('stepGroupId') id: string) {
    return this.groups.setArchived(u.id, id, true);
  }
  @Post('step-groups/:stepGroupId/unarchive')
  @HttpCode(200)
  unarchiveStepGroup(@CurrentUser() u: AuthUser, @Param('stepGroupId') id: string) {
    return this.groups.setArchived(u.id, id, false);
  }
  @Get('step-groups/:stepGroupId/versions')
  listStepGroupVersions(@CurrentUser() u: AuthUser, @Param('stepGroupId') id: string) {
    return this.groups.listVersions(u.id, id);
  }
  @Post('step-groups/:stepGroupId/versions')
  saveStepGroupVersion(
    @CurrentUser() u: AuthUser,
    @Param('stepGroupId') id: string,
    @Body(new ZodPipe(C.SaveStepGroupVersionSchema)) b: Out<typeof C.SaveStepGroupVersionSchema>,
  ) {
    return this.groups.saveVersion(u.id, id, b);
  }
  @Get('step-groups/:stepGroupId/versions/:version')
  getStepGroupVersion(
    @CurrentUser() u: AuthUser,
    @Param('stepGroupId') id: string,
    @Param('version') v: string,
  ) {
    return this.groups.getVersion(u.id, id, versionNumber(v));
  }
  @Post('step-groups/:stepGroupId/versions/:version/restore')
  restoreStepGroupVersion(
    @CurrentUser() u: AuthUser,
    @Param('stepGroupId') id: string,
    @Param('version') v: string,
  ) {
    return this.groups.restoreVersion(u.id, id, versionNumber(v));
  }

  // ---- pages and elements ----
  @Get('projects/:projectId/pages')
  listPages(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Query(new ZodPipe(C.PageListQuerySchema)) q: Out<typeof C.PageListQuerySchema>,
  ) {
    return this.pages.list(u.id, id, q);
  }
  @Post('projects/:projectId/pages')
  createPage(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.CreatePageSchema)) b: Out<typeof C.CreatePageSchema>,
  ) {
    return this.pages.createPage(u.id, id, b);
  }
  @Get('projects/:projectId/elements')
  listElements(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Query(new ZodPipe(C.ElementListQuerySchema)) q: Out<typeof C.ElementListQuerySchema>,
  ) {
    return this.pages.listElements(u.id, id, q);
  }
  @Get('elements/:elementId/usage')
  getElementUsage(@CurrentUser() u: AuthUser, @Param('elementId') id: string) {
    return this.pages.usage(u.id, id);
  }
  @Get('pages/:pageId')
  getPage(@CurrentUser() u: AuthUser, @Param('pageId') id: string) {
    return this.pages.getPage(u.id, id);
  }
  @Patch('pages/:pageId')
  updatePage(
    @CurrentUser() u: AuthUser,
    @Param('pageId') id: string,
    @Body(new ZodPipe(C.UpdatePageSchema)) b: Out<typeof C.UpdatePageSchema>,
  ) {
    return this.pages.updatePage(u.id, id, b);
  }
  @Post('pages/:pageId/archive')
  @HttpCode(200)
  archivePage(@CurrentUser() u: AuthUser, @Param('pageId') id: string) {
    return this.pages.setPageArchived(u.id, id, true);
  }
  @Post('pages/:pageId/unarchive')
  @HttpCode(200)
  unarchivePage(@CurrentUser() u: AuthUser, @Param('pageId') id: string) {
    return this.pages.setPageArchived(u.id, id, false);
  }
  @Post('pages/:pageId/elements')
  createElement(
    @CurrentUser() u: AuthUser,
    @Param('pageId') id: string,
    @Body(new ZodPipe(C.CreateElementSchema)) b: Out<typeof C.CreateElementSchema>,
  ) {
    return this.pages.createElement(u.id, id, b);
  }
  @Get('elements/:elementId')
  getElement(@CurrentUser() u: AuthUser, @Param('elementId') id: string) {
    return this.pages.getElement(u.id, id);
  }
  @Patch('elements/:elementId')
  updateElement(
    @CurrentUser() u: AuthUser,
    @Param('elementId') id: string,
    @Body(new ZodPipe(C.UpdateElementSchema)) b: Out<typeof C.UpdateElementSchema>,
  ) {
    return this.pages.updateElement(u.id, id, b);
  }
  @Post('elements/:elementId/archive')
  @HttpCode(200)
  archiveElement(@CurrentUser() u: AuthUser, @Param('elementId') id: string) {
    return this.pages.setElementArchived(u.id, id, true);
  }
  @Post('elements/:elementId/unarchive')
  @HttpCode(200)
  unarchiveElement(@CurrentUser() u: AuthUser, @Param('elementId') id: string) {
    return this.pages.setElementArchived(u.id, id, false);
  }
  @Delete('elements/:elementId')
  @HttpCode(204)
  async deleteElement(@CurrentUser() u: AuthUser, @Param('elementId') id: string) {
    await this.pages.deleteElement(u.id, id);
  }
  @Get('elements/:elementId/versions')
  listElementVersions(@CurrentUser() u: AuthUser, @Param('elementId') id: string) {
    return this.pages.listVersions(u.id, id);
  }
  @Post('elements/:elementId/versions')
  saveElementVersion(
    @CurrentUser() u: AuthUser,
    @Param('elementId') id: string,
    @Body(new ZodPipe(C.SaveElementVersionSchema)) b: Out<typeof C.SaveElementVersionSchema>,
  ) {
    return this.pages.saveVersion(u.id, id, b);
  }
  @Get('elements/:elementId/versions/:version')
  getElementVersion(
    @CurrentUser() u: AuthUser,
    @Param('elementId') id: string,
    @Param('version') v: string,
  ) {
    return this.pages.getVersion(u.id, id, versionNumber(v));
  }
  @Post('elements/:elementId/versions/:version/restore')
  restoreElementVersion(
    @CurrentUser() u: AuthUser,
    @Param('elementId') id: string,
    @Param('version') v: string,
  ) {
    return this.pages.restoreVersion(u.id, id, versionNumber(v));
  }

  // ---- data tables ----
  @Get('projects/:projectId/data-tables')
  listDataTables(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.tables.list(u.id, id);
  }
  @Post('projects/:projectId/data-tables')
  createDataTable(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.CreateDataTableSchema)) b: Out<typeof C.CreateDataTableSchema>,
  ) {
    return this.tables.create(u.id, id, b);
  }
  @Post('projects/:projectId/data-tables/import')
  importDataTable(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.ImportDataTableSchema)) b: Out<typeof C.ImportDataTableSchema>,
  ) {
    return this.tables.importFile(u.id, id, b);
  }
  @Get('data-tables/:dataTableId')
  getDataTable(@CurrentUser() u: AuthUser, @Param('dataTableId') id: string) {
    return this.tables.get(u.id, id);
  }
  @Patch('data-tables/:dataTableId')
  updateDataTable(
    @CurrentUser() u: AuthUser,
    @Param('dataTableId') id: string,
    @Body(new ZodPipe(C.UpdateDataTableSchema)) b: Out<typeof C.UpdateDataTableSchema>,
  ) {
    return this.tables.update(u.id, id, b);
  }
  @Delete('data-tables/:dataTableId')
  @HttpCode(204)
  async deleteDataTable(
    @CurrentUser() u: AuthUser,
    @Param('dataTableId') id: string,
    @Query(new ZodPipe(C.DeleteDataTableQuerySchema)) q: Out<typeof C.DeleteDataTableQuerySchema>,
  ) {
    await this.tables.delete(u.id, id, q.force === 'true');
  }

  // ---- export ----
  @Post('tests/:testId/export/preview')
  @HttpCode(200)
  previewTestExport(
    @CurrentUser() u: AuthUser,
    @Param('testId') id: string,
    @Body(new ZodPipe(C.ExportRequestSchema)) b: Out<typeof C.ExportRequestSchema>,
  ) {
    return this.exports.previewTest(u.id, id, b);
  }
  @Post('tests/:testId/export')
  @HttpCode(200)
  async exportTest(
    @CurrentUser() u: AuthUser,
    @Param('testId') id: string,
    @Body(new ZodPipe(C.ExportRequestSchema)) b: Out<typeof C.ExportRequestSchema>,
    @Res() res: Response,
  ) {
    sendZip(res, await this.exports.zipTest(u.id, id, b));
  }
  @Post('suites/:suiteId/export/preview')
  @HttpCode(200)
  previewSuiteExport(
    @CurrentUser() u: AuthUser,
    @Param('suiteId') id: string,
    @Body(new ZodPipe(C.ExportRequestSchema)) b: Out<typeof C.ExportRequestSchema>,
  ) {
    return this.exports.previewSuite(u.id, id, b);
  }
  @Post('suites/:suiteId/export')
  @HttpCode(200)
  async exportSuite(
    @CurrentUser() u: AuthUser,
    @Param('suiteId') id: string,
    @Body(new ZodPipe(C.ExportRequestSchema)) b: Out<typeof C.ExportRequestSchema>,
    @Res() res: Response,
  ) {
    sendZip(res, await this.exports.zipSuite(u.id, id, b));
  }
}

function sendZip(res: Response, z: { name: string; bytes: Uint8Array }) {
  const file =
    z.name
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 60) || 'flowtest-export';
  res
    .status(200)
    .set({
      'Content-Type': 'application/zip',
      'Content-Length': String(z.bytes.length),
      'Content-Disposition': `attachment; filename="${file}.zip"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    .end(Buffer.from(z.bytes));
}
