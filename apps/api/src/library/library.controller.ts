import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { EnvironmentsService } from './environments.service.js';
import { ProjectsService } from './projects.service.js';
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
  ) {}

  // ---- projects ----
  @Get('projects')
  listProjects(
    @CurrentUser() u: AuthUser,
    @Query(new ZodPipe(C.ProjectListQuerySchema)) q: Out<typeof C.ProjectListQuerySchema>,
  ) {
    return this.projects.list(u.id, q);
  }
  @Post('projects')
  createProject(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(C.CreateProjectSchema)) b: Out<typeof C.CreateProjectSchema>,
  ) {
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
    return this.tests.create(u.id, id, b);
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
}
