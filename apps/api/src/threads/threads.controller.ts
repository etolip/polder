/**
 * /api/threads — list, get, create, rename, delete. Every endpoint takes
 * the userId from `@CurrentUser()` (set by IdentityMiddleware) and
 * delegates ownership enforcement to ThreadsService, which throws
 * NotFoundException (code `thread_not_found`) when the row belongs to a
 * different user. Validation failures are 400 `invalid_request`.
 */

import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import type {
  CreateThreadResponse,
  ListThreadsResponse,
  ThreadDetailResponse,
} from '@polder-ai/shared-types';

import { invalidRequestBody } from '../ask/ask.dto';
import { CurrentUser } from '../identity/current-user.decorator';

import { ThreadsService } from './threads.service';
import {
  ThreadValidationError,
  parseCreateThreadRequest,
  parseRenameThreadRequest,
} from './threads.dto';

@Controller('api/threads')
export class ThreadsController {
  constructor(private readonly threads: ThreadsService) {}

  @Get()
  async list(@CurrentUser() userId: string): Promise<ListThreadsResponse> {
    return { threads: await this.threads.list(userId) };
  }

  @Post()
  async create(
    @CurrentUser() userId: string,
    @Body() body: unknown,
  ): Promise<CreateThreadResponse> {
    let parsed;
    try {
      parsed = parseCreateThreadRequest(body);
    } catch (err) {
      if (err instanceof ThreadValidationError) {
        throw new BadRequestException(invalidRequestBody(err));
      }
      throw err;
    }
    const thread = await this.threads.create(userId, parsed.title);
    return { thread };
  }

  @Get(':id')
  async detail(
    @CurrentUser() userId: string,
    @Param('id') id: string,
  ): Promise<ThreadDetailResponse> {
    return this.threads.detail(userId, id);
  }

  @Patch(':id')
  async rename(
    @CurrentUser() userId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ thread: ThreadDetailResponse['thread'] }> {
    let parsed;
    try {
      parsed = parseRenameThreadRequest(body);
    } catch (err) {
      if (err instanceof ThreadValidationError) {
        throw new BadRequestException(invalidRequestBody(err));
      }
      throw err;
    }
    const thread = await this.threads.rename(userId, id, parsed.title);
    return { thread };
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() userId: string, @Param('id') id: string): Promise<void> {
    await this.threads.remove(userId, id);
  }
}
